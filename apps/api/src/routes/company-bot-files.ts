import { ATTACHMENT_MAX_BYTES } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import type { Context } from "hono";
import { z } from "zod";

function uploadName(header: string | undefined) {
  try {
    const name = decodeURIComponent(header ?? "").trim();
    return name && name !== "." && name !== ".." && name.length <= 180 && !/[\\/\u0000-\u001f\u007f]/u.test(name) ? name : null;
  } catch { return null; }
}

export async function handleSharedFiles(c: Context, tx: Pick<Pool,"query">, bot: string, uid: string, canEdit: boolean) {
  if(c.req.method === "POST"){
    if(!canEdit) return c.json({error:"仅岗位负责人或企业管理员可发布文件"},403);
    const name = uploadName(c.req.header("x-file-name"));
    if(!name) return c.json({error:"文件名无效"},400);
    const bytes = Buffer.from(await c.req.arrayBuffer());
    if(!bytes.length || bytes.length > ATTACHMENT_MAX_BYTES) return c.json({error:"文件必须为 1 字节至 10 MB"},400);
    const result = await tx.query("INSERT INTO torchling_governance.public_bot_files(bot,name,contents,publisher) VALUES($1,$2,$3,$4) RETURNING id",[bot,name,bytes,uid]);
    return c.json({id:result.rows[0].id},201);
  }
  const id = c.req.param("file");
  if(!id) {
    const result = await tx.query('SELECT id,name,octet_length(contents) AS bytes,created_at AS "createdAt" FROM torchling_governance.public_bot_files WHERE bot=$1 ORDER BY created_at DESC,id',[bot]);
    return c.json({files:result.rows});
  }
  if(!z.uuid().safeParse(id).success) return c.json({error:"未找到文件"},404);
  if(c.req.method === "DELETE"){
    if(!canEdit) return c.json({error:"无权撤下文件"},403);
    const removed = await tx.query("DELETE FROM torchling_governance.public_bot_files WHERE bot=$1 AND id=$2",[bot,id]);
    return removed.rowCount ? c.json({ok:true}) : c.json({error:"文件已撤下"},404);
  }
  const result=await tx.query("SELECT name,contents FROM torchling_governance.public_bot_files WHERE bot=$1 AND id=$2",[bot,id]);
  if(!result.rowCount) return c.json({error:"文件已撤下"},404);
  const file=result.rows[0];
  c.header("Content-Type","application/octet-stream");
  c.header("X-Content-Type-Options","nosniff");
  c.header("Content-Disposition","attachment; filename*=UTF-8''"+encodeURIComponent(file.name).replace(/['()*]/g,ch=>"%"+ch.charCodeAt(0).toString(16).toUpperCase()));
  return c.body(new Uint8Array(file.contents));
}
