import { createPrivateKey, randomUUID, sign } from "node:crypto";
import * as adapters from "@rakazo/adapters/stage-a";
import type {
  AgentProbe,
  HarnessDimensions,
  HarnessDynamic,
  HarnessTarget,
  HistoryItem,
  ReadonlyRegistration,
  Scope,
} from "@rakazo/contracts/stage-a";
import {
  DigestSchema,
  HarnessDimensionsSchema,
  HarnessKidSchema,
  harnessPreimage,
  protectedChannel,
  RefSchema,
  supportsHarnessEnvelope,
  TextSchema,
} from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { Pool, PoolClient, PrismaClient } from "@rakazo/db";
import { readMessageBlocks, runAsTenant } from "@rakazo/db";
import { runtimeDigest } from "@rakazo/db/stage-a/runtime";
import { z } from "zod";
import { transact } from "../stage-a-composition/status.js";

type Unsigned = Omit<
  ReadonlyRegistration["dispatch"],
  "connectionId" | "digest" | "harnessEnvelopeV1"
>;
type Facts = {
  db: PoolClient;
  profile: HarnessTarget;
  terminal: true;
  dynamic?: HarnessDynamic;
  permissionMode: HarnessTarget["permissionMode"];
};
type Resolver = (scope: Scope, facts: Facts) => unknown;
export type SigningContext = {
  sign: ReturnType<typeof signingKey>;
  dimensions: HarnessDimensions;
  history: readonly HistoryItem[];
  protocolVersion: string;
  admissionDigest: string;
};

export function signingKey(env: Readonly<NodeJS.ProcessEnv>) {
  try {
    const kid = HarnessKidSchema.parse(env.STAGE_A_RUNTIME_HARNESS_KID);
    const encoded = env.STAGE_A_RUNTIME_HARNESS_PKCS8;
    if (!encoded || encoded.length > 128) throw Error();
    const key = createPrivateKey({
      key: Buffer.from(encoded, "base64"),
      type: "pkcs8",
      format: "der",
    });
    if (
      key.asymmetricKeyType !== "ed25519" ||
      key.export({ type: "pkcs8", format: "der" }).toString("base64") !== encoded
    )
      throw Error();
    return (
      body: Unsigned,
      connectionId: string,
      context: Omit<SigningContext, "sign" | "history">,
    ) => {
      const now = Date.now();
      const expiresAt = body.lease.expiresAt;
      if (!(Date.parse(expiresAt) > now && Date.parse(expiresAt) <= now + 120000))
        throw Error("invalid signing window");
      const claims = {
        version: 1 as const,
        alg: "Ed25519" as const,
        kid,
        nonce: randomUUID(),
        issuedAt: new Date(now).toISOString(),
        expiresAt,
        connectionId,
        protocolVersion: context.protocolVersion,
        admissionDigest: context.admissionDigest,
        scopeDigest: body.lease.scopeDigest,
        dimensions: context.dimensions,
        inputDigest: runtimeDigest(body.step.layers[7]),
        historyDigest: runtimeDigest(body.step.layers[6]),
      };
      return {
        ...claims,
        signature: sign(null, harnessPreimage(claims, runtimeDigest(body)), key).toString(
          "base64url",
        ),
      };
    };
  } catch {
    throw new ClientError("CONFLICT", "本机任务签名配置不可用，消息未发送");
  }
}

export async function authorizedHistory(prisma: PrismaClient, scope: Scope) {
  const { spaceId, userId, botId, threadId } = scope;
  return runAsTenant({ spaceId, userId }, async () => {
    const thread = await prisma.thread.findFirst({
      where: { id: threadId, spaceId, userId, botId, groupId: null, externalConversationId: null },
      select: {
        id: true,
        messages: {
          where: {
            threadId,
            OR: [
              { role: "user", authorUserId: userId },
              { role: "bot", botId },
            ],
          },
          orderBy: { seq: "desc" },
          take: 6,
          select: {
            id: true,
            threadId: true,
            role: true,
            authorUserId: true,
            botId: true,
            blocks: true,
          },
        },
      },
    });
    if (thread?.id !== threadId) throw Error("unavailable history");
    const history: HistoryItem[] = [];
    for (const m of thread.messages.slice().reverse()) {
      if (
        m.threadId !== threadId ||
        !(m.role === "user" ? m.authorUserId === userId : m.role === "bot" && m.botId === botId)
      )
        throw Error("foreign history");
      const { blocks, intact } = readMessageBlocks(m);
      if (!intact) continue;
      const text = blocks
        .flatMap((b) => (b.kind === "text" && typeof b.text === "string" ? [b.text] : []))
        .join("\n")
        .trim();
      const body = text.slice(0, 600).replace(/[\uD800-\uDBFF]$/, "");
      if (body)
        history.push({
          role: m.role === "user" ? "user" : "assistant",
          fragments: [{ source: "conversation", trust: "untrusted", body }],
        });
    }
    return history;
  });
}

