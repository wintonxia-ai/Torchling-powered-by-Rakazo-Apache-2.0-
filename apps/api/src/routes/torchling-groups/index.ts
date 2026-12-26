import { createHash } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import {
  companyWorkspaceOrg,
  contentEncryptionOf,
  projectAssistantsSql,
  runAsTenant,
} from "@rakazo/db";
import { DocError } from "@rakazo/db/doc-engine";
import type { Handler, Context as HttpContext } from "hono";
import { Hono } from "hono";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import type { RouterDeps } from "../../router.js";
import { maxUpload, readUpload, serveFile } from "../governance/rich-file-preview.js";
import { configured, getDocs } from "../torchling-documents/acl-and-tickets.js";
import {
  groupLinks,
  publishLinked,
  serveDocument,
  sourceActor,
} from "../torchling-documents/resumable-uploads.js";
import type { DiscussionJob, DiscussionRuntime } from "./discussion.js";
import { dispatcher, regenerate, setPause } from "./discussion.js";
import { decide, invite } from "./invites.js";
import { lifecycle, lifecycleInput } from "./lifecycle.js";
import { leave, manage, share, unshare } from "./members.js";
import { cursor, messages, revokeMessage, send } from "./messages.js";
import type { Context, Group, Identity } from "./model.js";
import {
  batchInput,
  check,
  createInput,
  cursorInput,
  empty,
  GroupError,
  groupId,
  inviteInput,
  messageId,
  pageInput,
  parse,
  pauseInput,
  regenerateInput,
  roleInput,
  sendInput,
  shareInput,
  uuid,
} from "./model.js";
import { detail, list, options } from "./reads.js";
import { authorize, bots, createGroup, lockGroup, member } from "./store.js";

type Operation = (ctx: Context) => Promise<unknown>;
type GroupOperation = (ctx: Context, g: Group) => Promise<unknown>;

async function transact<T>(
  pool: Pool,
  prisma: PrismaClient | undefined,
  identity: Identity,
  op: (ctx: Context) => Promise<T>,
  dispatch?: (jobs: DiscussionJob[]) => void,
) {
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await tx.query("SET LOCAL lock_timeout='2s'");
    await tx.query("SELECT set_config('app.org_id',$1,true)", [identity.org]);
    const ctx = await authorize(
      tx,
      identity,
      prisma ? contentEncryptionOf(prisma)?.ring : undefined,
    );
    const jobs: DiscussionJob[] = [];
    ctx.schedule = (job) => jobs.push(job);
    const result = await op(ctx);
    await tx.query("COMMIT");
    if (jobs.length && dispatch) setImmediate(() => dispatch(jobs));
    return result;
  } catch (error) {
    try {
      await tx.query("ROLLBACK");
    } catch (rollbackError) {
      discard = true;
      throw new AggregateError([error, rollbackError], "Group transaction rollback failed");
    }
    if (error instanceof Error && "code" in error && error.code === "42501")
      throw new GroupError(403);
    if (
      error instanceof Error &&
      "code" in error &&
      ["55P03", "40001", "40P01", "23505", "P0409"].includes(String(error.code))
    )
      throw new GroupError(409);
    throw error;
  } finally {
    tx.release(discard);
  }
}

async function nativeSeats(ctx: Context, missingGroup: boolean) {
  const { rows } = await ctx.tx.query<{
    id: string;
    name: string;
    botKind: string;
    teamId: string;
  }>(
    `SELECT a.id AS "teamId", b.id,b.name,'project' AS "botKind" FROM torchling_governance.ai_organizations a
             JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.link_space_id IS NULL
             JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id
             WHERE a.org=$1 AND a.space_id=$2 AND a.owner_id=$3 AND a.service_scope='internal'
              AND a.archived_at IS NULL AND a.paused_at IS NULL AND b."archivedAt" IS NULL
              AND b."spawnKey" IS NULL AND b."parentBotId" IS NULL
              AND torchling_governance.bot_principal_active($1,b.id) AND (NOT $4::boolean OR NOT EXISTS (
                SELECT FROM torchling_governance.group_conversations g
                WHERE g.org=a.org AND g.space_id=a.space_id AND g.creator_id=a.owner_id AND g.request_id=a.id
              )) ORDER BY b.name,b.id`,
    [ctx.org, ctx.spaceId, ctx.userId, missingGroup],
  );
  return rows;
}

