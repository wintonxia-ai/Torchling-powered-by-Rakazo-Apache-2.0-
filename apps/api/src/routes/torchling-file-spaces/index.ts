import type { SecretStore } from "@rakazo/adapter-kit";
import { storageInput } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import type { Fence } from "@rakazo/db/doc-engine";
import {
  audit,
  DocError,
  engineTx,
  fenceSource,
  memberContext,
  requireDoc,
  sealRooms,
} from "@rakazo/db/doc-engine";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { readBoundedBody } from "../../http/http-body.js";
import { identifyUpload, serveFile } from "../governance/rich-file-preview.js";
import type { SessionFor } from "../torchling-customer/http.js";
import { configured, identify } from "../torchling-documents/acl-and-tickets.js";
import { diskCatalog, diskEntry } from "../torchling-documents/resumable-uploads.js";

const operations = new Set([
  "read",
  "thumbnail",
  "list",
  "upload",
  "mkdir",
  "move",
  "rename",
  "trash",
  "restore",
  "purge",
]);
const local = new Set([
  ...operations,
  "catalog",
  "overview",
  "grant",
  "revoke",
  "members",
  "create",
  "edit",
]);
const inputSchema = storageInput.extend({
  space: z.uuid().optional(),
  type: z.enum(["department", "bot", "user"]).optional(),
  subject: z.string().max(200).optional(),
  role: z.enum(["access", "manage", "revoke", "officer", "dismiss"]).optional(),
});
const binary = z.object({ content: z.string(), media: z.string(), name: z.string() });
const route = "/api/v1/torchling/";
function download(c: Context, data: unknown) {
  const file = binary.parse(data);
  c.header("Content-Security-Policy", "default-src 'none'; sandbox");
  c.header("X-Content-Type-Options", "nosniff");
  c.header(
    "Content-Type",
    /^(image\/(jpeg|png|webp|gif)|text\/(plain|markdown|csv)|application\/pdf)$/.test(file.media)
      ? file.media
      : "application/octet-stream",
  );
  c.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  return c.body(new Uint8Array(Buffer.from(file.content, "base64")));
}

const purged = z.object({ id: z.uuid(), entryIds: z.array(z.uuid()), hasDocuments: z.boolean() });

// Only the document engine may write assets. Use the IDs returned by the locked
// tree deletion, never document IDs or descendants supplied by the client.
async function retireDiskDocuments(
  org: string,
  user: string,
  sess: string,
  space: string,
  result: unknown,
) {
  const { id, entryIds, hasDocuments } = purged.parse(result);
  const d = configured(org);
  if (hasDocuments) requireDoc(d, "DOC_ENGINE_UNAVAILABLE", 503);
  if (d && entryIds.length) {
    const actor = await identify(d, user, sess);
    await engineTx(d.pool, org, async (tx) => {
      await memberContext(tx, actor);
      const { rows } = await tx.query<{ id: string }>(
        `UPDATE a_doc_assets SET deleted_at=clock_timestamp(),deleted_by=$4,updated_at=clock_timestamp()
         WHERE org=$1 AND source_file_space_id=$2 AND source_kind='file_space_entry'
           AND legacy_ref=ANY($3::text[]) AND deleted_at IS NULL RETURNING id`,
        [org, space, entryIds, user],
      );
      if (!rows.length) return;
      const ids = rows.map((row) => row.id);
      await tx.query(
        "UPDATE a_doc_access_grants SET revoked_at=clock_timestamp(),revoke_reason='deleted' WHERE org=$1 AND doc_id=ANY($2::uuid[]) AND revoked_at IS NULL",
        [org, ids],
      );
      await tx.query(
        "UPDATE a_doc_acl_epochs SET revocation_epoch=revocation_epoch+1,last_event_kind='deleted',updated_by=$3 WHERE org=$1 AND doc_id=ANY($2::uuid[])",
        [org, ids, user],
      );
      await tx.query(
        "UPDATE a_doc_open_tickets SET revoked_at=clock_timestamp(),revoke_reason='deleted' WHERE org=$1 AND doc_id=ANY($2::uuid[]) AND revoked_at IS NULL",
        [org, ids],
      );
      for (const docId of ids) {
        await sealRooms(tx, org, docId);
        await audit(tx, actor, docId, "soft_deleted");
      }
    });
  }
  return { id, ok: true };
}

