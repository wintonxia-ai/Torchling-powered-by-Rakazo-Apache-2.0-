import { createHash, randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, JsonColumnMismatchError, readJsonColumn } from "@rakazo/db";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { clientErrorStatus } from "../../client-error-status.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import type {
  GrantRecord,
  GrantWithMember,
  ProjectAdminStore,
  ProjectAdminTransaction,
} from "./grants.js";
import { prismaProjectAdminStore } from "./grants.js";

const base = "/api/v1/torchling/project-admins";
const projectsPath = "/api/v1/torchling/projects";
const bodyLimit = 16_384;

type SessionFor = (request: Request) => Promise<{ actor: Actor } | null>;

export type ProjectAdminRoutesDeps = {
  /** The one enterprise this deployment serves. Never read from a request. */
  org: string;
  /** `env.webOrigin`: write requests must match its origin. */
  origin: string;
  store: ProjectAdminStore;
  sessionFor: SessionFor;
};

const identifier = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !value.includes("\u0000"), "标识不能包含 NUL");

// PostgreSQL stores uuid in lower case. Normalise before the advisory lock, receipt lookup and
// insert so two spellings of one uuid cannot pass as two different requests.
const requestId = z.uuid().transform((value) => value.toLowerCase());

const grantCommand = z.strictObject({
  requestId,
  projectId: identifier,
  memberId: identifier,
});

const revokeCommand = z.strictObject({
  requestId,
  projectId: identifier,
  memberId: identifier,
  expectedRevision: z.number().int().positive().max(2_147_483_646),
});

const grantView = z.object({
  id: z.string(),
  projectId: z.string(),
  memberId: z.string(),
  memberName: z.string().nullable(),
  revision: z.number(),
  grantedBy: z.string().nullable(),
  grantedByName: z.string().nullable(),
  grantedAt: z.string(),
  revokedBy: z.string().nullable(),
  revokedByName: z.string().nullable(),
  revokedAt: z.string().nullable(),
  active: z.boolean(),
  requestId: z.string(),
  revokeRequestId: z.string().nullable(),
});
type GrantView = z.infer<typeof grantView>;

const storedResponse = z.object({
  ok: z.literal(true),
  changed: z.boolean(),
  replayed: z.boolean(),
  grant: grantView,
});
type StoredResponse = z.infer<typeof storedResponse>;

/** A placeholder receipt written by the SQL migration for a real request from the old release. */
const legacyReceipt = z.object({ legacy: z.literal(true), reason: z.string() });
const receiptPayload = z.union([storedResponse, legacyReceipt]);
type ReceiptPayload = z.infer<typeof receiptPayload>;

const error = (message: string, code: string) => ({ error: message, code });

function iso(value: Date): string {
  return value.toISOString();
}

/**
 * The client only sends `requestId`; the server keeps this digest so a replay with the same id
 * and different content is refused instead of returning the earlier result.
 */
function commandHash(input: {
  org: string;
  action: "grant" | "revoke";
  projectId: string;
  memberId: string;
  expectedRevision: number | null;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        input.org,
        input.action,
        input.projectId,
        input.memberId,
        input.expectedRevision,
      ]),
    )
    .digest("hex");
}

function grantDto(record: GrantWithMember): GrantView {
  return {
    id: record.id,
    projectId: record.projectId,
    memberId: record.userId,
    memberName: record.memberName,
    revision: record.revision,
    grantedBy: record.grantedByUserId,
    grantedByName: record.grantedByName,
    grantedAt: iso(record.grantedAt),
    revokedBy: record.revokedByUserId,
    revokedByName: record.revokedByName,
    revokedAt: record.revokedAt ? iso(record.revokedAt) : null,
    active: record.revokedAt === null,
    requestId: record.requestId,
    revokeRequestId: record.revokeRequestId,
  };
}

function granted(inserted: GrantRecord, memberName: string, adminName: string): GrantWithMember {
  return { ...inserted, memberName, grantedByName: adminName, revokedByName: null };
}