async function createDefaultGroup(ctx: Context, teamId: string, rows: { id: string }[]) {
  const { spaceId } = ctx;
  const created = await createGroup(ctx, {
    name: `${ctx.space.name} · 协作群`,
    createSpaceId: spaceId,
    requestId: teamId,
  });
  // Creation and admission commit together. Never re-add manually removed seats on retry.
  if (created.replayed) return;
  const group = await lockGroup(ctx, created.groupId, true);
  for (const seat of rows) await invite(ctx, group, { kind: "bot", targetId: seat.id });
}

async function healAiOrgDefaultGroup(ctx: Context, expectedTeamId?: string) {
  if (!ctx.aiOrganization || !ctx.createScope) return;
  // Even a dissolved group owns its request id. Never restore it or re-add removed seats.
  const seats = await nativeSeats(ctx, true);
  const teamId = expectedTeamId ?? seats[0]?.teamId;
  if (teamId && seats.length && seats.every((seat) => seat.teamId === teamId))
    await createDefaultGroup(ctx, teamId, seats);
}

export async function ensureOrganizationGroup(
  pool: Pool,
  prisma: PrismaClient | undefined,
  identity: Identity,
  teamId: string,
) {
  const { spaceId, userId } = identity;
  await runAsTenant({ spaceId, userId }, () =>
    transact(pool, prisma, identity, (ctx) => healAiOrgDefaultGroup(ctx, teamId)),
  );
}

async function inboxSpace(ctx: Context) {
  check(ctx.createScope, 403);
  await healAiOrgDefaultGroup(ctx);
  const { me, items, invitations } = await list(ctx);
  // Read timestamps only for authorized projections. Keep the single-space response unchanged.
  const created = new Map<string, number>();
  if (items.length || invitations.length) {
    const { rows } = await ctx.tx.query<{ id: string; stamp: number }>(
      `SELECT group_id AS id, extract(epoch FROM created_at)::float8 AS stamp
       FROM torchling_governance.group_conversations
       WHERE org=$1 AND space_id=$2 AND group_id=ANY($3::text[])
       UNION ALL
       SELECT invite_id::text, extract(epoch FROM created_at)::float8
       FROM torchling_governance.group_invites
       WHERE org=$1 AND space_id=$2 AND invite_id=ANY($4::uuid[])`,
      [ctx.org, ctx.spaceId, items.map((g) => g.groupId), invitations.map((i) => i.inviteId)],
    );
    for (const row of rows) created.set(row.id, row.stamp);
  }
  const scope = { spaceId: ctx.space.id, spaceName: ctx.space.name };
  return {
    me,
    items: items.map((g) => ({ ...scope, ...g })),
    invitations: invitations.map((i) => ({ ...scope, ...i })),
    created,
  };
}

