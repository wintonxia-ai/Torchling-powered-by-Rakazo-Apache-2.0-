import { createHash } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { AttachmentValidationError, decodeAttachmentBase64 } from "@rakazo/core";
import type { Pool } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
import { DocError, requireDoc } from "@rakazo/db/doc-engine";
import type { Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit, rpcRequestMaxBytes } from "../../http/request-body-limit.js";
import type { RouterDeps } from "../../router.js";
import { mountDeskFiles } from "../governance/chat-files.js";
import { identifyUpload, maxUpload, serveFile } from "../governance/rich-file-preview.js";
import { configured } from "../torchling-documents/acl-and-tickets.js";
import {
  dialogueLinks,
  dialoguePublish,
  pairKey,
  serveDocument,
  sourceActor,
} from "../torchling-documents/resumable-uploads.js";
import { MAX_BYTES, safeName } from "./files.js";

export const dialogueScope = (user: string) => `torchling-dialogue:${user}`;
const seq = z.string().regex(/^[1-9][0-9]{0,17}$/);
const preference = z.strictObject({
  kind: z.enum(["human", "bot"]),
  target: z
    .string()
    .min(1)
    .max(200)
    .refine((v) => !v.includes("\0")),
  field: z.enum(["pinned", "muted"]),
  value: z.boolean(),
});
const message = z.strictObject({
  requestId: z.uuid().refine((id) => !/^1080[0-9a-f]{4}-[0-9a-f]{4}-8/i.test(id)),
  replyTo: seq.optional(),
  body: z
    .string()
    .trim()
    .min(1)
    .max(8000)
    .refine((s) => !s.includes("\0")),
});
const route = "/api/v1/torchling/dialogues/:peer";
export function mountDialogues(
  app: Hono,
  pool: Pool,
  origin: string,
  sessionFor: (r: Request) => Promise<{ actor: Actor } | null>,
  events: RouterDeps["events"],
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  mountDeskFiles(app, pool, origin, org, sessionFor);
  app.get("/api/v1/torchling/dialogues", async (c) => {
    c.header("Cache-Control", "no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "需要登录" }, 401);
    const term = c.req.query("q")?.trim();
    if (term && (term.includes("\0") || term.length > 120))
      return c.json({ error: "请缩短关键词" }, 400);
    const result = await pool.query(
      `SELECT DISTINCT ON (peer."userId") peer."userId" AS id, substring(d.body from greatest(1,strpos(lower(d.body),lower($3))-18) for 180) AS summary,d.seq::text AS "messageId",
        d.created_at AS "createdAt"
       FROM public.member me
       JOIN public."user" u ON u.id=me."userId" AND u."deactivatedAt" IS NULL
       JOIN torchling_governance.direct_messages d ON d.org=me."organizationId"
         AND (me.id=d.sender OR me.id=d.recipient)
       JOIN public.member peer ON peer.id=CASE WHEN d.sender=me.id THEN d.recipient ELSE d.sender END
         AND peer."organizationId"=me."organizationId"
       JOIN public."user" v ON v.id=peer."userId" AND v."deactivatedAt" IS NULL
       WHERE me."organizationId"=$1 AND me."userId"=$2
         AND me.role IN ('owner','admin','member') AND peer.role IN ('owner','admin','member')
         AND strpos(lower(d.body),lower($3))>0
       ORDER BY peer."userId", d.seq DESC`,
      [org, session.actor.userId, term ?? ""],
    );
    const prefs = term
      ? []
      : (
          await pool.query(
            `SELECT p.kind,p.target,p.pinned,p.muted FROM torchling_governance.dialogue_preferences p JOIN public.member m ON m.id=p.member_id JOIN public."user" u ON m."userId"=u.id WHERE m."organizationId"=$1 AND m."userId"=$2 AND m.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL`,
            [org, session.actor.userId],
          )
        ).rows;
    return c.json({ uid: session.actor.userId, items: result.rows, prefs });
  });
  app.post("/api/v1/torchling/dialogues/settings/save", requestBodyLimit(4096), async (c) => {
    c.header("Cache-Control", "no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请登录" }, 401);
    if (
      c.req.header("origin") !== new URL(origin).origin ||
      c.req.header("content-type")?.split(";")[0] !== "application/json"
    )
      return c.json({ error: "来源无效" }, 403);
    const data = preference.safeParse(
      await c.req.json().catch((error: unknown) => {
        if (error instanceof SyntaxError) return null;
        throw error;
      }),
    );
    if (!data.success) return c.json({ error: "设置无效" }, 400);
    const { kind, target, field, value } = data.data;
    const changed = await pool.query(
      `INSERT INTO torchling_governance.dialogue_preferences(member_id,kind,target,${field})
      SELECT m.id,$3,$4,$5 FROM public.member m JOIN public."user" u ON m."userId"=u.id
      WHERE m."organizationId"=$1 AND m."userId"=$2 AND m.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL
      ON CONFLICT(member_id,kind,target) DO UPDATE SET ${field}=excluded.${field}`,
      [org, session.actor.userId, kind, target, value],
    );
    if (!changed.rowCount) return c.json({ error: "无法保存设置" }, 403);
    return c.json({ ok: true });
  });
  app.use(route, (c, next) =>
    requestBodyLimit(
      c.req.query("upload") === "1"
        ? c.req.header("content-type") === "application/octet-stream"
          ? maxUpload
          : rpcRequestMaxBytes(MAX_BYTES)
        : 65536,
    )(c, next),
  );
  app.on(["GET", "POST"], route, async (c) => {
    c.header("Cache-Control", "no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "需要登录" }, 401);
    const uid = session.actor.userId,
      peer = c.req.param("peer");
    if (!peer || peer === uid || peer.length > 200 || peer.includes("\0"))
      return c.json({ error: "无法打开会话" }, 404);
    const post = c.req.method === "POST";
    const upload = post && c.req.query("upload") === "1";
    const binary = upload && c.req.header("content-type") === "application/octet-stream";
    const before = c.req.query("before");
    const file = c.req.query("file");
    const around = c.req.query("around");
    const term = c.req.query("q")?.trim();
    if (
      (term !== undefined &&
        (!term ||
          term.includes("\0") ||
          term.length > 120 ||
          post ||
          file ||
          c.req.queries("q")?.length !== 1)) ||
      (around !== undefined &&
        (post ||
          file ||
          term ||
          before ||
          !seq.safeParse(around).success ||
          c.req.queries("around")?.length !== 1)) ||
      (before !== undefined &&
        (!seq.safeParse(before).success || c.req.queries("before")?.length !== 1)) ||
      (file !== undefined && !seq.safeParse(file).success) ||
      (post && (before || file))
    )
      return c.json({ error: "请求无效" }, 400);
    if (
      post &&
      (c.req.header("origin") !== new URL(origin).origin ||
        (!binary && c.req.header("content-type")?.split(";")[0] !== "application/json"))
    )
      return c.json({ error: "来源无效" }, 403);
    const raw =
      post && !binary
        ? await c.req.json().catch((error: unknown) => {
            if (error instanceof SyntaxError) return null;
            throw error;
          })
        : null;
    const name = upload ? safeName(c.req.header("x-file-name")) : null;
    if (upload && !name) return c.json({ error: "文件名无效" }, 400);
    let bytes: Buffer | null = binary ? Buffer.from(await c.req.arrayBuffer()) : null;
    if (upload && !binary) {
      if (typeof raw !== "string") return c.json({ error: "文件无效" }, 400);
      try {
        bytes = Buffer.from(decodeAttachmentBase64(raw, MAX_BYTES));
      } catch (error) {
        if (error instanceof AttachmentValidationError)
          return c.json({ error: "文件为空、无效或超过 10 MB" }, 400);
        throw error;
      }
    }
    const mime = bytes && name && identifyUpload(name, bytes);
    if (upload && !mime) return c.json({ error: "文件类型或大小不支持" }, 400);
    const input = post
      ? message.safeParse(
          upload
            ? {
                body: name,
                requestId: c.req.header("x-request-id"),
                replyTo: c.req.header("x-reply-to"),
              }
            : raw,
        )
      : null;
    if (input && !input.success) return c.json({ error: "请检查消息内容" }, 400);
    const tx = await pool.connect();
    try {
      await tx.query("BEGIN");
      const { rows } = await tx.query<{ id: string; uid: string }>(
        `SELECT m.id, m."userId" AS uid FROM public.member m JOIN public."user" u ON u.id=m."userId"
WHERE m."organizationId"=$1 AND m."userId" IN ($2,$3) AND m.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL
ORDER BY m.id FOR SHARE OF m,u`,
        [org, uid, peer],
      );
      const from = rows.find((r) => r.uid === uid)?.id,
        to = rows.find((r) => r.uid === peer)?.id;
      if (!from || !to) {
        await tx.query("ROLLBACK");
        return c.json({ error: "会话不可用" }, !post || upload ? 403 : 404);
      }
      const pair = "org=$1 AND ((sender=$2 AND recipient=$3) OR (sender=$3 AND recipient=$2))";
      const d = configured(org),
        key = pairKey(from, to);
      const a = d && (post || file) ? await sourceActor(org, c.req.raw, uid) : undefined;
      const files = async (ids: string[]) => (d && a ? dialogueLinks(d, a, key, ids) : undefined);
      if (file) {
        if (
          d &&
          a &&
          (
            await tx.query(
              `SELECT 1 FROM torchling_governance.direct_messages WHERE ${pair} AND seq=$4`,
              [org, from, to, file],
            )
          ).rowCount
        ) {
          const link = (await files([file]))?.get(file);
          if (link) {
            await tx.query("COMMIT");
            return serveDocument(c, d, a, link.docId);
          }
        }
        const result = await tx.query<{ name: string; size: number; mime: string }>(
          `SELECT f.name,f.mime,octet_length(f.bytes) AS size FROM torchling_governance.dialogue_files f JOIN torchling_governance.direct_messages d USING(seq) WHERE ${pair} AND seq=$4`,
          [org, from, to, file],
        );
        const data = result.rows[0];
        const response = data
          ? await serveFile(
              c,
              data,
              async (offset, length) =>
                (
                  await tx.query<{ chunk: Buffer }>(
                    "SELECT substring(bytes FROM $2 FOR $3) AS chunk FROM torchling_governance.dialogue_files WHERE seq=$1",
                    [file, offset + 1, length],
                  )
                ).rows[0]?.chunk,
            )
          : c.json({ error: "文件不可用" }, 403);
        await tx.query("COMMIT");
        return response;
      }
      if (input) {
        const { body, requestId, replyTo } = input.data;
        if (
          replyTo &&
          !(
            await tx.query(
              `SELECT 1 FROM torchling_governance.direct_messages WHERE ${pair} AND seq=$4`,
              [org, from, to, replyTo],
            )
          ).rowCount
        ) {
          await tx.query("ROLLBACK");
          return c.json({ error: "引用已不可读" }, 404);
        }
        const sent = await tx.query(
          `INSERT INTO torchling_governance.direct_messages(org,sender,recipient,body,request_id,reply_to)
VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(org,sender,request_id) DO NOTHING RETURNING seq`,
          [org, from, to, body, requestId, replyTo ?? null],
        );
        const published =
          sent.rowCount && bytes && name && a && d
            ? await dialoguePublish(d, a, key, String(sent.rows[0].seq), name, bytes)
            : undefined;
        if (sent.rowCount && bytes) requireDoc(published, "DOC_ENGINE_UNAVAILABLE", 503);
        if (!sent.rowCount) {
          const repeat = await tx.query(
            "SELECT seq::text AS id,bytes IS NOT NULL AS legacy FROM torchling_governance.direct_messages LEFT JOIN torchling_governance.dialogue_files USING(seq) WHERE org=$1 AND sender=$2 AND recipient=$3 AND body=$4 AND request_id=$5 AND reply_to IS NOT DISTINCT FROM $6::bigint",
            [org, from, to, body, requestId, replyTo ?? null],
          );
          const prior = repeat.rows[0],
            linked = prior && (await files([prior.id]))?.get(prior.id);
          if (
            !prior ||
            prior.legacy ||
            (bytes ? linked?.sha256 !== createHash("sha256").update(bytes).digest("hex") : linked)
          ) {
            await tx.query("ROLLBACK");
            return c.json({ error: "消息已变更，请重新发送" }, 409);
          }
        }
        await tx.query("COMMIT");
        if (sent.rowCount) {
          for (const user of [uid, peer])
            events.publishSpaceChange?.(dialogueScope(user), "directMessage");
        }
        return c.json({ ok: true, ...published });
      }
      // Both halves and quoted parents must belong to the same locked membership pair.
      const window = around
        ? "(SELECT * FROM visible WHERE seq<=$4 ORDER BY seq DESC LIMIT 51) UNION ALL (SELECT * FROM visible WHERE seq>$4 ORDER BY seq LIMIT 50)"
        : "SELECT * FROM visible WHERE ($4::bigint IS NULL OR seq<$4) AND ($5::text IS NULL OR strpos(lower(body),lower($5))>0) ORDER BY seq DESC LIMIT 101";
      const result = await tx.query(
        `WITH visible AS NOT MATERIALIZED (SELECT * FROM torchling_governance.direct_messages WHERE ${pair})
SELECT m.seq::text AS id,m.sender=$2 AS mine,m.body,
m.request_id::text ~ '^1080[0-9a-f]{4}-[0-9a-f]{4}-8' AS system,m.created_at AS "createdAt",m.reply_to::text AS "replyTo",left(q.body,120) AS quote,
f.mime,octet_length(f.bytes) AS size
FROM (${window}) m
LEFT JOIN visible q ON q.seq=m.reply_to LEFT JOIN torchling_governance.dialogue_files f ON f.seq=m.seq ORDER BY m.seq DESC`,
        around ? [org, from, to, around] : [org, from, to, before ?? null, term ?? null],
      );
      await tx.query("COMMIT");
      const index = around ? result.rows.findIndex((row) => row.id === around) : 0;
      if (index < 0) return c.json({ error: "消息不可用" }, 403);
      const limit = around ? index + 50 : 100;
      const messages = result.rows.slice(0, limit).reverse();
      // A document session can be revoked independently of the locked company membership.
      // Only enrich the authorized page. File requests and writes still require full document ACLs.
      if (d && messages.length) {
        try {
          const actor = await sourceActor(org, c.req.raw, uid);
          const links = await dialogueLinks(
            d,
            actor,
            key,
            messages.map((row) => row.id),
          );
          for (const row of messages) {
            const link = links.get(row.id);
            if (link)
              Object.assign(row, {
                docId: link.docId,
                revisionId: link.revisionId,
                mime: link.mime,
                size: link.size,
              });
          }
        } catch (error) {
          if (
            !(
              error instanceof DocError &&
              error.status === 403 &&
              error.code === "DOC_ACCESS_REVOKED"
            )
          )
            throw error;
        }
      }
      return c.json({
        uid,
        messages,
        nextBefore: result.rows.length > limit ? messages[0].id : null,
      });
    } catch (e) {
      await tx.query("ROLLBACK");
      if (e instanceof DocError) return c.json({ error: e.code }, e.status);
      throw e;
    } finally {
      tx.release();
    }
  });
}