/** Parse a receipt snapshot through the repo JSON-column helper; legacy placeholders are refused. */
function parseStored(value: unknown, requestId: string): StoredResponse {
  let payload: ReceiptPayload;
  try {
    payload = readJsonColumn(
      receiptPayload,
      value,
      {
        table: "torchling_governance.project_admin_grant_request",
        column: "response",
        id: requestId,
      },
      "reject",
    );
  } catch (failure) {
    if (failure instanceof JsonColumnMismatchError) {
      throw new ClientError(
        "CONFLICT",
        "请求回执无法重放，请先读取当前权限后再决定下一步",
        "IDEMPOTENCY_RECEIPT_INVALID",
      );
    }
    throw failure;
  }
  if ("legacy" in payload) {
    throw new ClientError(
      "CONFLICT",
      "历史请求的原始结果不可重放，请刷新当前权限后重新发起",
      "IDEMPOTENCY_RECEIPT_UNAVAILABLE",
    );
  }
  return payload;
}

/** Write requests must come from the deployment's own origin and carry JSON. */
function writeGuard(c: Context, origin: string): Response | null {
  if (c.req.header("origin") !== new URL(origin).origin) {
    return c.json(error("来源无效", "ORIGIN_REJECTED"), 403);
  }
  if (c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json") {
    return c.json(error("需要 JSON 请求", "JSON_REQUIRED"), 415);
  }
  return null;
}

/** A malformed JSON body is the caller's 400; anything else keeps propagating. */
async function readJson(c: Context): Promise<unknown> {
  return c.req.json().catch((failure: unknown) => {
    if (failure instanceof SyntaxError) return null;
    throw failure;
  });
}

function parseJson<T>(
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } },
  raw: unknown,
): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ClientError("BAD_REQUEST", "请求内容无效", "INVALID_REQUEST");
  return parsed.data;
}

function projectParam(c: Context): string {
  const parsed = identifier.safeParse(c.req.query("projectId"));
  if (!parsed.success) throw new ClientError("BAD_REQUEST", "请指定项目", "INVALID_REQUEST");
  return parsed.data;
}

async function currentActor(c: Context, deps: ProjectAdminRoutesDeps): Promise<Actor> {
  const session = await deps.sessionFor(c.req.raw);
  if (!session) throw new ClientError("UNAUTHORIZED", "请先登录炬灵", "UNAUTHORIZED");
  return session.actor;
}

async function answer(c: Context, run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (failure) {
    if (
      failure instanceof Error &&
      "meta" in failure &&
      (failure.meta as { code?: string })?.code === "P0409"
    )
      return c.json(error("项目已归档，请先恢复", "PROJECT_ARCHIVED"), 409);
    if (failure instanceof ClientError) {
      return c.json(error(failure.message, failure.code), clientErrorStatus(failure.kind));
    }
    throw failure;
  }
}

async function enterpriseAdminOrThrow(tx: ProjectAdminTransaction, org: string, actor: Actor) {
  const admin = await tx.enterpriseAdmin(org, actor.userId);
  if (!admin) {
    throw new ClientError("FORBIDDEN", "需要企业管理员身份", "ENTERPRISE_ADMIN_REQUIRED");
  }
  return admin;
}

async function enterpriseMemberOrThrow(tx: ProjectAdminTransaction, org: string, actor: Actor) {
  const member = await tx.enterpriseMember(org, actor.userId);
  if (!member) {
    throw new ClientError("FORBIDDEN", "仅本企业成员可访问项目权限", "ENTERPRISE_MEMBER_REQUIRED");
  }
  return member;
}

async function projectOrThrow(
  tx: ProjectAdminTransaction,
  org: string,
  projectId: string,
  userId: string,
) {
  if (!(await tx.projectInEnterprise(org, projectId, userId))) {
    throw new ClientError("NOT_FOUND", "项目不存在或不属于本企业", "PROJECT_NOT_FOUND");
  }
}

function idempotencyConflict() {
  return new ClientError(
    "CONFLICT",
    "同一请求号已用于不同内容或不同类型的操作",
    "IDEMPOTENCY_CONFLICT",
  );
}

/** Return the receipt's saved response when this request id was already used for this command. */
async function replayStored(
  tx: ProjectAdminTransaction,
  org: string,
  requestId: string,
  action: "grant" | "revoke",
  hash: string,
): Promise<StoredResponse | null> {
  const receipt = await tx.requestReceipt(org, requestId);
  if (!receipt) return null;
  if (receipt.action !== action || receipt.commandHash !== hash) throw idempotencyConflict();
  return parseStored(receipt.response, requestId);
}