async function inbox(pool: Pool, prisma: PrismaClient, { org, userId }: Identity) {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id,kind,manager FROM torchling_governance.visible_workspaces($1,$2)
     WHERE kind IN ('shared','project','ai-organization') ORDER BY id`,
    [org, userId],
  );
  const pages: Awaited<ReturnType<typeof inboxSpace>>[] = [];
  for (const { id: spaceId } of rows) {
    try {
      const page = await runAsTenant({ spaceId, userId }, () =>
        transact(pool, prisma, { org, spaceId, userId }, inboxSpace),
      );
      pages.push(page);
    } catch (error) {
      if (!(error instanceof GroupError && error.status === 409)) throw error;
    }
  }
  const created = new Map(pages.flatMap((page) => [...page.created]));
  const newest = (a: string, b: string) =>
    (created.get(b) ?? 0) - (created.get(a) ?? 0) || a.localeCompare(b);
  return {
    me: pages[0]?.me ?? { id: userId, name: "" },
    items: pages
      .flatMap((page) => page.items)
      .sort(
        (a, b) =>
          Number(!!b.cursor?.pinned) - Number(!!a.cursor?.pinned) || newest(a.groupId, b.groupId),
      ),
    invitations: pages
      .flatMap((page) => page.invitations)
      .sort((a, b) => newest(a.inviteId, b.inviteId)),
  };
}

async function input(c: HttpContext, webOrigin: string) {
  const params = new URL(c.req.url).searchParams;
  if (c.req.method === "POST") {
    if (
      c.req.header("origin") !== webOrigin ||
      c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json"
    )
      throw new GroupError(403, true);
    check(!params.size, 400);
    try {
      return await c.req.json<unknown>();
    } catch (error) {
      if (error instanceof SyntaxError) throw new GroupError(400);
      throw error;
    }
  }
  const query = Object.fromEntries(params);
  check(params.size === Object.keys(query).length, 400);
  return query;
}

export function mountTorchlingGroups(
  app: Hono,
  jobPool: Pool,
  origin: string,
  prisma: PrismaClient,
  requestSession: (request: Request) => Promise<{ actor: Actor } | null>,
  _events: RouterDeps["events"],
  runtime?: DiscussionRuntime,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  const api = new Hono();
  const dispatch = dispatcher(jobPool, prisma, runtime, (who, op) =>
    transact(jobPool, prisma, who, op),
  );
  const webOrigin = new URL(origin).origin;
  api.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });

  api.on(["GET", "POST"], "/:groupId/files", requestBodyLimit(maxUpload), async (c) => {
    try {
      check(
        c.req.header("x-api-key") === undefined && c.req.header("x-bot-token") === undefined,
        403,
      );
      const session = await requestSession(c.req.raw);
      check(session, 401);
      const { spaceId, userId } = session.actor;
      check(
        spaceId &&
          userId &&
          (!c.req.header("x-rakazo-space-id") || c.req.header("x-rakazo-space-id") === spaceId),
        403,
      );
      const id = parse(groupId, c.req.param("groupId"));
      const write = c.req.method === "POST";
      if (write)
        check(
          c.req.header("origin") === webOrigin &&
            c.req.header("content-type") === "application/octet-stream",
          403,
        );
      const file = write ? await readUpload(c) : null;
      if (write) check(file, 400);
      const actor = configured(org) ? await sourceActor(org, c.req.raw, userId) : undefined;
      const response = await runAsTenant(session.actor, () =>
        transact(jobPool, prisma, { org, spaceId, userId }, async (ctx) => {
          const g = await lockGroup(ctx, id, write);
          await member(ctx, g);
          if (file) {
            const data = parse(sendInput, {
              requestId: c.req.header("x-request-id"),
              body: file.name,
              replyTo: c.req.header("x-reply-to"),
            });
            const sent = await send(ctx, g, data);
            check(actor, 403);
            if (sent.replayed) {
              const prior = await groupLinks(ctx, g, actor, [sent.messageId]);
              const ref = prior.get(sent.messageId);
              check(ref && ref.sha256 === createHash("sha256").update(file.bytes).digest("hex"));
              return c.json({ ...sent, docId: ref.docId, revisionId: ref.revisionId }, 201);
            }
            const link = await publishLinked(
              getDocs(org),
              actor,
              {
                namespace: "torchling-attachments",
                ownerKind: "group_chat",
                ownerId: id,
                space_id: spaceId,
                source_group_id: id,
                sourceKind: "group_file",
                legacyRef: sent.messageId,
                grant: { layer: "group_participant", perm: "edit" },
              },
              file,
              async () => {
                await member(ctx, g);
              },
            );
            return c.json({ ...sent, ...link }, 201);
          }
          const mid = parse(messageId, c.req.query("file"));
          const message = await messages(ctx, g, { limit: 1 }, mid, actor);
          check(message && "body" in message && message.file, 403);
          if ("docId" in message.file && actor)
            return serveDocument(c, getDocs(org), actor, message.file.docId);
          return serveFile(
            c,
            { name: message.body, ...message.file },
            async (offset, length) =>
              (
                await ctx.tx.query<{ chunk: Buffer }>(
                  "SELECT substring(bytes FROM $3 FOR $4) AS chunk FROM torchling_governance.visible_group_files WHERE group_id=$1 AND message_id=$2",
                  [id, mid, offset + 1, length],
                )
              ).rows[0]?.chunk,
          );
        }),
      );
      if (response instanceof Response) return response;
      throw Error("No file response");
    } catch (error) {
      if (error instanceof DocError) return c.json({ error: error.code }, error.status);
      if (error instanceof GroupError) {
        const status = error.status === 404 ? 403 : error.status;
        return c.json({ error: error.message }, status);
      }
      throw error;
    }
  });
  api.use("*", requestBodyLimit(64 * 1024));
  const authenticated =
    (run: (identity: Identity, c: HttpContext, body: unknown) => Promise<unknown>): Handler =>
    async (c) => {
      try {
        check(
          c.req.header("x-api-key") === undefined && c.req.header("x-bot-token") === undefined,
          403,
        );
        const session = await requestSession(c.req.raw);
        check(session, 401);
        const { userId, spaceId } = session.actor;
        const space = c.req.header("x-rakazo-space-id");
        check(userId && spaceId && (space === undefined || space === spaceId), 403);
        const body = await input(c, webOrigin);
        const result = await runAsTenant(session.actor, () =>
          run({ org, spaceId, userId }, c, body),
        );
        return c.json(result);
      } catch (error) {
        if (error instanceof GroupError)
          return c.json({ error: error.message, code: error.code }, error.status);
        throw error;
      }
    };
  const handle = (prepare: (c: HttpContext, body: unknown) => Operation) =>
    authenticated((identity, c, body) =>
      transact(jobPool, prisma, identity, prepare(c, body), dispatch),
    );
  const group = (prepare: (c: HttpContext, body: unknown) => GroupOperation) =>
    handle((c, body) => {
      const id = parse(groupId, c.req.param("groupId"));
      const write = c.req.method === "POST";
      const op = prepare(c, body);
      return async (ctx) => {
        const g = await lockGroup(ctx, id, write);
        if (write && !c.req.path.endsWith("/lifecycle")) check(!g.dissolved_at, 403);
        return op(ctx, g);
      };
    });
  const noInput = (op: GroupOperation) =>
    group((_, body) => {
      parse(empty, body);
      return op;
    });

  api.get(
    "/inbox",
    authenticated((identity, _, query) => {
      parse(empty, query);
      return inbox(jobPool, prisma, identity);
    }),
  );
  api.get(
    "/",
    handle((_, query) => {
      parse(empty, query);
      return async (ctx) => {
        await healAiOrgDefaultGroup(ctx);
        return list(ctx);
      };
    }),
  );
  api.post(
    "/",
    handle((_, body) => {
      const data = parse(createInput, body);
      return async (ctx) => {
        const created = await createGroup(ctx, data);
        if (!created.replayed && data.invitees?.length) {
          const g = await lockGroup(ctx, created.groupId, true);
          for (const item of data.invitees) {
            if (item.kind === "bot") {
              const b = (await bots(ctx, g)).find((b) => b.id === item.targetId);
              check(
                b &&
                  (b.bot_kind === "public" ||
                    b.own_private ||
                    (ctx.aiOrganization && b.bot_kind === "project") ||
                    (ctx.projectSpace &&
                      b.bot_kind === "project" &&
                      b.share_id === null &&
                      b.can_invite)),
                403,
              );
              if (b.own_private && !b.share_id) await share(ctx, g, b.id);
            }
            await invite(ctx, g, item);
          }
        }
        return created;
      };
    }),
  );
  api.get(
    "/candidates",
    handle((_, query) => {
      parse(empty, query);
      return async (ctx) => {
        check(ctx.createScope, 403);
        const humans = (
          await ctx.tx.query(
            "SELECT id,name FROM torchling_governance.group_people($1,$2,NULL) WHERE id<>$3 ORDER BY name,id",
            [ctx.org, ctx.spaceId, ctx.userId],
          )
        ).rows;
        if (ctx.aiOrganization) {
          const rows = await nativeSeats(ctx, false);
          return {
            spaceKind: "ai-organization",
            humans,
            bots: rows.map(({ id, name, botKind }) => ({ id, name, botKind })),
          };
        }
        const bots = (
          await ctx.tx.query(
            'SELECT id,name,kind AS "botKind" FROM torchling_discussion.candidates($1,$2)',
            [ctx.org, ctx.spaceId],
          )
        ).rows;
        if (ctx.projectSpace) {
          const project = await ctx.tx.query(
            `SELECT DISTINCT p.bot AS id,p.name,'project' AS "botKind" FROM (
   ${projectAssistantsSql} AND torchling_governance.bot_principal_active($1,b.id)
 ) p ORDER BY p.name, p.bot`,
            [ctx.org, ctx.spaceId, ctx.userId],
          );
          bots.unshift(...project.rows);
        }
        return { spaceKind: ctx.projectSpace ? "project" : "shared", humans, bots };
      };
    }),
  );
  api.post(
    "/:groupId/pause",
    group((_, body) => {
      const data = parse(pauseInput, body);
      return (ctx, g) => setPause(ctx, g, data.paused);
    }),
  );
  api.post(
    "/:groupId/lifecycle",
    group((_, body) => {
      const data = parse(lifecycleInput, body);
      return (ctx, g) => lifecycle(ctx, g, data);
    }),
  );
  api.get("/:groupId", noInput(detail));
  api.get("/:groupId/options", noInput(options));
  api.get(
    "/:groupId/messages",
    group((c, query) => {
      const page = parse(pageInput, query);
      return async (ctx, g) =>
        messages(
          ctx,
          g,
          page,
          null,
          configured(org) ? await sourceActor(org, c.req.raw, ctx.userId) : undefined,
        );
    }),
  );
  api.get(
    "/:groupId/messages/:messageId",
    group((c, query) => {
      parse(empty, query);
      const id = parse(messageId, c.req.param("messageId"));
      return async (ctx, g) =>
        messages(
          ctx,
          g,
          { limit: 1 },
          id,
          configured(org) ? await sourceActor(org, c.req.raw, ctx.userId) : undefined,
        );
    }),
  );
  api.post(
    "/:groupId/messages",
    group((_, body) => {
      const data = parse(sendInput, body);
      return (ctx, g) => send(ctx, g, data);
    }),
  );
  api.post(
    "/:groupId/messages/:messageId/replies/:participantId/regenerate",
    handle((c, body) => {
      const group = parse(groupId, c.req.param("groupId"));
      const message = parse(messageId, c.req.param("messageId"));
      const participant = parse(uuid, c.req.param("participantId"));
      const { generation } = parse(regenerateInput, body);
      return (ctx) => regenerate(ctx, group, message, participant, generation);
    }),
  );
  api.post(
    "/:groupId/messages/:messageId/revoke",
    group((c, body) => {
      parse(empty, body);
      const id = parse(messageId, c.req.param("messageId"));
      return (ctx, g) => revokeMessage(ctx, g, id);
    }),
  );
  api.post(
    "/:groupId/cursor",
    group((_, body) => {
      const data = parse(cursorInput, body);
      return (ctx, g) => cursor(ctx, g, data);
    }),
  );
  api.post(
    "/:groupId/invite-batch",
    group((_, body) => {
      const { invitees } = parse(batchInput, body);
      return async (ctx, g) => {
        for (const item of invitees) await invite(ctx, g, item);
        return { ok: true };
      };
    }),
  );
  api.post(
    "/:groupId/invites",
    group((_, body) => {
      const data = parse(inviteInput, body);
      return (ctx, g) => invite(ctx, g, data);
    }),
  );
  for (const action of ["accept", "decline", "withdraw"] as const) {
    api.post(
      `/invites/:inviteId/${action}`,
      handle((c, body) => {
        parse(empty, body);
        const id = parse(uuid, c.req.param("inviteId"));
        return (ctx) => decide(ctx, id, action);
      }),
    );
  }
  api.post(
    "/:groupId/shares",
    group((_, body) => {
      const data = parse(shareInput, body);
      return (ctx, g) => share(ctx, g, data.botId);
    }),
  );
  api.post(
    "/:groupId/shares/:shareId/revoke",
    group((c, body) => {
      parse(empty, body);
      const id = parse(uuid, c.req.param("shareId"));
      return (ctx, g) => unshare(ctx, g, id);
    }),
  );
  for (const action of ["role", "remove", "revoke"] as const) {
    api.post(
      `/:groupId/members/:participantId/${action}`,
      group((c, body) => {
        const id = parse(uuid, c.req.param("participantId"));
        if (action === "role") {
          const data = parse(roleInput, body);
          return (ctx, g) => manage(ctx, g, id, data.role);
        }
        parse(empty, body);
        return (ctx, g) => manage(ctx, g, id, action);
      }),
    );
  }
  api.post("/:groupId/leave", noInput(leave));
  app.route("/api/torchling/groups", api);
}