export function mountFileSpaces(
  app: Hono,
  org: string,
  origin: string,
  prisma: PrismaClient,
  _secrets: SecretStore,
  sessionFor: SessionFor,
) {
  const respond = async (c: Context) => {
    c.header("Cache-Control", "private, no-store");
    c.header("Referrer-Policy", "no-referrer");
    const req = c.req.raw;
    const write = req.method === "POST";
    if ((write || req.headers.has("origin")) && req.headers.get("origin") !== origin)
      return c.json({ error: "请求来源无效" }, 403);
    const session = await sessionFor(req);
    if (!session) return c.json({ error: "请先登录" }, 401);
    const op = c.req.param("op") ?? "";
    if (
      !write &&
      !["read", "thumbnail", "catalog", "list", "members", "mention-search"].includes(op)
    )
      return c.notFound();
    if (
      op === "purge" &&
      (!session.sessionId || req.headers.has("x-bot-token") || req.headers.has("x-api-key"))
    )
      return c.json({ error: "请使用本人账号登录后操作" }, 403);
    const raw = write ? await readBoundedBody(req, 23_000_000) : "";
    if (raw === null) return c.json({ error: "文件超过 16 MiB" }, 413);
    try {
      return await runAsTenant(session.actor, async () => {
        const sess = session.sessionId;
        const user = session.actor.userId;
        const scoped = async (action: string, values: object, keys: Fence[]) =>
          prisma.$transaction(
            async (tx) => {
              await tx.$executeRaw`select set_config('app.org_id',${org},true),set_config('app.user_id',${user},true),set_config('app.rls_bypass','off',true)`;
              const [row] = await tx.$queryRaw<
                { result: object }[]
              >`SELECT torchling_governance.files(${org},${sess},${action},${JSON.stringify(values)}::jsonb) AS result`;
              requireDoc(row);
              await fenceSource(tx, org, keys, user, "file_access_changed");
              if (action === "purge") {
                const { space } = z.object({ space: z.uuid() }).parse(values);
                return retireDiskDocuments(org, user, sess, space, row.result);
              }
              return row.result;
            },
            action === "purge" ? { timeout: 30000 } : undefined,
          );
        const query = c.req.query();
        if (op === "mention-search" || op === "mention-resolve") {
          if (
            !sess ||
            write !== (op === "mention-resolve") ||
            req.headers.get("x-rakazo-space-id") !== session.actor.spaceId
          )
            return c.json({ error: "会话或空间已变化" }, 403);
          const botId = z.string().trim().min(1).max(200);
          const assignmentId = z.string().trim().min(1).max(200).optional();
          const parsed = write
            ? z
                .strictObject({
                  botId,
                  assignmentId,
                  disk: z.uuid(),
                  documentId: z.uuid(),
                  revision: z.uuid(),
                  nativeSpaceId: z.string().nullable(),
                })
                .safeParse(JSON.parse(raw))
            : z
                .strictObject({
                  botId,
                  assignmentId,
                  q: z.string().max(120).default(""),
                  offset: z.coerce.number().int().min(0).max(10000).default(0),
                })
                .safeParse(query);
          if (!parsed.success) return c.json({ error: "文档参数有误" }, 400);
          const x = parsed.data;
          const ref = "disk" in x ? x : null;
          if (x.assignmentId) {
            const spaceId = session.actor.spaceId;
            const supervisionResult = await prisma.$transaction(async (tx) => {
              await tx.$executeRaw`SELECT set_config('app.org_id',${org},true),set_config('app.user_id',${user},true),set_config('app.space_id',${spaceId},true),set_config('app.rls_bypass','off',true)`;
              const targets = await tx.$queryRaw<
                { assignment: string | null; bot: string | null; space: string }[]
              >`SELECT assignment,bot,space FROM torchling_governance.workbench_targets(${org},${sess}) WHERE assignment=${x.assignmentId} AND bot=${x.botId} AND space=${spaceId}`;
              if (!targets.length) return { status: 403 as const, error: "当前督导授权已失效" };
              const [diskRow] = await tx.$queryRaw<
                { disk: string | null }[]
              >`SELECT torchling_governance.document_disk(${org},${sess},${spaceId},${x.botId},NULL) AS disk`;
              const disk = diskRow?.disk ?? null;
              if (!disk) {
                if (ref)
                  return { status: 403 as const, error: "当前空间未向该助手授予微盘只读权限" };
                return {
                  status: 200 as const,
                  body: { uid: user, rows: [], hasAccess: false },
                };
              }
              if (
                ref &&
                (ref.disk !== disk || (ref.nativeSpaceId && ref.nativeSpaceId !== spaceId))
              )
                return { status: 403 as const, error: "跨空间文档引用被拒绝" };
              const [catRow] = await tx.$queryRaw<
                { result: unknown }[]
              >`SELECT torchling_governance.files(${org},${sess},'catalog_existing','{}'::jsonb) AS result`;
              const diskMeta = z
                .object({
                  spaces: z.array(
                    z.object({
                      id: z.string(),
                      kind: z.string(),
                      name: z.string(),
                      native: z.string().nullable(),
                    }),
                  ),
                })
                .parse(catRow?.result)
                .spaces.find((s) => s.id === disk);
              if (!diskMeta) {
                if (ref)
                  return { status: 403 as const, error: "当前空间未向该助手授予微盘只读权限" };
                return {
                  status: 200 as const,
                  body: { uid: user, rows: [], hasAccess: false },
                };
              }
              const ownerKind = `${diskMeta.kind === "ai-org" ? "ai_org" : diskMeta.kind}_disk`;
              const needle = "q" in x ? x.q : "";
              const skipRows = "offset" in x ? x.offset : 0;
              const [listRow] = await tx.$queryRaw<
                { result: unknown }[]
              >`SELECT torchling_governance.files(${org},${sess},'list',${JSON.stringify({ space: disk, q: needle })}::jsonb) AS result`;
              const liveList = z
                .object({
                  folders: z
                    .array(z.object({ id: z.string(), name: z.string() }).passthrough())
                    .default([]),
                  rows: z
                    .array(
                      z
                        .object({
                          id: z.string(),
                          parent: z.string().nullable().optional(),
                          folder: z.boolean().optional(),
                        })
                        .passthrough(),
                    )
                    .default([]),
                })
                .parse(listRow?.result ?? {});
              const folderNames = new Map(liveList.folders.map((f) => [f.id, f.name]));
              const liveEntries = new Map(
                liveList.rows.filter((r) => !r.folder).map((r) => [r.id, r.parent ?? null]),
              );
              const assets = await tx.$queryRaw<
                { docId: string; revisionId: string; name: string; legacyRef: string | null }[]
              >`SELECT a.id AS "docId",a.current_revision_id AS "revisionId",a.file_name AS name,a.legacy_ref AS "legacyRef"
                FROM torchling_governance.a_doc_assets a
                WHERE a.org=${org} AND a.source_file_space_id=${disk} AND a.owner_kind=${ownerKind}
                  AND a.deleted_at IS NULL AND a.security_state='verified' AND a.current_revision_id IS NOT NULL
                  AND (${ref?.documentId ?? null}::uuid IS NULL OR (a.id=${ref?.documentId ?? null}::uuid AND a.current_revision_id=${ref?.revision ?? null}::uuid))
                  AND strpos(lower(a.file_name),lower(${needle}))>0
                ORDER BY a.file_name,a.id LIMIT 40 OFFSET ${skipRows}`;
              const rows = assets
                .filter((a) => !a.legacyRef || liveEntries.has(a.legacyRef))
                .map((a) => {
                  const parent = a.legacyRef ? (liveEntries.get(a.legacyRef) ?? null) : null;
                  return {
                    disk,
                    kind: diskMeta.kind,
                    driveName: diskMeta.name,
                    native: diskMeta.native,
                    docId: a.docId,
                    revisionId: a.revisionId,
                    name: a.name,
                    parent,
                    folder: parent ? (folderNames.get(parent) ?? null) : null,
                  };
                });
              return {
                status: 200 as const,
                body: { uid: user, rows, hasAccess: true },
              };
            });
            if (supervisionResult.status === 403)
              return c.json({ error: supervisionResult.error }, 403);
            if (
              ref &&
              (supervisionResult.body.rows.length !== 1 ||
                supervisionResult.body.rows[0]?.native !== ref.nativeSpaceId)
            )
              return c.json({ error: "文档权限或版本已变化，请重新选择" }, 409);
            return c.json(supervisionResult.body);
          }
          const result = await prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT set_config('app.org_id',${org},true)`;
            const disks = await tx.$queryRaw<
              {
                disk: string;
                kind: string;
                native: string | null;
                readable: boolean;
                authority: boolean;
              }[]
            >`SELECT disk,kind,native,readable,authority FROM torchling_governance.composer_disks(${org},${sess},${x.botId})`;
            const rows = await tx.$queryRaw<
              { native: string | null }[]
            >`SELECT * FROM torchling_governance.composer_mentions(${org},${sess},${x.botId},${"q" in x ? x.q : ""},${ref?.disk ?? null}::uuid,${ref?.documentId ?? null}::uuid,${ref?.revision ?? null}::uuid,${"offset" in x ? x.offset : 0}::integer)`;
            const grant =
              disks.find((d) => !d.readable && d.authority && d.kind === "private") ??
              disks.find((d) => !d.readable && d.authority);
            return {
              uid: user,
              rows,
              hasAccess: disks.some((d) => d.readable),
              grant: grant ? { id: grant.disk, kind: grant.kind } : undefined,
            };
          });
          if (ref && (result.rows.length !== 1 || result.rows[0]?.native !== ref.nativeSpaceId))
            return c.json({ error: "文档权限或版本已变化，请重新选择" }, 409);
          return c.json(result);
        }
        if (op === "read" && !write && query.preview === "1") delete query.preview;
        const body = write ? JSON.parse(raw) : query;
        if (
          op === "purge" &&
          !z
            .strictObject({ space: z.uuid(), id: z.uuid(), parent: z.uuid().nullish() })
            .safeParse(body).success
        )
          return c.json({ error: "请核对回收站条目" }, 400);
        const parsed = inputSchema.safeParse(body);
        if (!parsed.success) return c.json({ error: "请检查名称和参数" }, 400);
        const x = parsed.data;
        // PostgreSQL UUIDs are case-insensitive, document source IDs and fences are text.
        if (op === "purge" && x.space) x.space = x.space.toLowerCase();
        if (!local.has(op)) return c.notFound();
        // Bypass mutable document projections for an append-only disk. A direct read
        // rechecks membership and reflects every committed CSV append.
        if (x.space && (operations.has(op) || op === "edit")) {
          const [catalog] = await prisma.$queryRaw<
            { result: unknown }[]
          >`SELECT torchling_governance.files(${org},${sess},'catalog_existing','{}'::jsonb) AS result`;
          const disk = z
            .object({ spaces: z.array(z.object({ id: z.string(), kind: z.string() })) })
            .parse(catalog?.result)
            .spaces.find((d) => d.id === x.space);
          if (disk?.kind === "public-bot") {
            if (!["list", "read", "thumbnail"].includes(op))
              return c.json({ error: "公共岗位挂载仅可读取" }, 403);
            const [record] = await prisma.$queryRaw<
              { result: object }[]
            >`SELECT torchling_governance.files(${org},${sess},${op},${JSON.stringify(x)}::jsonb) AS result`;
            if (!record) return c.notFound();
            return op === "list" ? c.json(record.result) : download(c, record.result);
          }
        }
        if (["grant", "revoke", "trash", "restore", "purge", "move"].includes(op)) {
          requireDoc(x.space, "SPACE_REQUIRED", 400);
          const keys: Fence[] = [["file_space", x.space]];
          if (x.type === "user" && x.subject) keys.push(["user_all", x.subject]);
          if (x.id) keys.push(["file_space", x.id]);
          const catalog = z
            .object({
              spaces: z.array(
                z.object({ id: z.string(), kind: z.string(), native: z.string().nullable() }),
              ),
            })
            .parse(
              (
                await prisma.$queryRaw<
                  { result: unknown }[]
                >`SELECT torchling_governance.files(${org},${sess},'catalog','{}'::jsonb) AS result`
              )[0]?.result,
            );
          const disk = catalog.spaces.find((s) => s.id === x.space);
          if (disk?.kind === "project" && disk.native) keys.push(["project", disk.native]);
          return c.json(
            await scoped(
              op === "revoke" ? "grant" : op,
              op === "revoke" ? { ...x, role: "revoke" } : x,
              keys,
            ),
          );
        }
        const d = configured(org);
        if (["upload", "edit"].includes(op)) requireDoc(d, "DOC_ENGINE_UNAVAILABLE", 503);
        if (d && ["list", "read", "thumbnail", "upload", "edit"].includes(op)) {
          const a = await identify(d, user, sess);
          const result = await prisma.$transaction(
            async (tx) => {
              await tx.$executeRaw`select set_config('app.org_id',${org},true),set_config('app.user_id',${user},true),set_config('app.rls_bypass','off',true)`;
              const call = async (action: string, v: object) =>
                (
                  await tx.$queryRaw<
                    { result: unknown }[]
                  >`SELECT torchling_governance.files(${org},${sess},${action},${JSON.stringify(v)}::jsonb) AS result`
                )[0]?.result;
              return diskEntry(c, d, a, x, op, call, write);
            },
            { timeout: 30000 },
          );
          if (result instanceof Response) return result;
          if (write || op === "thumbnail") return download(c, result);
          const bytes = Buffer.from(result.content, "base64");
          return serveFile(
            c,
            {
              name: result.name,
              size: bytes.length,
              mime: identifyUpload(result.name, bytes) ?? "application/octet-stream",
            },
            async (offset, length) => bytes.subarray(offset, offset + length),
          );
        }
        // catalog lazily materializes legacy disks. Capture what was
        // configured before this request so missing and ungranted differ.
        const projects =
          op === "catalog"
            ? await prisma.$queryRaw<
                { native: string }[]
              >`SELECT torchling_governance.configured_project_disks(${org},${sess}) AS native`
            : [];
        const [row] = await prisma.$queryRaw<
          { result: object }[]
        >`SELECT torchling_governance.files(${org},${sess},${op},${JSON.stringify(x)}::jsonb) AS result`;
        if (!row) return c.notFound();
        if (op === "catalog") {
          const result = d
            ? await diskCatalog(d, await identify(d, user, sess), row.result, x.space)
            : row.result;
          return c.json({ ...result, configuredProjects: projects.map((item) => item.native) });
        }
        if (op === "read" && !write) {
          const entry = binary.parse(row.result);
          const bytes = Buffer.from(entry.content, "base64");
          return serveFile(
            c,
            {
              name: entry.name,
              size: bytes.length,
              mime: identifyUpload(entry.name, bytes) ?? "application/octet-stream",
            },
            async (offset, length) => bytes.subarray(offset, offset + length),
          );
        }
        return op === "read" || op === "thumbnail" ? download(c, row.result) : c.json(row.result);
      });
    } catch (error) {
      if (error instanceof DocError) return c.json({ error: error.code }, error.status);
      if (error instanceof SyntaxError) return c.json({ error: "请求格式无效" }, 400);
      const detail = z
        .object({
          meta: z.object({
            code: z.string().optional(),
            driverAdapterError: z
              .object({ cause: z.object({ originalCode: z.string().optional() }) })
              .optional(),
          }),
        })
        .safeParse(error).data?.meta;
      const code = detail?.code ?? detail?.driverAdapterError?.cause.originalCode;
      if (code === "23505") return c.json({ error: "此位置已有同名文件或空间" }, 409);
      if (["23514", "23502", "22P02", "22023"].includes(code ?? ""))
        return c.json({ error: "请检查名称、目标目录和文件大小" }, 400);
      return c.json({ error: "无法访问，请核对权限" }, 403);
    }
  };
  app.get(`${route}storage/oauth/callback`, (c) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    return c.redirect("/w/space/board", 303);
  });
  app.on(["GET", "POST"], `${route}file-spaces/:op`, respond);
  app.on(["GET", "POST"], `${route}storage/:op`, (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ error: "此接口已停用" }, 410);
  });
}