/**
 * Save the receipt of a successful result. If another request already owns this request id, the
 * saved snapshot wins: return it with changed=false and replayed=true instead of writing twice.
 */
async function saveReceipt(
  tx: ProjectAdminTransaction,
  input: {
    org: string;
    requestId: string;
    action: "grant" | "revoke";
    commandHash: string;
    grantId: string;
    response: StoredResponse;
  },
): Promise<StoredResponse> {
  const inserted = await tx.insertReceipt(input);
  if (inserted) return input.response;
  const winner = await replayStored(
    tx,
    input.org,
    input.requestId,
    input.action,
    input.commandHash,
  );
  if (!winner) throw idempotencyConflict();
  return { ...winner, changed: false, replayed: true };
}

async function grant(
  tx: ProjectAdminTransaction,
  org: string,
  actor: Actor,
  command: z.infer<typeof grantCommand>,
): Promise<StoredResponse> {
  const admin = await enterpriseAdminOrThrow(tx, org, actor);
  await tx.lockRequest(org, command.requestId);
  const hash = commandHash({
    org,
    action: "grant",
    projectId: command.projectId,
    memberId: command.memberId,
    expectedRevision: null,
  });
  const replayed = await replayStored(tx, org, command.requestId, "grant", hash);
  if (replayed) return { ...replayed, changed: false, replayed: true };

  // Lock order: request id -> relationship -> row reads/writes. The INSERT trigger re-enters the
  // same relationship key, so no revision can be computed from a stale snapshot.
  const canonical = await tx.resolveProject(org, command.projectId, actor.userId);
  if (!canonical)
    throw new ClientError("NOT_FOUND", "项目不存在或不属于本企业", "PROJECT_NOT_FOUND");
  command = { ...command, projectId: canonical };
  await tx.lockRelationship(org, command.projectId, command.memberId);
  await projectOrThrow(tx, org, command.projectId, actor.userId);
  const member = await tx.enterpriseMember(org, command.memberId);
  if (!member) {
    throw new ClientError("NOT_FOUND", "成员不存在或不属于本企业", "MEMBER_NOT_FOUND");
  }
  const existing = await tx.activeGrant(org, command.projectId, member.userId);
  if (existing) {
    const response: StoredResponse = {
      ok: true,
      changed: false,
      replayed: false,
      grant: grantDto(existing),
    };
    return saveReceipt(tx, {
      org,
      requestId: command.requestId,
      action: "grant",
      commandHash: hash,
      grantId: existing.id,
      response,
    });
  }

  const inserted = await tx.insertGrant({
    id: randomUUID(),
    org,
    projectId: command.projectId,
    userId: member.userId,
    grantedByUserId: actor.userId,
    requestId: command.requestId,
    commandHash: hash,
  });
  if (inserted) {
    const response: StoredResponse = {
      ok: true,
      changed: true,
      replayed: false,
      grant: grantDto(granted(inserted, member.name, admin.name)),
    };
    return saveReceipt(tx, {
      org,
      requestId: command.requestId,
      action: "grant",
      commandHash: hash,
      grantId: inserted.id,
      response,
    });
  }

  // A concurrent request won a unique index; read the winner back and record this receipt too.
  const raced = await tx.activeGrant(org, command.projectId, member.userId);
  if (raced) {
    const response: StoredResponse = {
      ok: true,
      changed: false,
      replayed: false,
      grant: grantDto(raced),
    };
    return saveReceipt(tx, {
      org,
      requestId: command.requestId,
      action: "grant",
      commandHash: hash,
      grantId: raced.id,
      response,
    });
  }
  throw new ClientError("CONFLICT", "项目负责人关系正在变更，请重试", "PROJECT_ADMIN_CONFLICT");
}

