import { createHmac, timingSafeEqual } from "node:crypto";
import type { ArtifactStore } from "@rakazo/adapter-kit";
import type { BlobStore, DocRunService } from "@rakazo/adapters/doc-engine";
import { cadExtension } from "@rakazo/contracts/cad-preview";
import type { Pool } from "@rakazo/db";
import type { DirectCheck, DocActor, MediaConfig, TicketProof } from "@rakazo/db/doc-engine";
import {
  authorize,
  DocError,
  engineTx,
  lockDocument,
  openTicket,
  requireDoc,
  verifySpace,
} from "@rakazo/db/doc-engine";
import { getLogger } from "@rakazo/logging";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { CollabServices } from "./collab-session.js";
import { describeTicket } from "./collab-session.js";
import {
  fileSpaceAsset,
  registerLegacyFileSpaceEntry,
  registerLegacyWorkArtifact,
  syncFileSpaceAssetProjection,
  syncWorkArtifactProjection,
  workArtifactAsset,
} from "./resumable-uploads.js";
import type { Authority } from "./revocation-sync.js";
import { syncProjection } from "./revocation-sync.js";
export const docs = "/api/v1/torchling/documents",
  stream = "/api/v1/torchling/doc-stream";
export type Docs = {
  collab?: CollabServices;
  recheckSubscriptions?: () => Promise<void>;
  pool: Pool;
  org: string;
  origin: string;
  store: BlobStore;
  sourcePool?: Pool;
  artifactStore?: ArtifactStore;
  authority?: Authority;
  onMaintenanceError?: (job: "gc" | "expiry" | "projection") => void;
  streamAccess?: (path: string) => void;
  readers?: Partial<Record<BlobStore["backend"], BlobStore>>;
  media?: MediaConfig;
  sessionFor: (req: Request) => Promise<{
    sessionId: string;
    actor: { userId: string; spaceId?: string };
    botId?: string;
    conversationId?: string;
  } | null>;
  resolveLegacy?: (actor: DocActor, input: unknown) => Promise<string>;
  resolveRun?: (ctx: Parameters<DocRunService>[0]) => Promise<DocActor>;
  directPolicy?: DirectCheck;
  purgeDerived?: (org: string, id: string) => Promise<void>;
  push?: (topic: string, event: Record<string, unknown>) => void;
};
const installed = new Map<string, Docs>();
export function hasDocumentRuntime() {
  return installed.size > 0;
}
export function configured(org: string) {
  return installed.get(org);
}
export function install(d: Docs) {
  requireDoc(!installed.has(d.org), "DUPLICATE_DOC_ENGINE", 503);
  installed.set(d.org, d);
  return () => installed.delete(d.org);
}
export function getDocs(org: string) {
  const d = configured(org);
  requireDoc(d, "DOC_ENGINE_UNAVAILABLE", 503);
  return d;
}
export async function identify(
  d: Docs,
  userId: string,
  sessionId: string,
  botId?: string,
  conversationId?: string,
): Promise<DocActor> {
  return engineTx(d.pool, d.org, async (tx) => {
    const member = (
      await tx.query(`select id from public.member where "organizationId"=$1 and "userId"=$2`, [
        d.org,
        userId,
      ])
    ).rows[0];
    requireDoc(member?.id && sessionId);
    return {
      org: d.org,
      userId,
      sessionId,
      memberId: member.id,
      actorType: "human",
      botId,
      conversationId,
    };
  });
}
// The browser session is personal. Bind only a published, explicitly granted file
// to its stored Bot, never a conversation or a Bot supplied by the caller.
async function postedActor(d: Docs, a: DocActor, id: string) {
  if (a.botId || a.conversationId || a.actorType !== "human") return a;
  const post = await engineTx(
    d.pool,
    a.org,
    async (tx) =>
      (
        await tx.query<{ bot_id: string }>(
          `select d.bot_id from a_doc_assets d join a_doc_access_grants g on g.org=d.org and g.doc_id=d.id and g.bot_id=d.bot_id
   where d.org=$1 and d.id=$2 and d.source_kind='public_bot_file' and d.owner_kind='bot_knowledge'
   and d.owner_object_id=d.bot_id and d.deleted_at is null and d.conversation_id is null
   and g.source_layer='bot_post_explicit' and g.conversation_id is null and g.revoked_at is null
   and g.member_id=$3 and g.subject_user_id=$4 limit 1`,
          [a.org, id, a.memberId, a.userId],
        )
      ).rows[0],
  );
  return post ? { ...a, botId: post.bot_id } : a;
}
export async function session(c: Context, d: Docs) {
  if (c.req.method !== "GET") requireDoc(c.req.header("origin") === new URL(d.origin).origin);
  const s = await d.sessionFor(c.req.raw);
  requireDoc(s?.sessionId);
  const a = await identify(d, s.actor.userId, s.sessionId, s.botId, s.conversationId);
  const actor = c.req.param("docId") ? await postedActor(d, a, docId(c)) : a;
  return { ...actor, sessionSpaceId: s.actor.spaceId };
}
export function docId(c: Context) {
  return z.uuid().parse(c.req.param("docId"));
}
export function bearer(c: Context, d: Docs): TicketProof {
  requireDoc(!c.req.raw.headers.has("cookie"), "COOKIE_FORBIDDEN_ON_STREAM", 400);
  const token = /^Bearer ([\w-]{43})$/.exec(c.req.header("authorization") ?? "")?.[1];
  requireDoc(token);
  return { org: d.org, token };
}
export async function jsonBody(c: Context) {
  try {
    return await c.req.json<unknown>();
  } catch {
    throw new DocError("INVALID_DOC_INPUT", 400);
  }
}
export async function canSubscribe(
  d: Docs,
  a: DocActor,
  id: string,
  ticketId: string,
  token: string,
) {
  requireDoc(a.org === d.org);
  a = await postedActor(d, a, id);
  return engineTx(d.pool, d.org, async (tx) => {
    const locked = await lockDocument(tx, a, id);
    await authorize(locked);
    const row = locked.tickets.find(
      (t) =>
        t.id === ticketId &&
        t.user_id === a.userId &&
        t.session_id === a.sessionId &&
        t.member_id === a.memberId &&
        t.channel_kind === "api_bearer" &&
        t.bot_id === (a.botId ?? null) &&
        t.conversation_id === (a.conversationId ?? null) &&
        Number(t.bound_user_epoch) === locked.personal &&
        Number(t.bound_global_epoch) === locked.global,
    );
    requireDoc(row);
    const topic = ["doc.acl", a.org, id, a.userId, a.sessionId].join(":");
    const expected = createHmac("sha256", row.token_hash).update(topic).digest("base64url");
    requireDoc(
      /^[\w-]{43}$/.test(token) && timingSafeEqual(Buffer.from(token), Buffer.from(expected)),
    );
    return { topic, expiresAt: row.expires_at };
  });
}
const binding = {
  conversationId: z.string().min(1).max(160).optional(),
  botId: z.string().min(1).max(160).optional(),
};
export const chatBinding = z.strictObject({
  ...binding,
  botId: z.string().min(1).max(160),
  spaceId: z.string().min(1).max(160),
});

