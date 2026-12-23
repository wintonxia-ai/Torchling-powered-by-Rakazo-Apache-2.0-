import { createHash, randomBytes } from "node:crypto";
import type { SecretStore } from "@rakazo/adapter-kit";
import type { StorageProvider } from "@rakazo/adapters";
import { externalStorage, storageInput, storageVault } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import type { Fence } from "@rakazo/db/doc-engine";
import { DocError, fenceSource, requireDoc } from "@rakazo/db/doc-engine";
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
  bot: z.string().min(1).max(200).optional(),
  root: z
    .string()
    .regex(/^[\w-]{0,200}$/)
    .optional(),
  version: z.uuid().optional(),
});
const statusSchema = z.object({
  configuredByMe: z.boolean(),
  bound: z.boolean(),
  version: z.uuid().nullable(),
  bots: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      role: z.string().nullable(),
      root: z.string().nullable(),
    }),
  ),
});
const bindingSchema = z.object({ sealed: z.string(), version: z.uuid() });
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

export function mountFileSpaces(
  app: Hono,
  org: string,
  origin: string,
  prisma: PrismaClient,
  secrets: SecretStore,
  sessionFor: SessionFor,
  provider: StorageProvider = externalStorage(),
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
    const storage = c.req.path.startsWith(`${route}storage/`);
    const op =
      c.req.path === `${route}storage/oauth/callback` ? "callback" : (c.req.param("op") ?? "");
    if (
      !write &&
      !["callback", "status", "read", "thumbnail", "catalog", "list", "members"].includes(op)
    )
      return c.notFound();
    const raw = write ? await readBoundedBody(req, 23_000_000) : "";
    if (raw === null) return c.json({ error: "文件超过 16 MiB" }, 413);
    try {
      return await runAsTenant(session.actor, async () => {
        const sess = session.sessionId;
        const store = async (action: string, values: object = {}) => {
          const [row] = await prisma.$queryRaw<
            { result: unknown }[]
          >`SELECT torchling_governance.storage(${org},${sess},${action},${JSON.stringify(values)}::jsonb) AS result`;
          return row?.result;
        };
        const user = session.actor.userId;
        const scoped = async (action: string, values: object, keys: Fence[]) =>
          prisma.$transaction(async (tx) => {
            await tx.$executeRaw`select set_config('app.org_id',${org},true),set_config('app.user_id',${user},true),set_config('app.rls_bypass','off',true)`;
            const [row] = storage
              ? await tx.$queryRaw<
                  { result: object }[]
                >`SELECT torchling_governance.storage(${org},${sess},${action},${JSON.stringify(values)}::jsonb) AS result`
              : await tx.$queryRaw<
                  { result: object }[]
                >`SELECT torchling_governance.files(${org},${sess},${action},${JSON.stringify(values)}::jsonb) AS result`;
            requireDoc(row);
            await fenceSource(tx, org, keys, user, "file_access_changed");
            return row.result;
          });
        const vault = storageVault(secrets, { org, ...session.actor });
        if (storage && op === "callback" && !write && provider.configured) {
          const state = z.string().length(43).parse(c.req.query("state"));
          const code = z.string().min(1).max(4096).parse(c.req.query("code"));
          const pending = z
            .object({ verifier: z.string() })
            .parse(await store("consume", { state }));
          const grant = await provider.exchange(code, await vault.open(pending.verifier));
          const sealed = await vault.seal(JSON.stringify(grant));
          await store("bind", { state, sealed, subject: grant.subject });
          return c.redirect(`${origin}/w/space/drive`, 303);
        }
        const query = c.req.query();
        if (!storage && op === "read" && !write && query.preview === "1") delete query.preview;
        const parsed = inputSchema.safeParse(write ? JSON.parse(raw) : query);
        if (!parsed.success) return c.json({ error: "请检查名称和参数" }, 400);
        const x = parsed.data;
        if (!storage) {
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
          if (["grant", "revoke", "trash", "restore", "move"].includes(op)) {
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
        }
        if (op === "status") {
          const { configuredByMe, ...status } = statusSchema.parse(await store("status"));
          return c.json({
            ...status,
            label: provider.label,
            callback:
              configuredByMe && new URL(origin).protocol === "https:"
                ? new URL("/api/v1/torchling/storage/oauth/callback", origin).href
                : null,
            configured: provider.configured,
            setup: provider.configured
              ? null
              : configuredByMe
                ? provider.setup
                : "企业暂未启用此云盘，请联系管理员。",
          });
        }
        if (op === "unbind" && write) {
          const version = statusSchema.parse(await store("status")).version;
          await scoped("unbind", {}, [
            ["file_space", version ?? user],
            ["user_all", user],
          ]);
          return c.json({ ok: true });
        }
        if (!provider.configured) return c.json({ error: "云盘未配置" }, 403);
        if (op === "authorize" && write) {
          const state = randomBytes(32).toString("base64url");
          const verifier = randomBytes(48).toString("base64url");
          await store("begin", { state, verifier: await vault.seal(verifier) });
          const challenge = createHash("sha256").update(verifier).digest("base64url");
          return c.json({ url: provider.authorization(state, challenge) });
        }
        if (op === "delegate" && write) {
          if (!x.bot || !x.role || !["access", "manage", "revoke"].includes(x.role))
            return c.json({ error: "请选择 Bot 和授权范围" }, 400);
          await scoped("delegate", x, [
            ["file_space", x.version ?? user],
            ["user_all", user],
          ]);
          return c.json({ ok: true });
        }
        if (!operations.has(op)) return c.notFound();
        const grant = bindingSchema.parse(await store("binding"));
        if (x.version !== grant.version) return c.json({ error: "云盘绑定已变化" }, 403);
        const check = async () => {
          if (bindingSchema.parse(await store("binding")).version !== grant.version)
            throw Error("Binding changed");
        };
        const { id, parent, name, content, media, q, view } = x;
        const data = await provider.perform(
          await vault.credentials(grant.sealed),
          op,
          { id, parent, name, content, media, q, view },
          check,
        );
        await check();
        return op === "read" || op === "thumbnail" ? download(c, data) : c.json(data);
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
      return c.json({ error: "无法访问，请核对权限和绑定状态" }, 403);
    }
  };
  app.get(`${route}storage/oauth/callback`, respond);
  for (const area of ["file-spaces", "storage"])
    app.on(["GET", "POST"], `${route + area}/:op`, respond);
}