async function revoke(
  tx: ProjectAdminTransaction,
  org: string,
  actor: Actor,
  command: z.infer<typeof revokeCommand>,
): Promise<StoredResponse> {
  await enterpriseAdminOrThrow(tx, org, actor);
  await tx.lockRequest(org, command.requestId);
  const hash = commandHash({
    org,
    action: "revoke",
    projectId: command.projectId,
    memberId: command.memberId,
    expectedRevision: command.expectedRevision,
  });
  const replayed = await replayStored(tx, org, command.requestId, "revoke", hash);
  if (replayed) return { ...replayed, changed: false, replayed: true };

  // Same lock order as grant: request id -> relationship -> row lock/update.
  const canonical = await tx.resolveProject(org, command.projectId, actor.userId);
  if (!canonical)
    throw new ClientError("NOT_FOUND", "项目不存在或不属于本企业", "PROJECT_NOT_FOUND");
  command = { ...command, projectId: canonical };
  await tx.lockRelationship(org, command.projectId, command.memberId);
  await projectOrThrow(tx, org, command.projectId, actor.userId);
  const active = await tx.lockActiveGrant(org, command.projectId, command.memberId);
  if (!active) {
    throw new ClientError(
      "NOT_FOUND",
      "该项目没有可撤销的有效负责人关系",
      "PROJECT_ADMIN_GRANT_NOT_ACTIVE",
    );
  }
  if (active.revision !== command.expectedRevision) {
    throw new ClientError("CONFLICT", "授权已变更，请刷新后重试", "STALE_REVISION");
  }
  const revoked = await tx.revokeGrant({
    org,
    projectId: command.projectId,
    userId: command.memberId,
    revokedByUserId: actor.userId,
    expectedRevision: command.expectedRevision,
    requestId: command.requestId,
    commandHash: hash,
  });
  if (revoked) {
    const response: StoredResponse = {
      ok: true,
      changed: true,
      replayed: false,
      grant: grantDto(revoked),
    };
    return saveReceipt(tx, {
      org,
      requestId: command.requestId,
      action: "revoke",
      commandHash: hash,
      grantId: revoked.id,
      response,
    });
  }

  const after = await tx.activeGrant(org, command.projectId, command.memberId);
  if (after) throw new ClientError("CONFLICT", "授权已变更，请刷新后重试", "STALE_REVISION");
  throw new ClientError(
    "NOT_FOUND",
    "该项目没有可撤销的有效负责人关系",
    "PROJECT_ADMIN_GRANT_NOT_ACTIVE",
  );
}

/**
 * T47 routes. Exported for the tests and for the mount below; callers outside this module use
 * `mountTorchlingProject` only.
 */
