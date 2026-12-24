import { publishThenCommit } from "@rakazo/adapters/doc-engine";
import type { Actor } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import {
  authorize,
  engineTx,
  lockDocument,
  readRevision,
  registerAsset,
} from "@rakazo/db/doc-engine";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { configured, getDocs, identify } from "../torchling-documents/acl-and-tickets.js";
import { chatAssets, readBytes } from "../torchling-documents/revisions-and-stream.js";
import { referenced } from "../torchling-documents/revocation-sync.js";
import type { Meta } from "./rich-file-preview.js";
import { maxUpload, readUpload, serveFile } from "./rich-file-preview.js";

type Query = Pick<Pool, "query">;
export async function chatFiles(
  c: Context,
  tx: Query,
  org: string,
  space: string,
  uid: string,
  bot: string,
  channel: "bot" | "desk" | `assignment:${string}`,
  sessionId: string,
  conversationId?: string,
  validate?: () => Promise<void>,
) {
  const scope = "org=$1 AND space_id=$2 AND owner_id=$3 AND bot=$4 AND channel=$5";
  const params = [org, space, uid, bot, channel];

  if (channel === "bot" && !conversationId) return c.json({ error: "会话不可用" }, 403);
  const d = configured(org);
  const actor = d ? await identify(d, uid, sessionId, bot, conversationId) : null;
  const owner = channel === "bot" ? conversationId : channel;
  if (c.req.method === "POST") {
    const id = z.uuid().safeParse(c.req.header("x-request-id"));
    const file = await readUpload(c);
    if (!id.success || !file) return c.json({ error: "文件类型或大小不支持" }, 400);

    if (channel === "bot" && c.req.query("ledgerReceipt") === "1") {
      if (
        !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(file.mime) ||
        file.bytes.length > 5242880 ||
        file.name.length > 120
      )
        return c.json({ error: "凭证格式或大小不符合要求" }, 400);
      await tx.query(
        "SELECT set_config('app.space_id',$1,true),set_config('app.user_id',$2,true),set_config('app.rls_bypass','off',true),set_config('app.org_id',$3,true)",
        [space, uid, org],
      );
      const permitted = await tx.query(
        "SELECT torchling_governance.ledger_receipt_allowed($1,$2,$3,$4) AS ok",
        [org, bot, sessionId, file.bytes.length],
      );
      if (permitted.rows[0]?.ok !== true) return c.json({ error: "本岗位未授权此凭证" }, 403);
      const inserted = await tx.query(
        "INSERT INTO torchling_governance.own_chat_uploads(id,org,space_id,owner_id,bot,channel,name,mime,bytes) SELECT $1,$2,$3,$4,$5,'bot',$6,$7,$8 WHERE EXISTS(SELECT FROM torchling_governance.public_chat_state WHERE org=$2 AND bot=$5 AND space=$3 AND reason IS NULL) ON CONFLICT DO NOTHING",
        [id.data, org, space, uid, bot, file.name, file.mime, file.bytes],
      );
      if (!inserted.rowCount) return c.json({ error: "凭证编号重复或岗位不可用" }, 409);
      return c.json({ id: id.data }, 201);
    }
    const docs = getDocs(org);
    if (!actor || !owner) return c.json({ error: "会话不可用" }, 403);
    try {
      await publishThenCommit(
        docs.store,
        {
          org,
          docId: id.data,
          namespace: "torchling-attachments",
          name: file.name,
          bytes: file.bytes,
        },
        async (p) => {
          await validate?.();
          return registerAsset(
            docs.pool,
            actor,
            {
              id: id.data,
              name: file.name,
              namespace: "torchling-attachments",
              ownerKind: channel === "bot" ? "public_bot_conversation" : "workbench_conversation",
              ownerId: owner,
              sourceKind: "chat_upload",
              legacyRef: id.data,
              space_id: channel === "bot" ? null : space,
            },
            p,
            async () => ({
              layer: channel === "bot" ? "public_bot_conv_owner" : "workbench_owner",
              perm: "edit",
            }),
          );
        },
        (k) => referenced(docs, k),
      );
    } catch (e) {
      if (e instanceof Error && "code" in e && e.code === "23505")
        return c.json({ error: "文件冲突" }, 409);
      throw e;
    }
    return c.json({ id: id.data }, 201);
  }
  const file = c.req.query("file");

  if (file !== undefined && !z.uuid().safeParse(file).success)
    return c.json({ error: "文件编号无效" }, 400);
  const native = d && actor && owner ? await chatAssets(d, actor, bot, owner, file) : [];
  const item = native[0];
  if (d && actor && file && item)
    return serveFile(c, item, async (start, n) => {
      const resolve = () =>
        engineTx(d.pool, org, async (client) => {
          const doc = await lockDocument(client, actor, item.id);
          await authorize(doc);
          return readRevision(doc);
        });
      const r = await resolve();
      const data = await readBytes(d, r, start, n);
      return (await resolve()).id === r.id ? data : undefined;
    });
  const meta =
    "SELECT id,name,mime,octet_length(bytes) AS size FROM torchling_governance.own_chat_uploads WHERE " +
    scope;
  if (file === undefined) {
    const result = await tx.query(`${meta} ORDER BY created_at DESC LIMIT 100`, params);
    const bound = native.map((item) => ({
      ...item,
      space: item.space ?? space,
      conversationId: channel.startsWith("assignment:") ? channel : item.conversationId,
    }));
    return c.json({ files: [...bound, ...result.rows].slice(0, 100) });
  }
  const row = (await tx.query<Meta>(`${meta} AND id=$6`, [...params, file])).rows[0];
  if (!row) return c.json({ error: "无权访问" }, 403);
  return serveFile(
    c,
    row,
    async (offset, length) =>
      (
        await tx.query<{ chunk: Buffer }>(
          "SELECT substring(bytes FROM $7 FOR $8) AS chunk FROM torchling_governance.own_chat_uploads WHERE " +
            scope +
            " AND id=$6",
          [...params, file, offset + 1, length],
        )
      ).rows[0]?.chunk,
  );
}

