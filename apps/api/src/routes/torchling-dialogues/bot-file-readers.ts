import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "@rakazo/db";
import type { Context } from "hono";
import { z } from "zod";
import { fileId } from "../torchling-bot-access/model.js";

const change = z.strictObject({
  target: z
    .string()
    .min(1)
    .max(200)
    .refine((v) => !v.includes("\0")),
  grant: z.uuid().nullable(),
});

// File publication and access to a Bot are independent. Only the publishing
// administrator can explicitly add a reader through this private chat.
export async function botFileReaders(
  c: Context,
  tx: Pick<Pool, "query">,
  org: string,
  bot: string,
  uid: string,
  body: unknown,
) {
  const file = fileId.safeParse(c.req.param("file"));
  if (!file.success) return c.json({ error: "文件不可用" }, 404);
  const scope = [org, bot, uid, file.data];
  const owned = await tx.query(
    `SELECT 1 FROM torchling_governance.public_bot_files f
 JOIN torchling_governance.public_bot_catalog c ON c.bot=f.bot AND c.org=$1
 WHERE f.bot=$2 AND f.publisher=$3 AND f.id=$4 AND torchling_governance.bot_access_workspace($1,$3,$2,c.space) IS NOT NULL`,
    scope,
  );
  if (!owned.rowCount) return c.json({ error: "仅发布人可管理此文件的授权" }, 403);
  const input = c.req.method === "POST" ? change.safeParse(body) : null;
  if (input && !input.success) return c.json({ error: "请重新选择接收人" }, 400);
  const target = input?.data.target;
  const eligible = await tx.query<{ id: string; name: string; grant: string | null }>(
    `
 SELECT u.id,u.name,g.id AS grant FROM public.member m
 JOIN public."user" u ON u.id=m."userId"
 JOIN torchling_governance.public_bot_catalog c ON c.org=m."organizationId" AND c.bot=$2
 LEFT JOIN torchling_governance.bot_file_grants g ON g.org=c.org AND g.bot=$2 AND g.file=$4
   AND g.member_id=u.id AND g.project IS NULL AND g.revoked_at IS NULL
 WHERE m."organizationId"=$1 AND u.id<>$3 AND ($5::text IS NULL OR u.id=$5)
 AND (g.id IS NOT NULL OR (u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')
    AND torchling_governance.bot_access_workspace($1,u.id,$2,c.space) IS NOT NULL))
 ORDER BY u.name,u.id ${target ? "FOR SHARE OF u,m" : ""}`,
    [...scope, target ?? null],
  );
  if (!input) return c.json({ items: eligible.rows });
  const { grant } = input.data;
  if (!eligible.rows[0] || eligible.rows[0].grant !== grant)
    return c.json({ error: "当前授权已变化，请刷新" }, 409);
  const digest = createHash("sha256")
    .update(JSON.stringify([...scope, target, grant]))
    .digest("hex");
  const args = [...scope, target, randomUUID(), digest];
  const result = grant
    ? await tx.query(
        `UPDATE torchling_governance.bot_file_grants
 SET revoked_by=$3,revoked_at=clock_timestamp(),revision=revision+1,revoke_request_id=$6,revoke_command_hash=$7
 WHERE org=$1 AND bot=$2 AND file=$4 AND member_id=$5 AND project IS NULL AND revoked_at IS NULL AND id=$8`,
        [...args, grant],
      )
    : await tx.query(
        `INSERT INTO torchling_governance.bot_file_grants(org,bot,granted_by,file,member_id,request_id,command_hash)
 VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
        args,
      );
  if (!result.rowCount) return c.json({ error: "当前授权已变化，请刷新" }, 409);
  return c.json({ ok: true });
}
