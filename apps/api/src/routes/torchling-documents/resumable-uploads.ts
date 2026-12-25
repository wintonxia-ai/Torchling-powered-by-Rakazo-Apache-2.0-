import { createHash, randomUUID } from "node:crypto";
import { createAdapterContext } from "@rakazo/adapter-kit";
import { DocumentBlobStore, fileMime, publishThenCommit } from "@rakazo/adapters/doc-engine";
import { uploadDigest, uploadInit } from "@rakazo/contracts";
import { retry } from "@rakazo/core";
import type { ContentKeyRing } from "@rakazo/db";
import type {
  Asset,
  Destination,
  DocActor,
  DocTx,
  Projection,
  UploadAuthority,
  UploadChunk,
} from "@rakazo/db/doc-engine";
import {
  authorize,
  checkQuota,
  commitRevision,
  DocError,
  docLock,
  engineTx,
  expectedChunkSize,
  insertPublished,
  lockDocument,
  lockFences,
  memberContext,
  readRevision,
  requireDoc,
  sweepUploads,
  UploadStore,
  verifySpace,
} from "@rakazo/db/doc-engine";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { serveFile } from "../governance/rich-file-preview.js";
import { send } from "../torchling-groups/messages.js";
import type { Group, Context as GroupContext } from "../torchling-groups/model.js";
import { sendInput } from "../torchling-groups/model.js";
import { authorize as groupActor, lockGroup } from "../torchling-groups/store.js";
import type { Docs } from "./acl-and-tickets.js";
import { docs, getDocs, identify, jsonBody, session } from "./acl-and-tickets.js";
import { readBytes } from "./revisions-and-stream.js";
import { referenced, syncProjection } from "./revocation-sync.js";
import { blockedUploadError, blockedUploadFileName } from "./upload-filename.js";

