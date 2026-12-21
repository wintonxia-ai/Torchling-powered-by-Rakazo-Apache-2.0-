import { createHash, randomBytes } from "node:crypto";
import type { Pool } from "@rakazo/db";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../http/http-body.js";
import { requestBodyLimit } from "../http/request-body-limit.js";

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
  z.strictObject({
    action: z.enum(["withdraw", "reactivate"]),
    id: key,
    version: z.number().int().positive(),
  }),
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
  app.use(`${path}/requests`, requestBodyLimit(4096));
  for (const action of ["read", "request"] as const) {
    app.on(
      action === "read" ? "GET" : "POST",
      action === "read" ? path : `${path}/requests`,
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
                .safeParse(parseJson(await c.req.text()))
            : null;
        if (input && !input.success) return c.json({ error: "请填写申请用途" }, 400);
        const result = await pool.query(
          `SELECT torchling_governance.spec_interface_call($1,$2,$3,$4,$5) AS result`,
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
  sid: string,
  manager: boolean,
  body: unknown,
) {
  const control = async (action: string, params: object) =>
    (
      await tx.query("SELECT torchling_governance.spec_control($1,$2,$3,$4,$5::jsonb) AS value", [
        org,
        sid,
        bot,
        action,
        JSON.stringify(params),
      ])
    ).rows[0]?.value;
  const permission = await control("permission", {});
  if (!permission) return c.json({ error: "无权查阅该岗位接口" }, 403);
  manager = permission.manager === true && (manager || permission.project === true);
  if (c.req.method === "GET") {
    const specs = (
      await tx.query(
        `SELECT id,title,version,active,CASE WHEN $2 THEN payload ELSE NULL END AS data FROM torchling_governance.bot_specs WHERE publisher=$1 AND (active OR $2) ORDER BY active DESC,title,id`,
        [bot, manager],
      )
    ).rows;
    const info = await control("list", {});
    return info
      ? c.json({ specs, manager, consumers: info.consumers, grants: info.grants })
      : c.json({ error: "无权查阅" }, 403);
  }
  const parsed = command.safeParse(body);
  if (!parsed.success) return c.json({ error: "请求格式无效" }, 400);
  const v = parsed.data;
  if (v.action === "request" || v.action === "credential") {
    const token = v.action === "credential" ? `tspec_${randomBytes(32).toString("hex")}` : null;
    const result = await control(v.action, token ? { ...v, digest: digest(token) } : v);
    if (!result || result.error) return c.json({ error: "调用方不可用" }, 403);
    return c.json(token ? { token } : result);
  }
  if (!manager) return c.json({ error: "仅岗位负责人或企业管理员可以管理接口" }, 403);
  if (
    "id" in v &&
    v.id &&
    !(
      await tx.query("SELECT 1 FROM torchling_governance.bot_specs WHERE publisher=$1 AND id=$2", [
        bot,
        v.id,
      ])
    ).rowCount
  )
    return c.json({ error: "无权管理其他岗位接口" }, 403);
  if (v.action === "publish") {
    const data = JSON.stringify(v.data);
    if (Buffer.byteLength(data) > 24000 || !Object.keys(v.data).length)
      return c.json({ error: "请填写非空 JSON 对象，最大 24 KB" }, 400);
    const changed = v.id
      ? await tx.query(
          "UPDATE torchling_governance.bot_specs SET title=$1,payload=$2,version=version+1 WHERE publisher=$3 AND id=$4 AND version=$5 AND active RETURNING id,version",
          [v.title, data, bot, v.id, v.version ?? 0],
        )
      : await tx.query(
          "INSERT INTO torchling_governance.bot_specs(publisher,title,payload) VALUES($1,$2,$3) RETURNING id,version",
          [bot, v.title, data],
        );
    return changed.rowCount
      ? c.json(changed.rows[0])
      : c.json({ error: "状态已变化，请刷新" }, 409);
  } else {
    const result = await control(v.action, v);
    return result ? c.json(result) : c.json({ error: "状态已变化，请刷新" }, 409);
  }
}
