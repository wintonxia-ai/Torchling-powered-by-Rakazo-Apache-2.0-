import { createHmac, timingSafeEqual } from "node:crypto";
import { IdSchema, ScopeSchema } from "@rakazo/contracts/stage-a";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { encryptionKeyWarning, resolveEncryptionKey } from "@rakazo/core/node/secrets-guard";
import type { PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, runAsTenant } from "@rakazo/db";
import { z } from "zod";
import { isPersonalVaultScope } from "../../secrets/vault/vault-access.js";
import { isNativeTool, nativeInputs, nativeWrites } from "./native-work.tool-definition.js";

export const nativePath = "/internal/torchling/personal-tools";
export async function privateMain(
  prisma: PrismaClient,
  home: { userId: string; spaceId: string; botId: string },
) {
  const org = companyWorkspaceOrg();
  if (!org) return false;
  return runAsTenant(home, async () => {
    if (!(await isPersonalVaultScope(prisma, home))) return false;
    // Routing peers require a computer. These APIs only need an active, private main assistant.
    const [row] = await prisma.$queryRaw<{ id: string }[]>`
    SELECT b.id FROM torchling_governance.private_skill_workspaces h
    JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid AND m.role IN ('owner','admin','member')
    JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
    JOIN public.spaces s ON s.id=h.space AND s."organizationId"=h.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
    JOIN public.bots b ON b.id=h.main_bot AND b."spaceId"=h.space AND b."userId"=h.uid
      AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
    JOIN public.threads t ON t."isHome" AND t."botId"=b.id AND t."spaceId"=s.id AND t."userId"=h.uid
      AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND t."helperBotId" IS NULL
    WHERE h.org=${org} AND h.uid=${home.userId} AND h.space=${home.spaceId} AND h.main_bot=${home.botId}
      AND torchling_governance.bot_access_workspace(h.org,h.uid,b.id,h.space) IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM public.space_members o WHERE o."spaceId"=s.id AND o."userId"<>h.uid)
    LIMIT 1 FOR SHARE OF m,u,s,b,t`;
    return row?.id === home.botId;
  });
}

const envelope = z.strictObject({
  at: z.int(),
  scope: ScopeSchema,
  runId: IdSchema,
  fence: z.int().nonnegative(),
  effectId: IdSchema.optional(),
  name: z.string().refine(isNativeTool),
  args: z.record(z.string(), z.unknown()),
});
export type NativeRequest = z.infer<typeof envelope>;

function signingUnavailable() {
  // Never permit a development fallback for the worker-to-API signature.
  return !!encryptionKeyWarning({ ENCRYPTION_KEY: process.env.ENCRYPTION_KEY });
}
function signature(body: string) {
  if (signingUnavailable()) throw Error("内部工具签名不可用");
  return createHmac("sha256", resolveEncryptionKey())
    .update("torchling:personal-tools:v1\n")
    .update(body)
    .digest();
}

// The worker signs the exact body after Stage-A authorization. Writes also need
// a live, executing effect. No cookie, API token or model-selected actor is accepted.
export function readNativeRequest(body: string, mac: string | undefined) {
  if (
    !mac ||
    !/^[a-f0-9]{64}$/.test(mac) ||
    !timingSafeEqual(signature(body), Buffer.from(mac, "hex"))
  )
    return;
  const result = envelope.safeParse(JSON.parse(body));
  if (!result.success) return;
  const x = result.data;
  if (
    Math.abs(Date.now() - x.at) > 30000 ||
    x.scope.channel !== "native" ||
    !isNativeTool(x.name) ||
    nativeWrites.includes(x.name) !== !!x.effectId ||
    !nativeInputs[x.name].safeParse(x.args).success
  )
    return;
  return x;
}

export const nativeNotReady = { error: "内部业务工具暂未就绪，请稍后再试或联系管理员。" };

export function nativeEndpoint() {
  if (signingUnavailable()) return;
  const origin = process.env.API_URL?.trim() || "http://127.0.0.1:3100";
  if (!URL.canParse(nativePath, origin)) return;
  const url = new URL(nativePath, origin);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return;
  return url;
}

export function prepareNativeRequest(request: Omit<NativeRequest, "at">) {
  try {
    const url = nativeEndpoint();
    if (!url) return;
    const body = JSON.stringify({ ...request, at: Date.now() });
    return { url, body, mac: signature(body).toString("hex") };
  } catch {
    // A malformed local request or unavailable signing key must not acquire a write claim.
    return undefined;
  }
}

export async function forwardNative(
  { url, body, mac }: NonNullable<ReturnType<typeof prepareNativeRequest>>,
  signal: AbortSignal,
) {
  const abort = deadlineSignal(20000, signal);
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: abort,
    headers: {
      "Content-Type": "application/json",
      "X-Torchling-Signature": mac,
    },
    body,
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    if (response.status === 403) return { error: "本次操作未获授权。" };
    if (response.status === 400) return { error: "请检查时间与工具参数。" };
    throw Error("业务服务暂不可用。");
  }
  return z
    .looseObject({ ok: z.literal(true) })
    .parse(await readBoundedJsonResponse<unknown>(response, 512 * 1024, abort));
}