export type P2Docs = Docs & {
  resolveUpload?: UploadAuthority;
  groupKeys?: ContentKeyRing;
  customerFor?: (
    a: DocActor,
    ownerKind: string,
    ownerId: string,
    space?: string | null,
  ) => Promise<{ id: string; expiresAt: Date } | null>;
};
const sha = (v: Buffer) => createHash("sha256").update(v).digest("hex");
export async function sourceRead<T>(
  d: Docs,
  a: DocActor,
  space: string | undefined,
  run: (tx: DocTx) => Promise<T>,
) {
  requireDoc(d.sourcePool && d.org === a.org, "SOURCE_UNAVAILABLE", 503);
  const tx = await d.sourcePool.connect();
  try {
    await tx.query("begin");
    await tx.query(
      `select set_config('app.org_id',$1,true),set_config('app.user_id',$2,true),set_config('app.space_id',$3,true),set_config('app.session_id',$4,true),set_config('app.rls_bypass','off',true)`,
      [
        a.org,
        a.userId,
        space ?? ("sourceSpaceId" in a ? a.sourceSpaceId : undefined) ?? "",
        a.sessionId,
      ],
    );
    const result = await run(tx);
    await tx.query("commit");
    return result;
  } catch (err) {
    await tx.query("rollback");
    throw err;
  } finally {
    tx.release();
  }
}
export async function existingDisks(tx: DocTx, a: DocActor) {
  return (
    await tx.query(
      "select torchling_governance.files($1,$2,'catalog_existing','{}'::jsonb) as data",
      [a.org, a.sessionId],
    )
  ).rows[0]?.data;
}
export async function diskRights(
  d: Docs,
  a: DocActor,
  id: string,
  write = true,
  call?: DiskCall,
  targetSpaceId?: string,
) {
  const catalog = call
    ? await call("catalog_existing", {})
    : await sourceRead(d, a, undefined, (tx) => existingDisks(tx, a));
  const space = z
    .object({
      spaces: z.array(
        z.object({
          id: z.uuid(),
          native: z.string().nullable(),
          kind: z.enum(["private", "company", "project", "ai-org", "public-bot"]),
          permission: z.enum(["manage", "access"]),
          used: z.coerce.number().nonnegative(),
          quota: z.coerce.number().nonnegative(),
        }),
      ),
    })
    .parse(catalog)
    .spaces.find((s) => s.id === id || s.native === id);
  // Public mounts are read directly through file-spaces, never via document projections.
  requireDoc(space && space.kind !== "public-bot" && (!write || space.permission === "manage"));
  if (targetSpaceId && space.native) requireDoc(space.native === targetSpaceId);
  const kind = (
    {
      private: "private_disk",
      company: "company_disk",
      project: "project_disk",
      "ai-org": "ai_org_disk",
    } as const
  )[space.kind];
  const project = space.kind === "project" ? space.native : null;
  return {
    ownerKind: kind,
    ownerId: project ?? space.id,
    source_file_space_id: space.id,
    source_project_id: project,
    namespace: "torchling-attachments" as const,
    sourceKind: "file_space_entry",
    quota: space.quota,
    legacyUsed: space.used,
    grant: {
      layer: "file_space_acl",
      perm: space.permission === "manage" ? ("edit" as const) : ("read" as const),
      delete: space.permission === "manage",
    },
  };
}
export async function customerScope(
  d: P2Docs,
  a: DocActor,
  kind: string,
  id: string,
  space?: string | null,
) {
  const customer = await d.customerFor?.(a, kind, id, space);
  if (!customer) return {};
  requireDoc(customer.id && customer.expiresAt.getTime() > Date.now(), "CUSTOMER_DATA_EXPIRED");
  return { customer_id: customer.id, customerExpiresAt: customer.expiresAt };
}
export function uploadAuthority(d: P2Docs, diskCall?: DiskCall): UploadAuthority {
  if (d.resolveUpload) return d.resolveUpload;
  return async (tx, a, v) => {
    const id = v.ownerObjectId;
    let result: Destination;
    if (v.ownerKind.endsWith("_disk")) {
      const disk = await diskRights(d, a, id, true, diskCall);
      requireDoc(disk.ownerKind === v.ownerKind && disk.ownerId === id);
      result = disk;
    } else if (v.ownerKind === "group_chat") {
      const g = (
        await tx.query(
          "select space_id from group_participants where org=$1 and group_id=$2 and subject_id=$3 and kind='human' and left_at is null and revoked_at is null",
          [a.org, id, a.userId],
        )
      ).rows[0];
      requireDoc(g);
      await sourceRead(d, a, g.space_id, async (source) =>
        requireDoc(
          (
            await source.query(
              `select 1 from torchling_governance.group_participants p join public.space_members sm on sm.id=p.member_key and sm."userId"=p.subject_id where p.org=$1 and p.space_id=$2 and p.group_id=$3 and p.subject_id=$4 and p.kind='human' and p.left_at is null and p.revoked_at is null and torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) is true`,
              [a.org, g.space_id, id, a.userId],
            )
          ).rowCount,
        ),
      );
      result = {
        space_id: g.space_id,
        source_group_id: id,
        namespace: "torchling-attachments",
        sourceKind: "group_file",
        grant: { layer: "group_participant", perm: "edit" },
      };
    } else if (v.ownerKind === "enterprise_standard") {
      // Same membership and visible workspace gate as companyPolicyOrg(write=true).
      const space = "sourceSpaceId" in a ? a.sourceSpaceId : undefined;
      requireDoc(
        typeof space === "string" &&
          space &&
          (id === space || id === a.userId) &&
          !a.botId &&
          !a.conversationId,
      );
      await sourceRead(d, a, space, async (source) =>
        requireDoc(
          (
            await source.query(
              `select 1 from public.member m join public."user" u on u.id=m."userId"
        cross join torchling_governance.visible_workspaces($1,$2) v
        where m."organizationId"=$1 and m."userId"=$2 and m.id=$3 and m.role in ('owner','admin')
        and u."deactivatedAt" is null and v.id=$4 for share of m,u`,
              [a.org, a.userId, a.memberId, space],
            )
          ).rowCount,
        ),
      );
      result = {
        namespace: "torchling-knowledge",
        sourceKind: "native_upload",
        grant: { layer: "enterprise_standard_reader", perm: "edit" },
      };
    } else if (v.ownerKind === "bot_knowledge") {
      requireDoc(!a.conversationId && (!a.botId || a.botId === id));
      await sourceRead(d, a, undefined, async (source) => {
        const catalog = (
          await source.query(
            `select c.space from torchling_governance.public_bot_catalog c
          where c.org=$1 and c.bot=$2`,
            [a.org, id],
          )
        ).rows[0];
        requireDoc(catalog);
        await source.query("select set_config('app.space_id',$1,true)", [catalog.space]);
        const access = (
          await source.query(
            `select m.role in ('owner','admin') as admin from public.bots b
          join public.spaces s on s.id=b."spaceId" join public.member m on m."organizationId"=s."organizationId"
          join public."user" u on u.id=m."userId"
          where s."organizationId"=$1 and b.id=$2 and m."userId"=$3 and m.id=$4 and s.id=$5
          and b."archivedAt" is null and s."pausedAt" is null and s."deletingAt" is null
          and m.role in ('owner','admin','member') and u."deactivatedAt" is null for share of b,s,m,u`,
            [a.org, id, a.userId, a.memberId, catalog.space],
          )
        ).rows[0];
        requireDoc(access);
        // Check the latest audience after acquiring the same Bot lock as shared-file publishing.
        requireDoc(
          (
            await source.query(
              `select 1 from torchling_governance.public_chat_state c
          left join torchling_governance.representative_posts p on p.bot=c.bot
          left join torchling_governance.workspace_requests w on w.id=p.request and w.org=c.org and w.result_id=c.bot and w.state='approved'
          where c.org=$1 and c.bot=$2 and c.space=$4 and c.reason is null
          and (p.recipients is null or $3=any(p.recipients) or w.applicant=$3)
          and ($5::boolean or w.applicant=$3)`,
              [a.org, id, a.userId, catalog.space, access.admin],
            )
          ).rowCount,
        );
      });
      result = {
        namespace: "torchling-knowledge",
        sourceKind: "public_bot_file",
        grant: { layer: "bot_post_explicit", perm: "edit" },
      };
    } else if (v.ownerKind === "direct_dialogue") {
      requireDoc(
        id !== a.userId &&
          (
            await tx.query(
              `select 1 from public.member m join public."user" u on u.id=m."userId" where m."organizationId"=$1 and m."userId"=$2 and m.role in ('owner','member','admin') and u."deactivatedAt" is null`,
              [a.org, id],
            )
          ).rowCount,
      );
      result = {
        namespace: "torchling-attachments",
        sourceKind: "dialogue_file",
        grant: { layer: "direct_dialogue_peer", perm: "edit" },
      };
    } else if (
      v.ownerKind === "public_bot_conversation" ||
      v.ownerKind === "workbench_conversation"
    ) {
      requireDoc(a.conversationId === id && (v.ownerKind !== "public_bot_conversation" || a.botId));
      result = {
        space_id: v.spaceId,
        namespace: "torchling-attachments",
        sourceKind: "chat_upload",
        grant: {
          layer: a.botId ? "public_bot_conv_owner" : "workbench_owner",
          perm: "edit",
          promote: !!a.botId,
        },
      };
    } else throw new DocError("TARGET_AUTHORITY_REQUIRED");
    return {
      ...result,
      ...(await customerScope(d, a, v.ownerKind, id, result.space_id ?? result.source_project_id)),
    };
  };
}
export async function assembleUpload(
  chunks: UploadChunk[],
  row: Awaited<ReturnType<UploadStore["get"]>>["row"],
  read: (key: string) => Promise<Buffer>,
) {
  requireDoc(chunks.length === row.total_chunks, "UPLOAD_INCOMPLETE", 409);
  const bytes = Buffer.alloc(Number(row.expected_size_bytes));
  const digest = createHash("sha256");
  for (const [i, c] of chunks.entries()) {
    const part = await read(c.temp_storage_key);
    requireDoc(
      c.chunk_index === i &&
        part.length === expectedChunkSize(row, i) &&
        part.length === c.chunk_size &&
        sha(part) === c.chunk_sha256,
      "CHUNK_MISMATCH",
      409,
    );
    digest.update(part);
    part.copy(bytes, i * row.chunk_size_bytes);
  }
  requireDoc(digest.digest("hex") === row.expected_sha256, "DIGEST_MISMATCH", 409);
  return bytes;
}
export class ResumableUploads {
  readonly db: UploadStore;
  readonly blob: DocumentBlobStore;
  constructor(readonly d: P2Docs) {
    this.db = new UploadStore(d.pool, uploadAuthority(d));
    this.blob = new DocumentBlobStore(d.store);
  }
  async chunk(a: DocActor, id: string, index: number, bytes: Buffer, digest: string) {
    const { row } = await this.db.get(a, id);
    requireDoc(row.status === "open", "UPLOAD_CLOSED", 409);
    requireDoc(
      bytes.length === expectedChunkSize(row, index) && sha(bytes) === digest,
      "CHUNK_MISMATCH",
      400,
    );
    const org = /^[\w-]+$/.test(a.org) ? a.org : `~${Buffer.from(a.org).toString("base64url")}`;
    const key = `ns/${org}/torchling-temp/${id}/rev/${randomUUID()}/${digest}`;
    await this.d.store.put(key, bytes);
    try {
      const { result, retained } = await this.db.accept(a, id, {
        chunk_index: index,
        chunk_size: bytes.length,
        chunk_sha256: digest,
        temp_storage_key: key,
      });
      if (!retained) await this.blob.deleteObject(key);
      return result;
    } catch (e) {
      const retained = await engineTx(
        this.d.pool,
        a.org,
        async (tx) =>
          (
            await tx.query(
              "select 1 from a_doc_upload_chunks where org=$1 and temp_storage_key=$2",
              [a.org, key],
            )
          ).rowCount,
      );
      if (!retained) await this.blob.deleteObject(key);
      throw e;
    }
  }
  clean(id?: string) {
    return sweepUploads(
      this.d.pool,
      this.d.org,
      (k) =>
        retry(() => this.blob.deleteObject(k), {
          attempts: 4,
          delayMs: [30, 100, 300],
          retryable: (e) =>
            e instanceof Error && "code" in e && ["EPERM", "EBUSY"].includes(String(e.code)),
        }),
      id,
    );
  }
  async abort(a: DocActor, id: string) {
    const { result } = await this.db.finish(a, id);
    await this.clean(id);
    return { ...result, receivedChunks: [], missingChunkCount: result.totalChunks };
  }
  async complete(a: DocActor, id: string) {
    const { status, row, chunks } = await this.db.get(a, id);
    if (status.status === "completed") return status;
    requireDoc(status.status === "open", "UPLOAD_CLOSED", 409);
    let bytes: Buffer;
    try {
      bytes = await assembleUpload(chunks, row, (key) => this.d.store.read(key));
    } catch (err) {
      const after = await this.db.get(a, id);
      if (after.status.status === "completed") return after.status;
      throw err;
    }
    const docId = randomUUID();
    const result = await publishThenCommit(
      this.d.store,
      { org: a.org, namespace: row.namespace, docId, name: row.file_name, bytes },
      async (publication) => {
        const finish = (db: UploadStore, link?: { legacyRef: string; ownerId?: string }) =>
          db.finish(a, id, { docId, publication, chunks, link });
        const out =
          this.d.sourcePool &&
          [
            "group_chat",
            "direct_dialogue",
            "company_disk",
            "project_disk",
            "private_disk",
            "ai_org_disk",
          ].includes(row.owner_kind)
            ? await sourceRead(this.d, a, row.space_id ?? undefined, async (tx) => {
                await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
                  `doc-source:${a.org}:${id}`,
                ]);
                // Revalidate on this source transaction. A second checkout while the
                // engine holds the member lock can block behind concurrent disk lists.
                const db = row.owner_kind.endsWith("_disk")
                  ? new UploadStore(
                      this.d.pool,
                      uploadAuthority(this.d, () => existingDisks(tx, a)),
                    )
                  : this.db;
                const current = await db.get(a, id);
                if (current.status.status === "completed")
                  return { created: false, result: current.status };
                const link = await attachUpload(this.d, tx, a, row, publication.mime);
                return finish(db, link);
              })
            : await finish(this.db);
        if (!out.created) await this.blob.deleteObject(publication.key);
        return out;
      },
      (k) => referenced(this.d, k),
    );
    if (result.created) await this.clean(id);
    return result.result;
  }
}
export async function sourceSession(c: Context, d: Docs) {
  const principal = await d.sessionFor(c.req.raw);
  const actor = await session(c, { ...d, sessionFor: async () => principal });
  const sourceSpaceId = z
    .string()
    .min(1)
    .optional()
    .parse(principal && "spaceId" in principal.actor ? principal.actor.spaceId : undefined);
  return { ...actor, sourceSpaceId };
}
export function mountResumableUploads(app: Hono, d: P2Docs) {
  const uploads = new ResumableUploads(d),
    path = `${docs}/uploads`,
    item = `${path}/:uploadId`;
  const id = (c: Context) => z.uuid().parse(c.req.param("uploadId"));

  app.post(`${path}/init`, async (c) => {
    const a = await sourceSession(c, d);
    const v = uploadInit.parse(await jsonBody(c));
    if (blockedUploadFileName(v.fileName))
      throw new DocError("UNSUPPORTED_MEDIA_TYPE", 400, {
        ok: false,
        code: "UNSUPPORTED_MEDIA_TYPE",
        error: blockedUploadError,
      });
    if (v.ownerKind === "project_disk" && !d.resolveUpload)
      v.ownerObjectId = (await diskRights(d, a, v.ownerObjectId)).ownerId;
    requireDoc(!v.parent || v.ownerKind.endsWith("_disk"), "INVALID_PARENT", 400);
    requireDoc(
      !v.replyTo || ["group_chat", "direct_dialogue"].includes(v.ownerKind),
      "INVALID_REPLY",
      400,
    );
    return c.json(await uploads.db.init(a, v));
  });
  const status = async (c: Context) =>
    c.json((await uploads.db.get(await sourceSession(c, d), id(c))).status);
  app.get(item, status);
  app.get(`${item}/status`, status);
  app.on(
    ["PUT", "POST"],
    [`${item}/chunks/:index`, `${item}/chunk/:index`],
    requestBodyLimit(16777216),
    async (c) => {
      const a = await sourceSession(c, d);
      const hash = uploadDigest.parse(c.req.header("x-chunk-sha256"));
      return c.json(
        await uploads.chunk(
          a,
          id(c),
          z.coerce.number().int().parse(c.req.param("index")),
          Buffer.from(await c.req.arrayBuffer()),
          hash,
        ),
      );
    },
  );
  app.post(`${item}/complete`, async (c) =>
    c.json(await uploads.complete(await sourceSession(c, d), id(c))),
  );
  app.on(["POST", "DELETE"], `${item}/abort`, async (c) =>
    c.json(await uploads.abort(await sourceSession(c, d), id(c))),
  );
  app.delete(item, async (c) => c.json(await uploads.abort(await sourceSession(c, d), id(c))));
  const sweep = () => uploads.clean().catch(() => d.onMaintenanceError?.("expiry"));
  const timer = setInterval(sweep, 30000);
  timer.unref();
  return () => clearInterval(timer);
}