// These are lookup hints only. Never attach client-supplied scope until the
// locked native asset, owner's live grant and signed-in space all agree.
export async function chatActor(
  d: Docs,
  a: DocActor,
  id: string,
  scope: z.infer<typeof chatBinding>,
) {
  requireDoc(a.org === d.org && a.actorType === "human" && !a.botId && !a.conversationId);
  // Assignment uploads store their channel in owner_object_id and have
  // no conversation_id. The grant must still match the exact stored pair.
  const assignment = scope.conversationId?.startsWith("assignment:")
    ? scope.conversationId
    : undefined;
  const candidate = {
    ...a,
    botId: scope.botId,
    conversationId: assignment ? undefined : scope.conversationId,
  };
  return engineTx(d.pool, a.org, async (tx) => {
    const locked = await lockDocument(tx, candidate, id);
    const asset = locked.asset;
    requireDoc(
      asset.source_kind === "chat_upload" &&
        asset.created_by === a.userId &&
        asset.created_member_id === a.memberId &&
        asset.bot_id === scope.botId &&
        asset.conversation_id === (candidate.conversationId ?? null),
    );
    const personal = asset.owner_kind === "public_bot_conversation";
    requireDoc(
      personal
        ? !!candidate.conversationId && asset.owner_object_id === candidate.conversationId
        : asset.owner_kind === "workbench_conversation" &&
            !candidate.conversationId &&
            asset.owner_object_id === (assignment ?? "desk") &&
            !!asset.space_id,
    );
    // Public conversations are stored without space_id. Resolve the Bot in
    // the authenticated request's space as well as checking its owner.
    if (asset.space_id) requireDoc(asset.space_id === scope.spaceId);
    else await verifySpace(tx, candidate, { space_id: scope.spaceId });
    const grant = await authorize(locked);
    requireDoc(grant.source_layer === (personal ? "public_bot_conv_owner" : "workbench_owner"));
    return candidate;
  });
}