export function mountDeskFiles(
  app: Hono,
  pool: Pool,
  origin: string,
  org: string,
  sessionFor: (r: Request) => Promise<{ actor: Actor; sessionId?: string | null } | null>,
) {
  const path = "/api/v1/torchling/desk-files/:bot";
  app.use(path, requestBodyLimit(maxUpload));
  app.on(["GET", "POST"], path, async (c) => {
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请登录" }, 401);
    if (
      c.req.method === "POST" &&
      (c.req.header("origin") !== new URL(origin).origin ||
        c.req.header("content-type") !== "application/octet-stream")
    )
      return c.json({ error: "来源无效" }, 403);
    const { userId, spaceId } = session.actor,
      bot = c.req.param("bot");
    if (!bot) return c.json({ error: "无权访问" }, 403);
    const assignment = c.req.query("assignment") ?? null;
    const denied = () => c.json({ error: "无权访问" }, 403);
    if (!session.sessionId || (assignment !== null && !/^[a-f0-9-]{1,64}$/i.test(assignment)))
      return denied();
    const current = async () =>
      (
        await pool.query<{ space: string }>(
          "SELECT space FROM torchling_governance.workbench_targets($1,$2) WHERE bot=$3 AND assignment IS NOT DISTINCT FROM $4::text",
          [org, session.sessionId, bot, assignment],
        )
      ).rows[0]?.space;
    try {
      const target = await runAsTenant(session.actor, current);
      const validate = async () => {
        const fresh = await sessionFor(c.req.raw);
        if (
          fresh?.sessionId !== session.sessionId ||
          fresh?.actor.userId !== userId ||
          fresh.actor.spaceId !== spaceId ||
          (await runAsTenant(session.actor, current)) !== target
        )
          throw Object.assign(Error("会话授权已撤回"), { code: "42501" });
      };
      if (!target || (!assignment && target !== spaceId)) return denied();
      const response = await runAsTenant({ userId, spaceId: target }, () =>
        chatFiles(
          c,
          pool,
          org,
          target,
          userId,
          bot,
          assignment ? `assignment:${assignment}` : "desk",
          session.sessionId ?? "",
          undefined,
          validate,
        ),
      );
      await validate();
      return response;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "42501") return denied();
      throw error;
    }
  });
}
