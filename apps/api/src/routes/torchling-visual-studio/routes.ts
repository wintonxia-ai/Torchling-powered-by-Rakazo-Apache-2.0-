import { randomUUID } from "node:crypto";
import type { JobPublisher } from "@rakazo/adapter-kit";
import type {
  VisualCreateSessionRequest,
  VisualIterateRequest,
} from "@rakazo/contracts/visual-studio";
import {
  SAFE_VISUAL_ID_RE,
  SAFE_VISUAL_REFERENCE_ID_RE,
  VisualApproveRequestSchema,
  VisualCreateSessionRequestSchema,
  VisualIdSchema,
  VisualIterateRequestSchema,
} from "@rakazo/contracts/visual-studio";
import { ClientError } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, runAsTenant } from "@rakazo/db";
import { VisualSessionError, withVisualSessionStore } from "@rakazo/db/visual-studio";
import { bestEffort, getLogger } from "@rakazo/logging";
import type { Context, Handler, Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { send } from "../torchling-groups/messages.js";
import { auditVisual } from "./audit.js";
import { enableGroupVisualCards, writeCard } from "./group-visual-cards.js";
import { approveVisual, targetDisk } from "./microdrive-commit.js";
import type { VisualActor } from "./rbac.js";
import { checkAccess, VisualDenied } from "./rbac.js";
import {
  sanitizeReferences,
  sanitizeRound,
  sha256,
  tier,
  VisualUpstreamError,
  validatePreview,
  visualSession,
} from "./sanitizer.js";
import type { PreviewKind, VisualStudioUpstreamPort } from "./upstream-client.js";

export type VisualRuntime = {
  pool: Pool;
  prisma: PrismaClient;
  jobs: Pick<JobPublisher, "enqueueIn" | "cancelIn">;
  events: { notify: (threadId: string, seq: number) => Promise<void> };
  upstream: VisualStudioUpstreamPort;
};
export type VisualStudioDeps = VisualRuntime & {
  origin: string;
  requestSession: (
    request: Request,
  ) => Promise<{ actor: { userId: string; spaceId: string }; sessionId: string } | null>;
};

const prefix = "/api/v1/torchling/visual-studio";
const search = z.strictObject({
  sessionId: VisualIdSchema,
  query: z.string().trim().max(500).default(""),
  limit: z.int32().min(1).max(100).default(100),
});
class InvalidInput extends ClientError {
  constructor() {
    super("BAD_REQUEST", "视觉请求无效", "INVALID_INPUT");
  }
}
class Gone extends Error {}
async function body<T>(c: Context, schema: z.ZodType<T>) {
  let raw: unknown;
  try {
    raw = await c.req.json<unknown>();
  } catch {
    throw new InvalidInput();
  }
  const result = schema.safeParse(raw);
  if (!result.success) throw new InvalidInput();
  return result.data;
}

async function create(deps: VisualRuntime, a: VisualActor, request: VisualCreateSessionRequest) {
  const { pool, prisma } = deps;
  const before = await withVisualSessionStore(pool, a, async (_store, tx) => {
    const access = await checkAccess(tx, prisma, a, request, "canCreate");
    return { bot: access.boundBotId, disk: await targetDisk(tx, a, request.scopeType) };
  });
  const sessionId = VisualIdSchema.parse(
    await deps.upstream.create({ title: request.title, initialPrompt: request.initialPrompt }),
  );
  const result = await withVisualSessionStore(pool, a, async (store, tx) => {
    const access = await checkAccess(tx, prisma, a, request, "canCreate");
    if (access.boundBotId !== before.bot) throw new VisualDenied();
    const cardMessageId = access.group
      ? (
          await send(access.group.ctx, access.group.g, {
            requestId: randomUUID(),
            body: "视觉方案",
            mentions: [],
          })
        ).messageId
      : randomUUID();
    const base = {
      cardMessageId,
      sessionId,
      boundBotId: access.boundBotId,
      approverUserIds: [a.userId],
    };
    const session = await store.createSession(
      request.scopeType === "managed_group"
        ? {
            ...base,
            scopeType: request.scopeType,
            groupId: request.groupId,
            targetFileSpaceId: before.disk,
          }
        : {
            ...base,
            scopeType: request.scopeType,
            threadId: request.threadId,
            targetFileSpaceId: before.disk!,
          },
    );
    const signal = await writeCard(tx, prisma, a, access, session, true);
    await auditVisual(tx, a, "created", session);
    return { signal, data: visualSession(session, access.permissions) };
  });
  if (result.signal)
    await bestEffort(
      "publish new visual card",
      deps.events.notify(result.signal.threadId, result.signal.seq),
    );
  return result.data;
}

async function read(deps: VisualRuntime, a: VisualActor, sid: string, cacheOnly = false) {
  return withVisualSessionStore(deps.pool, a, async (store, tx) => {
    const session = await store.getSession(sid);
    const { permissions } = await checkAccess(tx, deps.prisma, a, session, "canView");
    if (session.status === "voided" || (cacheOnly && session.status === "approved"))
      throw new Gone();
    return { session, permissions };
  });
}
async function references(deps: VisualRuntime, sid: string, query?: string) {
  return sanitizeReferences(sid, await deps.upstream.references(sid, query));
}
async function validateSelections(deps: VisualRuntime, sid: string, r: VisualIterateRequest) {
  const choices = [...(r.wantElements ?? []), ...(r.avoidElements ?? [])];
  if (!r.referenceId && !choices.length) return;
  const refs = await references(deps, sid);
  if (r.referenceId && !refs.some((ref) => ref.refId === r.referenceId))
    throw new VisualDenied(404);
  for (const c of choices)
    if (
      !refs.some((ref) => ref.refId === c.refId && ref.elements.some((e) => e.id === c.elementId))
    )
      throw new VisualDenied(404);
}
async function iterate(
  deps: VisualRuntime,
  a: VisualActor,
  sessionId: string,
  r: VisualIterateRequest,
) {
  const { pool, prisma } = deps;
  const { lease, displayName } = await withVisualSessionStore(pool, a, async (store, tx) => {
    const s = await store.getSession(sessionId, true);
    const { displayName } = await checkAccess(tx, prisma, a, s, "canIterate");
    const lease = await store.acquireIterationLease({
      sessionId,
      baseRoundNo: r.baseRoundNo,
      displayName,
    });
    if (lease.replayed) throw new VisualSessionError(409, "ALREADY_APPROVED");
    return { lease, displayName };
  });
  const fence = { sessionId, leaseToken: lease.leaseToken };
  try {
    await validateSelections(deps, sessionId, r);
    const key = sha256(JSON.stringify([sessionId, a.userId, r]));
    const { summary, elementTags } = sanitizeRound(
      sessionId,
      r.baseRoundNo,
      displayName,
      await deps.upstream.iterate(sessionId, r, key),
    );
    const result = await withVisualSessionStore(pool, a, async (store, tx) => {
      const current = await store.getSession(sessionId, true);
      const access = await checkAccess(tx, prisma, a, current, "canIterate");
      if (current.latestDraftMeta?.versions.some((v) => v.draftId === summary.draftId))
        throw new VisualUpstreamError();
      const session = await store.commitIteration(fence, summary, elementTags);
      const signal = await writeCard(tx, prisma, a, access, session);
      await auditVisual(tx, a, "iterated", session);
      return { signal, data: visualSession(session, access.permissions) };
    });
    if (result.signal)
      await bestEffort(
        "publish visual iteration",
        deps.events.notify(result.signal.threadId, result.signal.seq),
      );
    return result.data;
  } catch (error) {
    if (error instanceof VisualSessionError && error.code === "LEASE_LOST") throw error;
    await withVisualSessionStore(pool, a, async (store, tx) => {
      const released = await store.releaseIteration(fence);
      await auditVisual(tx, a, "iteration_failed", released);
    });
    throw error;
  }
}
async function preview(
  c: Context,
  deps: VisualRuntime,
  a: VisualActor,
  sid: string,
  id: string,
  kind: PreviewKind,
) {
  const { session } = await read(deps, a, sid, true);
  let roundNo: number | undefined;
  if (kind === "reference") {
    if (!(await references(deps, sid)).some((r) => r.refId === id)) throw new VisualDenied(404);
  } else {
    const version = session.latestDraftMeta?.versions.find((v) => v.draftId === id);
    if (!version || !z.int32().positive().safeParse(version.roundNo).success)
      throw new VisualDenied(404);
    roundNo = version.roundNo;
  }
  const media = await deps.upstream.preview(sid, id, kind, roundNo);
  const bytes = validatePreview(media, kind);
  // Membership and approval may change while the upstream body streams.
  await read(deps, a, sid, true);
  return c.body(new Uint8Array(bytes), 200, {
    "Content-Type": media.mime,
    "Content-Disposition": "inline",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
    "X-Torchling-Asset-Tier": tier,
  });
}

export function mountVisualStudio(app: Hono, deps: VisualStudioDeps) {
  const orgId = companyWorkspaceOrg();
  const origin = new URL(deps.origin).origin;
  if (orgId) enableGroupVisualCards(orgId);
  function route(run: (c: Context, actor: VisualActor, sid: string) => Promise<Response>): Handler {
    return async (c) => {
      c.header("Cache-Control", "private, no-store");
      const { sid = "", draftId, refId, kind } = c.req.param();
      if (
        [c.req.param("sid"), draftId].some(
          (value) => value !== undefined && !SAFE_VISUAL_ID_RE.test(value),
        ) ||
        (refId !== undefined && !SAFE_VISUAL_REFERENCE_ID_RE.test(refId)) ||
        (kind !== undefined && kind !== "clean" && kind !== "legend")
      )
        return c.notFound();
      const login = await deps.requestSession(c.req.raw);
      if (!login?.sessionId || !login.actor.userId) return c.json({ code: "UNAUTHENTICATED" }, 401);
      const { spaceId, userId } = login.actor;
      if (!orgId || !spaceId) return c.json({ code: "FORBIDDEN" }, 403);
      const a = { orgId, spaceId, userId, loginId: login.sessionId };
      return runAsTenant({ spaceId, userId }, async () => {
        try {
          const selected = c.req.header("x-rakazo-space-id");
          if (
            c.req.header("x-api-key") !== undefined ||
            c.req.header("x-bot-token") !== undefined ||
            (selected !== undefined && selected !== spaceId)
          )
            throw new VisualDenied();
          if (
            c.req.method === "POST" &&
            (c.req.header("origin") !== origin ||
              c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
          )
            throw new VisualDenied();
          if (new URL(c.req.url).search) throw new InvalidInput();
          return await run(c, a, sid);
        } catch (error) {
          if (
            error instanceof VisualDenied ||
            (error instanceof VisualSessionError && error.status === 404)
          ) {
            await bestEffort(
              "audit visual denial",
              withVisualSessionStore(deps.pool, a, async (_store, tx) =>
                auditVisual(tx, a, "denied", undefined, sid || undefined),
              ),
            );
            return c.json({ code: error.code }, error.status);
          }
          if (error instanceof VisualSessionError)
            return c.json({ code: error.code, ...error.details }, error.status);
          if (error instanceof Gone) return c.json({ code: "PREVIEW_GONE" }, 410);
          if (error instanceof InvalidInput) return c.json({ code: error.code }, 400);
          const code =
            error instanceof VisualUpstreamError ? error.code : "VISUAL_STUDIO_UNAVAILABLE";
          getLogger().warn("visual_studio.request_failed", { code });
          return c.json({ code }, 503);
        }
      });
    };
  }
  const limit = requestBodyLimit(4 * 1024 * 1024);
  app.post(
    `${prefix}/sessions`,
    limit,
    route(async (c, a) =>
      c.json(await create(deps, a, await body(c, VisualCreateSessionRequestSchema)), 201),
    ),
  );
  app.get(
    `${prefix}/sessions/:sid`,
    route(async (c, a, sid) => {
      const current = await read(deps, a, sid);
      if (current.session.status === "approved")
        return c.json(visualSession(current.session, current.permissions));
      const refs = await references(deps, sid);
      const latest = await read(deps, a, sid);
      return c.json(visualSession(latest.session, latest.permissions, refs));
    }),
  );
  app.post(
    `${prefix}/references/search`,
    limit,
    route(async (c, a) => {
      const { sessionId, query, limit } = await body(c, search);
      await read(deps, a, sessionId, true);
      const refs = await references(deps, sessionId, query);
      await read(deps, a, sessionId, true);
      return c.json({ references: refs.slice(0, limit) });
    }),
  );
  app.post(
    `${prefix}/sessions/:sid/iterate`,
    limit,
    route(async (c, a, sid) =>
      c.json(await iterate(deps, a, sid, await body(c, VisualIterateRequestSchema))),
    ),
  );
  app.get(
    `${prefix}/sessions/:sid/drafts/:draftId/preview`,
    route((c, a, sid) => preview(c, deps, a, sid, c.req.param("draftId")!, "preview")),
  );
  app.get(
    `${prefix}/sessions/:sid/drafts/:draftId/sketch/:kind`,
    route((c, a, sid) =>
      preview(
        c,
        deps,
        a,
        sid,
        c.req.param("draftId")!,
        c.req.param("kind") === "clean" ? "clean" : "legend",
      ),
    ),
  );
  app.get(
    `${prefix}/sessions/:sid/references/:refId/preview`,
    route((c, a, sid) => preview(c, deps, a, sid, c.req.param("refId")!, "reference")),
  );
  app.post(
    `${prefix}/sessions/:sid/approve`,
    limit,
    route(async (c, a, sid) =>
      c.json(await approveVisual(deps, a, sid, await body(c, VisualApproveRequestSchema))),
    ),
  );
}
