import { createHash, randomBytes } from "node:crypto";
import { requestBodyLimit } from "../http/request-body-limit.js";
import { z } from "zod";
import type { Context, Hono } from "hono";
import type { Pool } from "@rakazo/db";

type Tx = Pick<Pool, "query">;
const key = z.uuid();
const edit = z.strictObject({
  action: z.literal("publish"),
  id: key.optional(),
  version: z.number().int().positive().optional(),
  title: z.string().trim().min(1).max(120),
  data: z.record(z.string(), z.unknown()),
});
const command = z.discriminatedUnion("action", [
  edit,
  z.strictObject({ action: z.literal("withdraw"), id: key, version: z.number().int().positive() }),
  z.strictObject({
    action: z.literal("decide"),
    grant: key,
    state: z.enum(["approved", "denied", "revoked"]),
  }),
  z.strictObject({
    action: z.literal("request"),
    id: key,
    consumer: z.string().max(200),
    reason: z.string().trim().min(1).max(500),
  }),
  z.strictObject({ action: z.literal("credential"), id: key, consumer: z.string().max(200) }),
]);
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export function mountCompanySpecRead(app: Hono, pool: Pool, org: string) {
  const path = "/api/v1/torchling/specs/:id";
  app.use(path + "/requests", requestBodyLimit(4096));
  for (const action of ["read", "request"] as const) {
    app.on(
      action === "read" ? "GET" : "POST",
      action === "read" ? path : path + "/requests",
      async (c) => {
        c.header("Cache-Control", "private, no-store");
        const id = key.safeParse(c.req.param("id")),
          token = c.req.header("authorization")?.match(/^Bearer (tspec_[a-f0-9]{64})$/i)?.[1];
        if (!token) return c.json({ error: "需要该 Bot 的接口凭据" }, 401);
        if (!id.success) return c.json({ error: "无有效授权" }, 403);
        const input =
          action === "request"
            ? z
                .strictObject({ reason: z.string().trim().min(1).max(500) })
                .safeParse(await c.req.json().catch(() => null))
            : null;
        if (input && !input.success) return c.json({ error: "请填写申请用途" }, 400);
        const result = await pool.query(
          `WITH credential AS MATERIALIZED (
      SELECT spec,consumer,owner_id,space_id FROM torchling_governance.bot_spec_grants WHERE spec=$2 AND key_hash=$3 FOR ${action === "request" ? "UPDATE" : "SHARE"})
     SELECT torchling_governance.call_spec($1,consumer,owner_id,space_id,$4,spec,$5) AS result FROM credential`,
          [org, id.data, digest(token), action, input?.data?.reason ?? null],
        );
        const output = result.rows[0]?.result;
        return !output || output.error ? c.json({ error: "无有效授权" }, 403) : c.json(output);
      },
    );
  }
}
export async function manageSpecs(
  c: Context,
  tx: Tx,
  org: string,
  bot: string,
  uid: string,
  manager: boolean,
  body: unknown,
) {
  if (c.req.method === "GET") {
    const specs = (
      await tx.query(
        `SELECT id,title,version,CASE WHEN $2 THEN payload ELSE NULL END AS data FROM torchling_governance.bot_specs WHERE publisher=$1 AND active ORDER BY title,id`,
        [bot, manager],
      )
    ).rows;
    const consumers = (
      await tx.query(
        `SELECT b.id,b.name FROM public.bots b JOIN torchling_governance.visible_workspaces($1,$2) v ON v.id=b."spaceId" JOIN public.spaces s ON s.id=v.id WHERE b."userId"=$2 AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND b.id<>$3 ORDER BY b.name,b.id`,
        [org, uid, bot],
      )
    ).rows;
    const grants = (
      await tx.query(
        `SELECT g.id,g.spec,g.consumer,b.name,u.name AS owner,g.reason,g.state FROM torchling_governance.bot_spec_grants g JOIN torchling_governance.bot_specs s ON s.id=g.spec JOIN public.bots b ON b.id=g.consumer JOIN public."user" u ON u.id=g.owner_id WHERE s.publisher=$1 AND s.active AND b."userId"=g.owner_id AND b."spaceId"=g.space_id AND ($2 OR g.owner_id=$3) ORDER BY b.name,g.id`,
        [bot, manager, uid],
      )
    ).rows;
    return c.json({ specs, consumers, grants });
  }
  const parsed = command.safeParse(body);
  if (!parsed.success) return c.json({ error: "请求格式无效" }, 400);
  const v = parsed.data;
  if (v.action === "request" || v.action === "credential") {
    const b = (
      await tx.query('SELECT "spaceId" AS space FROM public.bots WHERE id=$1 AND "userId"=$2', [
        v.consumer,
        uid,
      ])
    ).rows[0];
    if (
      !b ||
      !(
        await tx.query(
          "SELECT 1 FROM torchling_governance.spec_catalog($1,$2,$3,$4) WHERE id=$5 AND publisher=$6",
          [org, v.consumer, uid, b.space, v.id, bot],
        )
      ).rowCount
    )
      return c.json({ error: "调用方不可用" }, 403);
    if (v.action === "request") {
      const result = (
        await tx.query(
          "SELECT torchling_governance.call_spec($1,$2,$3,$4,'request',$5,$6) AS result",
          [org, v.consumer, uid, b.space, v.id, v.reason],
        )
      ).rows[0].result;
      return c.json(result, result.error ? 403 : 200);
    }
    const token = "tspec_" + randomBytes(32).toString("hex");
    const saved = await tx.query(
      `INSERT INTO torchling_governance.bot_spec_grants AS g(spec,consumer,owner_id,space_id,reason,state,key_hash)
    VALUES($2,$3,$4,$5,'','registered',$1) ON CONFLICT(spec,consumer) DO UPDATE SET key_hash=excluded.key_hash
    WHERE g.owner_id=excluded.owner_id AND g.space_id=excluded.space_id RETURNING id`,
      [digest(token), v.id, v.consumer, uid, b.space],
    );
    return saved.rowCount
      ? c.json({ token })
      : c.json({ error: "Bot 归属已变更，请先重新申请" }, 409);
  }
  if (!manager) return c.json({ error: "仅岗位负责人或企业管理员可以管理接口" }, 403);
  let changed;
  if (v.action === "publish") {
    const data = JSON.stringify(v.data);
    if (Buffer.byteLength(data) > 24000 || !Object.keys(v.data).length)
      return c.json({ error: "请填写非空 JSON 对象，最大 24 KB" }, 400);
    changed = v.id
      ? await tx.query(
          "UPDATE torchling_governance.bot_specs SET title=$1,payload=$2,version=version+1 WHERE publisher=$3 AND id=$4 AND version=$5 AND active RETURNING id,version",
          [v.title, data, bot, v.id, v.version ?? 0],
        )
      : await tx.query(
          "INSERT INTO torchling_governance.bot_specs(publisher,title,payload) VALUES($1,$2,$3) RETURNING id,version",
          [bot, v.title, data],
        );
  } else if (v.action === "withdraw") {
    changed = await tx.query(
      "UPDATE torchling_governance.bot_specs SET active=false WHERE publisher=$1 AND id=$2 AND version=$3 AND active RETURNING id",
      [bot, v.id, v.version],
    );
  } else {
    changed = await tx.query(
      `UPDATE torchling_governance.bot_spec_grants g SET state=$1,decided_by=$2,decided_at=now(),key_hash=CASE WHEN $1='approved' THEN g.key_hash ELSE NULL END FROM torchling_governance.bot_specs s
    WHERE s.publisher=$3 AND s.active AND s.id=g.spec AND g.id=$4 AND g.state=CASE WHEN $1='revoked' THEN 'approved' ELSE 'pending' END RETURNING g.id`,
      [v.state, uid, bot, v.grant],
    );
  }
  return changed.rowCount ? c.json(changed.rows[0]) : c.json({ error: "状态已变化，请刷新" }, 409);
}