// The original source owns visibility. Regrant only after the current message, membership
// period or folder has been checked, never by a user-supplied document id alone.
export async function linkedFiles(
  d: Docs,
  a: DocActor,
  kind: string,
  refs: string[],
  scope: string,
  projection: Projection,
  check: (asset: Asset) => Promise<boolean>,
) {
  if (!refs.length) return new Map<string, Linked>();
  const rows = await engineTx(d.pool, a.org, async (tx) => {
    await memberContext(tx, a);
    return (
      await tx.query<Linked>(
        `select legacy_ref as ref,id as "docId",current_revision_id as "revisionId",detected_mime as mime,size_bytes::int as size,sha256 from a_doc_assets where org=$1 and source_kind=$2 and legacy_ref=any($3::text[]) and coalesce(source_file_space_id,owner_object_id)=$4 and security_state='verified' and deleted_at is null and (customer_expires_at is null or customer_expires_at>clock_timestamp()) order by id`,
        [a.org, kind, refs, scope],
      )
    ).rows;
  });
  const allowed = new Map<string, Linked>();
  for (const row of rows) {
    try {
      await syncProjection(d, a, row.docId, async (_tx, asset) =>
        !(await check(asset))
          ? null
          : (kind === "group_file" || kind === "dialogue_file") &&
              asset.created_member_id === a.memberId &&
              asset.created_by === a.userId
            ? { ...projection, perm: "edit" }
            : projection,
      );
      await engineTx(d.pool, a.org, async (tx) => authorize(await lockDocument(tx, a, row.docId)));
      allowed.set(row.ref, row);
    } catch (err) {
      if (!(err instanceof DocError && err.status === 403)) throw err;
    }
  }
  return allowed;
}
export type Linked = {
  ref: string;
  docId: string;
  revisionId: string;
  mime: string;
  size: number;
  sha256: string;
};
export async function serveDocument(
  c: Context,
  d: Docs,
  a: DocActor,
  id: string,
  download = false,
) {
  const current = () =>
    engineTx(d.pool, a.org, async (tx) => {
      const locked = await lockDocument(tx, a, id);
      const grant = await authorize(locked);
      requireDoc(!download || grant.can_download);
      return { asset: locked.asset, rev: await readRevision(locked) };
    });
  const { asset, rev } = await current();
  const read = async (offset: number, length: number) => {
    const bytes = await readBytes(d, rev, offset, length);
    requireDoc((await current()).rev.id === rev.id);
    return bytes;
  };
  if (download) {
    const bytes = await read(0, Number(rev.size_bytes));
    c.header("Content-Type", asset.detected_mime);
    c.header(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(asset.file_name)}`,
    );
    return c.body(new Uint8Array(bytes));
  }
  return serveFile(
    c,
    { name: asset.file_name, size: Number(rev.size_bytes), mime: asset.detected_mime },
    read,
  );
}
export async function sourceActor(org: string, request: Request, userId: string) {
  const d = getDocs(org),
    s = await d.sessionFor(request);
  requireDoc(s?.sessionId && s.actor.userId === userId);
  return identify(d, userId, s.sessionId);
}
export async function publishLinked(
  d: P2Docs,
  a: DocActor,
  source: Destination & { ownerKind: string; ownerId: string; legacyRef: string },
  file: { name: string; bytes: Buffer },
  check: () => Promise<void>,
  edit?: Pick<Linked, "docId" | "revisionId">,
) {
  const { name, bytes } = file;
  const docId = edit?.docId ?? randomUUID();
  const customer = await customerScope(
    d,
    a,
    source.ownerKind,
    source.ownerId,
    source.space_id ?? source.source_project_id,
  );
  const registration = { ...source, ...customer, id: docId, name };
  return publishThenCommit(
    d.store,
    { org: a.org, docId, name, namespace: source.namespace, bytes },
    (p) =>
      engineTx(d.pool, a.org, async (tx) => {
        await memberContext(tx, a);
        const f = await lockFences(tx, a, registration, true);
        await verifySpace(tx, a, source);
        await check();
        await checkQuota(tx, a.org, source, p.size, edit?.docId);
        if (edit) {
          const locked = await lockDocument(tx, a, docId);
          await authorize(locked, "edit");
          requireDoc(
            edit.revisionId === locked.asset.current_revision_id,
            "DOC_REVISION_CONFLICT",
            409,
          );
          return commitRevision(
            locked,
            { baseRevisionId: edit.revisionId, baseEtag: locked.asset.current_etag },
            p,
            "saved",
          );
        }
        await docLock(tx, a.org, docId);
        return insertPublished(tx, a, registration, p, source.grant, f);
      }),
    (k) => referenced(d, k),
  );
}

export async function groupLinks(ctx: GroupContext, g: Group, a: DocActor, ids: string[]) {
  const d = getDocs(ctx.org);
  const active = (
    await ctx.tx.query(
      `select 1 from torchling_governance.group_participants where group_id=$1 and member_key=$2 and subject_id=$3 and kind='human' and left_at is null and revoked_at is null and torchling_governance.project_group_period_valid(org,space_id,subject_id,joined_at) is true`,
      [g.group_id, ctx.key, a.userId],
    )
  ).rowCount;
  if (!active) return new Map<string, Linked>();
  return linkedFiles(
    d,
    a,
    "group_file",
    ids,
    g.group_id,
    { layer: "group_participant", perm: "read" },
    async (asset) => asset.source_group_id === g.group_id && asset.space_id === ctx.spaceId,
  );
}
export function dialogueLinks(d: Docs, a: DocActor, pair: string, refs: string[]) {
  return linkedFiles(
    d,
    a,
    "dialogue_file",
    refs,
    pair,
    { layer: "direct_dialogue_peer", perm: "read" },
    async (asset) => asset.owner_kind === "direct_dialogue" && asset.owner_object_id === pair,
  );
}
export function pairKey(one: string, two: string) {
  return sha(Buffer.from(JSON.stringify([one, two].sort())));
}
export async function dialoguePublish(
  d: Docs,
  a: DocActor,
  pair: string,
  seq: string,
  name: string,
  bytes: Buffer,
) {
  return publishLinked(
    d,
    a,
    {
      namespace: "torchling-attachments",
      sourceKind: "dialogue_file",
      ownerKind: "direct_dialogue",
      ownerId: pair,
      legacyRef: seq,
      grant: { layer: "direct_dialogue_peer", perm: "read" },
    },
    { name, bytes },
    async () => {
      requireDoc(a.memberId);
    },
  );
}
export async function diskCatalog(d: Docs, a: DocActor, value: unknown, requested?: string) {
  const catalog = z
    .object({ spaces: z.array(z.object({ id: z.uuid(), used: z.number() }).passthrough()) })
    .passthrough()
    .parse(value);
  if (requested) requireDoc(catalog.spaces.some((space) => space.id === requested));
  const totals = await engineTx(d.pool, a.org, async (tx) => {
    await memberContext(tx, a);
    return (
      await tx.query(
        `select source_file_space_id as id,sum(size_bytes) as used from a_doc_assets where org=$1 and source_file_space_id=any($2::text[]) and quota_counted and deleted_at is null group by source_file_space_id`,
        [a.org, catalog.spaces.map((s) => s.id)],
      )
    ).rows;
  });
  for (const space of catalog.spaces)
    space.used += Number(totals.find((t) => t.id === space.id)?.used ?? 0);
  return catalog;
}
const marker = "application/x-torchling-document";
// files() needs a current native membership even for a company disk. Resolve it
// server-side. A caller-supplied native Space is never evidence of disk access.
async function diskActor(d: Docs, a: DocActor) {
  requireDoc(a.actorType === "human" && !a.botId && !a.conversationId);
  const sourceSpaceId = await sourceRead(
    d,
    a,
    "",
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          `select id from torchling_governance.visible_workspaces($1,$2)
      where kind<>'shared' or manager order by (kind='private') desc,id limit 1`,
          [a.org, a.userId],
        )
      ).rows[0]?.id,
  );
  requireDoc(sourceSpaceId);
  return { ...a, sourceSpaceId };
}

export async function syncFileSpaceAssetProjection(
  d: Docs,
  a: DocActor,
  space: string,
  id: string,
) {
  const actor = await diskActor(d, a);
  // Use the same pool ordering as registration, including with one connection.
  await sourceRead(d, actor, actor.sourceSpaceId, (tx) =>
    syncProjection(d, actor, id, async (_tx, asset) => {
      requireDoc(asset.source_file_space_id === space);
      const rights = await diskRights(d, actor, space, false, () => existingDisks(tx, actor));
      requireDoc(
        rights.source_file_space_id === space &&
          rights.ownerKind === asset.owner_kind &&
          rights.ownerId === asset.owner_object_id,
      );
      return rights.grant;
    }),
  );
}

export async function fileSpaceAsset(d: Docs, a: DocActor, space: string | undefined, id: string) {
  return engineTx(d.pool, a.org, async (tx) => {
    await memberContext(tx, a);
    const rows = (
      await tx.query<{ id: string }>(
        `select id from a_doc_assets
    where org=$1 and deleted_at is null and source_file_space_id is not null
    and ($2::text is null or source_file_space_id=$2)
    and ((source_kind='file_space_entry' and legacy_ref=$3) or (legacy_ref is null and id::text=$3)) limit 2`,
        [a.org, space, id],
      )
    ).rows;
    requireDoc(rows.length < 2, "LEGACY_ASSET_AMBIGUOUS");
    return rows[0]?.id;
  });
}

export async function registerLegacyFileSpaceEntry(
  d: Docs,
  a: DocActor,
  space: string,
  id: string,
) {
  const actor = await diskActor(d, a);
  return sourceRead(d, actor, actor.sourceSpaceId, async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      `doc-legacy-file-space:${a.org}:${space}:${id}`,
    ]);
    const existing = await fileSpaceAsset(d, a, space, id);
    if (existing) return existing;
    const access = () => diskRights(d, actor, space, false, () => existingDisks(tx, actor));
    const rights = await access();
    requireDoc(rights.source_file_space_id === space);
    const entry = z
      .object({ name: z.string(), media: z.string().nullable(), content: z.string() })
      .safeParse(
        (
          await tx.query("select torchling_governance.files($1,$2,'read',$3::jsonb) as data", [
            a.org,
            a.sessionId,
            JSON.stringify({ space, id }),
          ])
        ).rows[0]?.data,
      );
    requireDoc(entry.success && entry.data.media !== marker, "LEGACY_ASSET_MISSING");
    const { content, name } = entry.data;
    const bytes = Buffer.from(content, "base64");
    requireDoc(bytes.length > 0 && bytes.length <= 16_777_216, "FILE_TOO_LARGE", 413);
    requireDoc(fileMime(name), "UNSUPPORTED_MEDIA_TYPE", 415);
    // publishThenCommit inspects the actual bytes before publishing. checkQuota
    // includes the original entry once, just like the first edit of a legacy file.
    const source = {
      ...rights,
      legacyRef: id,
      legacyUsed: Math.max(0, rights.legacyUsed - bytes.length),
    };
    const published = await publishLinked(d, actor, source, { name, bytes }, async () => {
      const latest = await access();
      requireDoc(
        latest.source_file_space_id === space &&
          latest.grant.perm === rights.grant.perm &&
          latest.quota === rights.quota &&
          latest.legacyUsed === rights.legacyUsed,
      );
    });
    return published.docId;
  });
}

type WorkArtifactRow = {
  id: string;
  space_id: string;
  bot_id: string | null;
  group_id: string | null;
  owner_user_id: string;
  name: string;
  mime_type: string;
  size: number;
  storage_key: string;
};

async function findAuthorizedWorkArtifact(
  tx: DocTx,
  org: string,
  a: DocActor,
  spaceId: string,
  artifactId: string,
): Promise<WorkArtifactRow | undefined> {
  return (
    await tx.query<WorkArtifactRow>(
      `select
        ar.id,
        ar."spaceId" as space_id,
        ar."botId" as bot_id,
        ar."groupId" as group_id,
        ar."userId" as owner_user_id,
        ar.name,
        ar."mimeType" as mime_type,
        ar.size,
        ar."storageKey" as storage_key
      from public.artifacts ar
      join public.spaces s
        on s.id = ar."spaceId"
       and s."organizationId" = $1
       and s."pausedAt" is null
       and s."deletingAt" is null
      join public.space_members sm
        on sm."spaceId" = s.id
       and sm."organizationId" = s."organizationId"
       and sm."userId" = $2
      join public.member m
        on m."organizationId" = s."organizationId"
       and m."userId" = $2
       and m.id = $3
       and m.role in ('owner', 'admin', 'member')
      join public."user" u
        on u.id = m."userId"
       and u."deactivatedAt" is null
      left join public.bots b
        on b.id = ar."botId"
       and b."spaceId" = ar."spaceId"
      left join public.chat_groups g
        on g.id = ar."groupId"
       and g."spaceId" = ar."spaceId"
      where ar.id = $4
        and ar."spaceId" = $5
        and ar."mimeType" not like '%;profile=step-screenshot'
        and ar."mimeType" <> 'text/html;profile=mcp-app'
        and (
          (ar."groupId" is not null and g.id is not null and g."archivedAt" is null)
          or (
            ar."groupId" is null
            and ar."botId" is not null
            and b.id is not null
            and b."archivedAt" is null
            and (
              ar."userId" = $2
              or not exists (
                select 1
                from torchling_governance.company_workspaces cw
                where cw.org = $1 and cw.shared = s.id
              )
            )
          )
          or (ar."groupId" is null and ar."botId" is null and ar."userId" = $2)
        )
      for share of ar, s, sm, m, u`,
      [org, a.userId, a.memberId, artifactId, spaceId],
    )
  ).rows[0];
}

export async function workArtifactAsset(d: Docs, a: DocActor, artifactId: string) {
  return engineTx(d.pool, a.org, async (tx) => {
    await memberContext(tx, a);
    const rows = (
      await tx.query<{ id: string }>(
        `select id from a_doc_assets
    where org=$1 and deleted_at is null and source_kind='work_artifact' and legacy_ref=$2 limit 2`,
        [a.org, artifactId],
      )
    ).rows;
    requireDoc(rows.length < 2, "LEGACY_ASSET_AMBIGUOUS");
    return rows[0]?.id;
  });
}

export async function syncWorkArtifactProjection(
  d: Docs,
  a: DocActor & { sessionSpaceId?: string },
  artifactId: string,
  id: string,
) {
  requireDoc(a.actorType === "human" && !a.botId && !a.conversationId);
  const spaceId = a.sessionSpaceId;
  await sourceRead(d, a, spaceId ?? "", (tx) =>
    syncProjection(d, a, id, async (_engineTx, asset) => {
      if (
        !spaceId ||
        asset.source_kind !== "work_artifact" ||
        asset.legacy_ref !== artifactId ||
        asset.space_id !== spaceId
      )
        return null;
      const row = await findAuthorizedWorkArtifact(tx, a.org, a, spaceId, artifactId);
      if (!row || row.space_id !== asset.space_id) return null;
      return { layer: "workbench_owner", perm: "read", download: true };
    }),
  );
}

export async function registerLegacyWorkArtifact(
  d: Docs,
  a: DocActor & { sessionSpaceId?: string },
  artifactId: string,
) {
  requireDoc(a.actorType === "human" && !a.botId && !a.conversationId);
  const spaceId = a.sessionSpaceId;
  requireDoc(spaceId && d.sourcePool && d.artifactStore, "LEGACY_ASSET_MISSING");
  return sourceRead(d, a, spaceId, async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      `doc-legacy-work-artifact:${a.org}:${artifactId}`,
    ]);
    const existing = await workArtifactAsset(d, a, artifactId);
    if (existing) return existing;
    const row = await findAuthorizedWorkArtifact(tx, a.org, a, spaceId, artifactId);
    requireDoc(row, "DOC_ACCESS_REVOKED");
    requireDoc(fileMime(row.name), "UNSUPPORTED_MEDIA_TYPE", 415);
    const context = createAdapterContext(
      { userId: a.userId, spaceId: row.space_id },
      row.bot_id ?? row.group_id ?? row.id,
      `doc-resolve:${row.id}`,
    );
    let raw: Uint8Array;
    try {
      raw = await d.artifactStore!.get(row.storage_key, context);
    } catch {
      throw new DocError("LEGACY_ASSET_MISSING", 403);
    }
    const bytes = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
    requireDoc(bytes.length > 0, "FILE_TOO_LARGE", 413);
    const ownerId = row.group_id
      ? `group:${row.group_id}`
      : row.bot_id
        ? `bot:${row.bot_id}`
        : `artifact:${row.id}`;
    const published = await publishLinked(
      d,
      a,
      {
        space_id: row.space_id,
        namespace: "torchling-artifacts",
        ownerKind: "workbench_conversation",
        ownerId: ownerId.slice(0, 160),
        sourceKind: "work_artifact",
        legacyRef: row.id,
        grant: { layer: "workbench_owner", perm: "read", download: true },
      },
      { name: row.name, bytes },
      async () => {
        const latest = await findAuthorizedWorkArtifact(tx, a.org, a, spaceId, artifactId);
        requireDoc(
          latest && latest.space_id === row.space_id && latest.storage_key === row.storage_key,
        );
      },
    );
    return published.docId;
  });
}

type DiskInput = {
  space?: string;
  id?: string;
  name?: string;
  content?: string;
  parent?: string | null;
  view?: string;
  q?: string;
};
type DiskCall = (op: string, input: object) => Promise<unknown>;
export async function diskEntry(
  c: Context,
  d: Docs,
  a: DocActor,
  x: DiskInput,
  op: string,
  call: DiskCall,
  write: boolean,
) {
  const space = x.space;
  requireDoc(space, "INVALID_SPACE", 400);
  const creating = op === "upload";
  const rights = await diskRights(d, a, space, creating || op === "edit", call);
  const lookup = async (refs: string[]) =>
    linkedFiles(d, a, "file_space_entry", refs, space, rights.grant, async (asset) => {
      if (asset.source_file_space_id !== space) return false;
      const latest = await diskRights(d, a, space, false, call);
      return latest.grant.perm === rights.grant.perm;
    });
  if (op === "list") {
    const data = z
      .object({
        rows: z.array(
          z
            .object({ id: z.string(), folder: z.boolean(), media: z.string().nullable() })
            .passthrough(),
        ),
      })
      .passthrough()
      .parse(await call(op, x));
    const mapped = await lookup(
      data.rows.filter((row) => !row.folder && x.view !== "trash").map((row) => row.id),
    );
    const rows = [];
    for (const row of data.rows) {
      const ref = mapped.get(row.id);
      if (ref)
        rows.push({
          ...row,
          docId: ref.docId,
          revisionId: ref.revisionId,
          size: ref.size,
          media: ref.mime,
        });
      else if (row.media !== marker || x.view === "trash") rows.push(row);
    }
    if (!x.parent && (!x.view || x.view === "normal")) {
      const extra = await engineTx(d.pool, a.org, async (tx) => {
        await memberContext(tx, a);
        return (
          await tx.query(
            `select id,id as "docId",current_revision_id as "revisionId",file_name as name,size_bytes::int as size,detected_mime as media,false as folder,updated_at as modified from a_doc_assets where org=$1 and source_file_space_id=$2 and legacy_ref is null and security_state='verified' and deleted_at is null and created_member_id=$3 and (customer_expires_at is null or customer_expires_at>clock_timestamp()) and strpos(lower(file_name),lower($4))>0`,
            [a.org, space, a.memberId, x.q ?? ""],
          )
        ).rows;
      });
      for (const row of extra) {
        await engineTx(d.pool, a.org, async (tx) => authorize(await lockDocument(tx, a, row.id)));
        rows.push(row);
      }
    }
    return c.json({ ...data, rows });
  }
  if (creating) {
    requireDoc(x.content && x.name, "FILE_REQUIRED", 400);
    const bytes = Buffer.from(x.content, "base64");
    const entry = z
      .object({ id: z.uuid() })
      .parse(await call("upload", { ...x, content: "", media: marker }));
    const link = await publishLinked(
      d,
      a,
      { ...rights, legacyRef: entry.id },
      { name: x.name, bytes },
      async () => {
        await diskRights(d, a, space, true, call);
      },
    );
    return c.json({ ...entry, ...link });
  }
  const id = x.id;
  requireDoc(id, "ENTRY_REQUIRED", 400);
  const external = await engineTx(d.pool, a.org, async (tx) => {
    await memberContext(tx, a);
    return (
      await tx.query(
        "select id from a_doc_assets where org=$1 and source_file_space_id=$2 and legacy_ref is null and id::text=$3",
        [a.org, space, id],
      )
    ).rows[0];
  });
  if (external) {
    requireDoc(op === "read" || op === "thumbnail");
    return serveDocument(c, d, a, external.id, write);
  }
  const entry = z
    .object({ name: z.string(), content: z.string(), media: z.string() })
    .parse(await call(op === "edit" ? "read" : op, x));
  const prior = (await lookup([id])).get(id);
  if (op !== "edit") {
    if (prior) return serveDocument(c, d, a, prior.docId, write);
    requireDoc(entry.media !== marker);
    return entry;
  }
  requireDoc(x.content, "FILE_REQUIRED", 400);
  const file = { name: entry.name, bytes: Buffer.from(x.content, "base64") };
  const original = Buffer.from(entry.content, "base64");
  requireDoc(prior || original.length > 0, "DOC_ACCESS_REVOKED");
  const source = {
    ...rights,
    legacyRef: id,
    legacyUsed: Math.max(0, rights.legacyUsed - original.length),
  };
  const check = async () => {
    await diskRights(d, a, space, true, call);
  };
  const base =
    prior ?? (await publishLinked(d, a, source, { name: entry.name, bytes: original }, check));
  const revision = await publishLinked(d, a, source, file, check, base);
  await call("edit", { ...x, content: "" });
  return c.json({ id, ...revision });
}

async function attachUpload(
  d: P2Docs,
  tx: DocTx,
  a: DocActor,
  row: Awaited<ReturnType<UploadStore["get"]>>["row"],
  mime: string,
) {
  const intent = await engineTx(d.pool, a.org, async (engine) => {
    await memberContext(engine, a);
    const data = (
      await engine.query(
        "select detail_json from a_doc_upload_events where org=$1 and upload_session_snapshot_id=$2 and event_type='upload_initiated' and not redacted_expired_event",
        [a.org, row.id],
      )
    ).rows[0]?.detail_json;
    return z.object({ parent: z.uuid().nullish(), replyTo: z.string().nullish() }).parse(data);
  });
  const id = row.owner_object_id;
  if (row.owner_kind === "group_chat") {
    const spaceId = row.space_id;
    requireDoc(spaceId);
    const ctx = await groupActor(tx, { org: a.org, userId: a.userId, spaceId }, d.groupKeys);
    const g = await lockGroup(ctx, id, true);
    const sent = await send(
      ctx,
      g,
      sendInput.parse({
        requestId: row.id,
        body: row.file_name,
        replyTo: intent.replyTo ?? undefined,
      }),
    );
    return { legacyRef: sent.messageId };
  }
  if (row.owner_kind === "direct_dialogue") {
    // Direct messages have no native space. pi_member still needs one
    // active tenant scope when completing an upload without a selected space.
    if (!("sourceSpaceId" in a && a.sourceSpaceId)) {
      const scope = await tx.query(
        `select set_config('app.space_id',s.id,true)
        from public.space_members sm join public.spaces s on s.id=sm."spaceId" and s."organizationId"=sm."organizationId"
        where sm."organizationId"=$1 and sm."userId"=$2 and sm.role in ('owner','admin','member')
        and s."pausedAt" is null and s."deletingAt" is null order by s.id limit 1 for share of sm,s`,
        [a.org, a.userId],
      );
      requireDoc(scope.rowCount);
    }
    const peer = (
      await tx.query('select id from public.member where "organizationId"=$1 and "userId"=$2', [
        a.org,
        id,
      ])
    ).rows[0];
    requireDoc(peer);
    const pair = [a.org, a.memberId, peer.id];
    if (intent.replyTo)
      requireDoc(
        (
          await tx.query(
            "select 1 from torchling_governance.direct_messages where org=$1 and ((sender=$2 and recipient=$3) or (recipient=$2 and sender=$3)) and seq=$4",
            [...pair, intent.replyTo],
          )
        ).rowCount,
      );
    const sent = await tx.query(
      "insert into torchling_governance.direct_messages(org,sender,recipient,body,request_id,reply_to) values($1,$2,$3,$4,$5,$6) returning seq::text as id",
      [...pair, row.file_name, row.id, intent.replyTo],
    );
    requireDoc(sent.rows[0]);
    return { legacyRef: sent.rows[0].id, ownerId: pairKey(a.memberId, peer.id) };
  }
  const disk = await diskRights(d, a, id, true, () => existingDisks(tx, a));
  const input = {
    space: disk.source_file_space_id,
    name: row.file_name,
    media: marker,
    parent: intent.parent,
    content: "",
  };
  const entry = (
    await tx.query("select torchling_governance.files($1,$2,'upload',$3::jsonb) as data", [
      a.org,
      a.sessionId,
      JSON.stringify(input),
    ])
  ).rows[0]?.data;
  requireDoc(mime);
  return { legacyRef: z.object({ id: z.uuid() }).parse(entry).id };
}