export function createProjectAdminRoutes(deps: ProjectAdminRoutesDeps): Hono {
  const routes = new Hono();
  routes.use(`${base}/grant`, requestBodyLimit(bodyLimit));
  routes.use(`${base}/revoke`, requestBodyLimit(bodyLimit));

  routes.post(`${base}/grant`, (c) => {
    c.header("cache-control", "no-store");
    const guard = writeGuard(c, deps.origin);
    if (guard) return guard;
    return answer(c, async () => {
      const actor = await currentActor(c, deps);
      const command = parseJson(grantCommand, await readJson(c));
      const result = await deps.store.transaction((tx) => grant(tx, deps.org, actor, command));
      return c.json(result);
    });
  });

  routes.post(`${base}/revoke`, (c) => {
    c.header("cache-control", "no-store");
    const guard = writeGuard(c, deps.origin);
    if (guard) return guard;
    return answer(c, async () => {
      const actor = await currentActor(c, deps);
      const command = parseJson(revokeCommand, await readJson(c));
      const result = await deps.store.transaction((tx) => revoke(tx, deps.org, actor, command));
      return c.json(result);
    });
  });

  routes.get(base, (c) => {
    c.header("cache-control", "no-store");
    return answer(c, async () => {
      const actor = await currentActor(c, deps);
      const requested = projectParam(c);
      const includeHistoryRequested = ["1", "true"].includes(c.req.query("includeHistory") ?? "");
      const result = await deps.store.transaction(async (tx) => {
        const member = await enterpriseMemberOrThrow(tx, deps.org, actor);
        const admin = await tx.enterpriseAdmin(deps.org, actor.userId);
        const projectId = await tx.resolveProject(deps.org, requested, actor.userId);
        if (!projectId) {
          if (admin)
            throw new ClientError("NOT_FOUND", "项目不存在或不属于本企业", "PROJECT_NOT_FOUND");
          throw new ClientError("FORBIDDEN", "项目不可读", "PROJECT_ADMIN_READ_FORBIDDEN");
        }
        const lead = await tx.activeGrant(deps.org, projectId, member.userId);
        if (!admin && !lead) {
          throw new ClientError(
            "FORBIDDEN",
            "仅企业管理员或该项目负责人可查看",
            "PROJECT_ADMIN_READ_FORBIDDEN",
          );
        }
        // Recheck ownership for every reader. A lead whose project left the enterprise must not
        // keep reading the roster, and must not learn whether the project still exists.
        if (admin) await projectOrThrow(tx, deps.org, projectId, member.userId);
        else if (!(await tx.projectInEnterprise(deps.org, projectId, member.userId))) {
          throw new ClientError(
            "FORBIDDEN",
            "项目已不属于本企业或不可读",
            "PROJECT_ADMIN_READ_FORBIDDEN",
          );
        }
        const admins = await tx.activeGrants(deps.org, projectId);
        const history =
          admin && includeHistoryRequested ? await tx.revokedGrants(deps.org, projectId) : null;
        return {
          projectId,
          viewer: {
            role: admin ? "enterprise_admin" : "project_admin",
            isEnterpriseAdmin: Boolean(admin),
            isProjectAdmin: Boolean(lead),
          },
          admins: admins.map(grantDto),
          history: history ? history.map(grantDto) : null,
        };
      });
      return c.json({ ok: true, ...result });
    });
  });

  routes.get(`${base}/me`, (c) => {
    c.header("cache-control", "no-store");
    return answer(c, async () => {
      const actor = await currentActor(c, deps);
      const requested = projectParam(c);
      const result = await deps.store.transaction(async (tx) => {
        const member = await enterpriseMemberOrThrow(tx, deps.org, actor);
        const admin = await tx.enterpriseAdmin(deps.org, actor.userId);
        const isEnterpriseAdmin = Boolean(admin);
        const projectId = await tx.resolveProject(deps.org, requested, actor.userId);
        if (!projectId || !(await tx.projectInEnterprise(deps.org, projectId, member.userId))) {
          return {
            projectId: requested,
            isProjectAdmin: false,
            isEnterpriseAdmin,
            canManage: isEnterpriseAdmin,
            role: null,
            reason: "PROJECT_NOT_IN_ENTERPRISE",
          };
        }
        const found = await tx.activeGrant(deps.org, projectId, member.userId);
        if (!found) {
          return {
            projectId,
            isProjectAdmin: false,
            isEnterpriseAdmin,
            canManage: isEnterpriseAdmin,
            role: null,
            reason: "NO_ACTIVE_GRANT",
          };
        }
        return {
          projectId,
          isProjectAdmin: true,
          isEnterpriseAdmin,
          canManage: isEnterpriseAdmin,
          role: "project_admin",
          reason: "ACTIVE_GRANT",
          grantId: found.id,
          revision: found.revision,
          grantedAt: iso(found.grantedAt),
        };
      });
      return c.json({ ok: true, ...result });
    });
  });

  routes.get(projectsPath, (c) => {
    c.header("cache-control", "no-store");
    return answer(c, async () => {
      const actor = await currentActor(c, deps);
      const projects = await deps.store.transaction(async (tx) => {
        await enterpriseAdminOrThrow(tx, deps.org, actor);
        return tx.enterpriseProjects(deps.org);
      });
      return c.json({ ok: true, projects });
    });
  });

  return routes;
}

/**
 * Register T47 on the app. The project manager calls this from `app.ts`; the module never mounts
 * itself. `jobPool` keeps the call symmetric with the sibling Torchling routes; T47 reads and
 * writes through the injected `prisma` client only.
 */
export function mountTorchlingProject(
  app: Hono,
  jobPool: Pool,
  origin: string,
  prisma: PrismaClient,
  sessionFor: SessionFor,
) {
  void jobPool;
  const org = companyWorkspaceOrg();
  if (!org) return;
  app.route(
    "/",
    createProjectAdminRoutes({
      org,
      origin,
      store: prismaProjectAdminStore(prisma),
      sessionFor,
    }),
  );
}