export async function boundActor(
  d: Docs,
  a: DocActor & { sessionSpaceId?: string },
  id: string,
  input: unknown,
) {
  const hint = z.object(binding).parse(input);
  if (!a.botId && !a.conversationId && hint.botId) {
    requireDoc(a.sessionSpaceId);
    const chat = {
      botId: hint.botId,
      conversationId: hint.conversationId,
      spaceId: a.sessionSpaceId,
    };
    return { actor: await chatActor(d, a, id, chat), chat };
  }
  checkBinding(a, input);
  return { actor: a, chat: undefined };
}

function checkBinding(a: DocActor, input: unknown) {
  const v = z.object(binding).parse(input);
  requireDoc(
    (v.conversationId === undefined || v.conversationId === a.conversationId) &&
      (v.botId === undefined || v.botId === a.botId),
  );
}
async function resolveDisk(d: Docs, a: DocActor, space: string | undefined, id: string) {
  const found = await fileSpaceAsset(d, a, space, id);
  if (found) return found;
  requireDoc(space, "LEGACY_ASSET_MISSING");
  return registerLegacyFileSpaceEntry(d, a, space, id);
}
async function resolveWorkArtifact(
  d: Docs,
  a: DocActor & { sessionSpaceId?: string },
  artifactId: string,
) {
  const found = await workArtifactAsset(d, a, artifactId);
  if (found) return found;
  return registerLegacyWorkArtifact(d, a, artifactId);
}
async function resolveRegistered(
  d: Docs,
  a: DocActor & { sessionSpaceId?: string },
  input: unknown,
) {
  const ref = z
    .union([
      z.strictObject({ docId: z.uuid(), ...binding }),
      z.strictObject({
        sourceKind: z.literal("file_space_entry"),
        legacyRef: z.uuid().toLowerCase(),
        fileSpaceId: z.uuid().toLowerCase().optional(),
      }),
      z.strictObject({ url: z.string().max(2048).startsWith("/api/"), ...binding }),
      z.strictObject({
        sourceKind: z.enum([
          "dialogue_file",
          "group_file",
          "public_bot_file",
          "chat_upload",
          "work_artifact",
          "enterprise_standard_version",
          "ai_org_charter",
        ]),
        legacyRef: z.string().min(1).max(512),
      }),
    ])
    .parse(input);
  if ("docId" in ref) return ref.docId;
  if ("url" in ref) {
    const u = new URL(ref.url, d.origin);
    requireDoc(
      u.origin === new URL(d.origin).origin &&
        u.pathname.startsWith("/api/") &&
        !ref.url.includes("\\") &&
        !u.hash,
      "INVALID_SOURCE",
      400,
    );
    const path = "/api/v1/torchling/file-spaces/read";
    requireDoc(
      ref.url.split("?")[0] === u.pathname && !ref.url.includes("#"),
      "INVALID_SOURCE",
      400,
    );
    if (u.pathname === path) {
      const params = z
        .strictObject({ space: z.uuid().toLowerCase(), id: z.uuid().toLowerCase() })
        .safeParse(Object.fromEntries(u.searchParams));
      requireDoc(params.success && u.searchParams.size === 2, "INVALID_SOURCE", 400);
      return resolveDisk(d, a, params.data.space, params.data.id);
    }
    const match = u.pathname.match(/\/(files|uploads|artifacts)\/([\w.-]{1,160})$/);
    const kind =
      match?.[1] === "uploads"
        ? "chat_upload"
        : match?.[1] === "artifacts"
          ? "work_artifact"
          : match?.[1] === "files"
            ? "public_bot_file"
            : null;
    if (kind === "work_artifact" && match?.[2] && d.sourcePool && d.artifactStore) {
      return resolveWorkArtifact(d, a, match[2]);
    }
    const rows = await engineTx(
      d.pool,
      d.org,
      async (tx) =>
        (
          await tx.query<{ id: string }>(
            "select id from a_doc_assets where org=$1 and deleted_at is null and (legacy_ref=$2 or (source_kind=$3 and legacy_ref=$4)) limit 2",
            [d.org, ref.url, kind, match?.[2]],
          )
        ).rows,
    );
    const row = rows[0];
    requireDoc(row, kind ? "LEGACY_ASSET_MISSING" : "LEGACY_URL_UNMAPPED");
    requireDoc(rows.length === 1, "LEGACY_ASSET_AMBIGUOUS");
    return row.id;
  }
  if (ref.sourceKind === "file_space_entry")
    return resolveDisk(d, a, ref.fileSpaceId, ref.legacyRef);
  if (ref.sourceKind === "work_artifact" && d.sourcePool && d.artifactStore)
    return resolveWorkArtifact(d, a, ref.legacyRef);
  const row = await engineTx(
    d.pool,
    d.org,
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          "select id from a_doc_assets where org=$1 and source_kind=$2 and legacy_ref=$3",
          [d.org, ref.sourceKind, ref.legacyRef],
        )
      ).rows[0],
  );
  requireDoc(row, "LEGACY_ASSET_MISSING");
  return row.id;
}
// Wrap the P2 middleware so its frozen strict ticket schema always sees the legacy DTO first.
const pinnedOpens = new WeakSet<Request>();
export function wrapCollabTickets(app: Hono, d: Docs) {
  app.use(`${docs}/:docId/tickets`, async (c, next) => {
    await next();
    if (!d.collab || c.req.method !== "POST" || c.res.status !== 200) return;
    const result = await c.res.clone().json();
    if (result.ok === true && result.security_state === "verified") {
      if (cadExtension.safeParse(result.ticket.ext).success) return;
      const ticket = describeTicket(d, result.ticket, pinnedOpens.has(c.req.raw));
      c.res = c.json({
        ...result,
        ticket: "collab" in ticket ? { ...ticket, wopiEligible: false } : ticket,
      });
    }
  });
}
export function mountAcl(app: Hono, d: Docs) {
  app.post(`${docs}/resolve-legacy`, async (c) => {
    let reason = "LEGACY_BINDING_MISMATCH";
    try {
      const a = await session(c, d),
        input = await jsonBody(c);
      if (d.resolveLegacy) checkBinding(a, input);
      reason = "LEGACY_GRANT_MISSING";
      const id = d.resolveLegacy
        ? z.uuid().parse(await d.resolveLegacy(a, input))
        : await resolveRegistered(d, a, input);
      const posted = await postedActor(d, a, id);
      const { actor } = await boundActor(
        d,
        { ...posted, sessionSpaceId: a.sessionSpaceId },
        id,
        input,
      );
      let space: string | null | undefined;
      let workArtifactRef: string | null | undefined;
      const check = () =>
        engineTx(d.pool, a.org, async (tx) => {
          const locked = await lockDocument(tx, actor, id);
          if (locked.asset.owner_kind.endsWith("_disk")) space = locked.asset.source_file_space_id;
          if (locked.asset.source_kind === "work_artifact" && locked.asset.legacy_ref)
            workArtifactRef = locked.asset.legacy_ref;
          return authorize(locked);
        });
      // For chat/work artifacts backed by public.artifacts, always verify live
      // space membership and thread visibility before authorizing the projection.
      if (d.sourcePool && d.artifactStore && !actor.botId && !actor.conversationId) {
        const artifactMeta = await engineTx(
          d.pool,
          a.org,
          async (tx) =>
            (
              await tx.query<{ legacy_ref: string | null }>(
                "select legacy_ref from a_doc_assets where org=$1 and id=$2 and source_kind='work_artifact' and deleted_at is null",
                [a.org, id],
              )
            ).rows[0],
        );
        if (artifactMeta?.legacy_ref) {
          workArtifactRef = artifactMeta.legacy_ref;
          await syncWorkArtifactProjection(d, a, artifactMeta.legacy_ref, id);
        }
      }
      try {
        await check();
      } catch (error) {
        if (
          !(error instanceof DocError) ||
          !["SOURCE_FENCE_STALE", "DOC_ACCESS_REVOKED"].includes(error.code)
        )
          throw error;
        if (space) {
          await syncFileSpaceAssetProjection(d, a, space, id);
          await check();
        } else if (workArtifactRef && d.sourcePool && d.artifactStore) {
          await syncWorkArtifactProjection(d, a, workArtifactRef, id);
          await check();
        } else {
          throw error;
        }
      }
      return c.json({ ok: true, docId: id });
    } catch (error) {
      const e =
        error instanceof DocError
          ? error
          : error && typeof error === "object" && "code" in error && error.code === "42501"
            ? new DocError("DOC_ACCESS_REVOKED")
            : null;
      if (!e || ![403, 413, 415].includes(e.status)) throw error;
      if (e.status !== 403) reason = "LEGACY_VALIDATION_REJECTED";
      else if (e.code === "SOURCE_FENCE_STALE") reason = "LEGACY_FENCE_STALE";
      else if (
        ["LEGACY_ASSET_MISSING", "LEGACY_ASSET_AMBIGUOUS", "LEGACY_URL_UNMAPPED"].includes(e.code)
      )
        reason = e.code;
      c.header("X-Doc-Deny-Reason", reason);
      getLogger().warn("Document resolve denied", { reason, status: e.status });
      const code =
        e.status === 403 && e.code !== "SOURCE_FENCE_STALE" ? "DOC_ACCESS_REVOKED" : e.code;
      return c.json({ ok: false, code }, e.status);
    }
  });
  app.post(`${docs}/:docId/tickets`, async (c) => {
    const a = await session(c, d);
    const input = z
      .strictObject({
        revisionId: z.uuid().optional(),
        mode: z.enum(["read", "comment", "edit"]).optional(),
        ...binding,
      })
      .parse(await jsonBody(c));
    const { actor, chat } = await boundActor(d, a, docId(c), input);
    if (input.revisionId) pinnedOpens.add(c.req.raw);
    const ticket = await openTicket(
      d.pool,
      actor,
      docId(c),
      input.revisionId,
      d.media,
      input.revisionId ? "read" : input.mode,
    );
    if (cadExtension.safeParse(ticket.ext).success)
      requireDoc(
        ticket.derivedPerm === "read" && !ticket.canAiPropose && !ticket.saveUrl,
        "READ_ONLY_FORMAT",
        403,
      );
    return c.json({
      ok: true,
      security_state: "verified",
      ticket: chat ? { ...ticket, wsRevokeChannel: { ...ticket.wsRevokeChannel, chat } } : ticket,
    });
  });
  app.post(`${docs}/:docId/stream-ticket`, async (c) => {
    const a = await session(c, d);
    const input = z.strictObject({ ticketId: z.uuid() }).parse(await jsonBody(c));
    const id = docId(c);
    const rev = await engineTx(d.pool, a.org, async (tx) => {
      const doc = await lockDocument(tx, a, id);
      await authorize(doc);
      const t = doc.tickets.find(
        (t) =>
          t.id === input.ticketId &&
          t.session_id === a.sessionId &&
          t.member_id === a.memberId &&
          t.user_id === a.userId &&
          t.channel_kind === "api_bearer" &&
          t.bot_id === (a.botId ?? null) &&
          t.conversation_id === (a.conversationId ?? null) &&
          Number(t.bound_global_epoch) === doc.global &&
          Number(t.bound_user_epoch) === doc.personal,
      );
      requireDoc(t);
      return t;
    });
    const ticket = await openTicket(
      d.pool,
      a,
      id,
      rev.bound_revision_id,
      d.media,
      rev.derived_perm,
    );
    return c.json({ ok: true, ticket, mediaStreamUrl: ticket.mediaStreamUrl });
  });
  app.post(`${docs}/:docId/revoke`, async (c) => {
    const a = await session(c, d);
    // Self-revocation only. Cross-subject changes must originate in the authoritative source.
    const result = await syncProjection(d, a, docId(c), async () => null);
    return c.json({ ok: true, changed: !!result });
  });
}