// The adapter export is installed by the cloud composition package. An older
// deployment cannot supply an authorized projection and must stop before claim.
export async function runtimeDimensions(
  scope: Scope,
  facts: Facts,
  resolve: Resolver | undefined = Reflect.get(adapters, "resolveRuntimeDefaults"),
) {
  if (typeof resolve !== "function") throw Error("runtime defaults unavailable");
  const { digest, ...projection } = z
    .strictObject({
      l0: TextSchema.min(1),
      d1: TextSchema,
      d2: TextSchema,
      d3: TextSchema,
      d4: TextSchema,
      prefix: TextSchema,
      basis: z.array(RefSchema).min(1),
      digest: DigestSchema,
    })
    .parse(await resolve(scope, facts));
  const { l0, d1, d2, d3, d4, prefix } = projection;
  if (
    !l0.trim() ||
    prefix !== [l0, d1, d2, d3, d4].filter(Boolean).join("\n\n") ||
    runtimeDigest(projection) !== digest
  )
    throw Error("invalid runtime projection");
  // Keep the immutable platform floor even when the optional policy source is disabled.
  return HarnessDimensionsSchema.parse({
    d1: [l0, d1].filter(Boolean).join("\n\n"),
    d2,
    d3,
    d4,
    basisDigest: digest,
  });
}
export type HarnessService = { pool: Pool; env: Readonly<NodeJS.ProcessEnv> };
export async function prepareSigning(
  service: HarnessService | undefined,
  prisma: PrismaClient,
  scope: Scope,
  profile: HarnessTarget,
  route: { version: string; agent: AgentProbe; peer: { wss?: boolean; clientVersion?: string } },
  text?: string,
) {
  const { version, agent, peer } = route;
  if (!supportsHarnessEnvelope(version)) {
    if (
      version === "3.0.7" &&
      profile.permissionMode === "read_only" &&
      service?.env.STAGE_A_RUNTIME_LEGACY_READONLY === "1"
    )
      return;
    throw new ClientError(
      "CONFLICT",
      "此任务需要四维签名和目录保护，请升级至炬灵 CLI 3.0.8 或更高版本并重新确认绑定",
    );
  }
  if (!protectedChannel(profile.agentId, agent.protocolVersion, profile.permissionMode))
    throw new ClientError("CONFLICT", "此引擎或权限模式尚不能核验系统指令与隔离，受保护任务未派发");
  if (
    !service ||
    !peer.wss ||
    version !== peer.clientVersion ||
    !agent.admission ||
    !agent.protocolVersion
  )
    throw new ClientError("CONFLICT", "本机签名通道未核准");
  const sign = signingKey(service.env);
  try {
    const history = await authorizedHistory(prisma, scope);
    const dimensions = await transact(service.pool, scope, (db) =>
      runtimeDimensions(scope, {
        db,
        profile,
        terminal: true,
        permissionMode: profile.permissionMode,
        dynamic: text
          ? {
              task: { goal: "", constraints: [], procedure: profile.permissionMode, evidence: [] },
              untrusted: [],
              history,
              latest: [{ source: "conversation", trust: "untrusted", body: text }],
            }
          : undefined,
      }),
    );
    return {
      sign,
      dimensions,
      history,
      protocolVersion: agent.protocolVersion,
      admissionDigest: runtimeDigest(agent.admission),
    };
  } catch {
    throw new ClientError("CONFLICT", "无法核验四维指令或会话授权，消息未发送");
  }
}