// Reconstruct the event after a LISTEN reconnect without putting tenant or subject data in NOTIFY.
export async function subscriptionLoss(
  d: Docs,
  a: DocActor,
  id: string,
  ticket: string,
  topic: string,
) {
  const row = await engineTx(
    d.pool,
    d.org,
    async (tx) =>
      (
        await tx.query(
          `select g.revocation_epoch as global_epoch,u.revocation_epoch as user_epoch,
    case when u.revocation_epoch>t.bound_user_epoch then u.last_event_kind else 'refresh' end as kind
    from a_doc_open_tickets t
    join a_doc_acl_epochs g on g.org=t.org and g.doc_id=t.doc_id and g.subject_user_id='*'
    left join a_doc_acl_epochs u on u.org=g.org and u.doc_id=g.doc_id and u.subject_user_id=t.user_id
    where t.org=$1 and t.doc_id=$2 and t.id=$3 and t.user_id=$4 and t.session_id=$5 and t.revoked_at is not null`,
          [d.org, id, ticket, a.userId, a.sessionId],
        )
      ).rows[0],
  );
  if (!row) return;
  const kind = ["refresh", "downgrade_comment", "downgrade_readonly"].includes(row.kind)
    ? row.kind
    : "revoke_read";
  return {
    type: "acl.revoked",
    docId: id,
    topic,
    kind,
    newGlobalAclEpoch: Number(row.global_epoch),
    newUserAclEpoch: Number(row.user_epoch ?? 1),
    clientDirective:
      kind === "revoke_read"
        ? "purge_and_blank_immediately"
        : "freeze_readonly_and_reissue_read_ticket",
  };
}
