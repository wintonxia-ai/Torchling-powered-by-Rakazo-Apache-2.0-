import { createHash, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";

const endpoint = "/api/v1/torchling/business-sync";
const short = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .refine((x) => !x.includes("\0"));
const fact = z.strictObject({
  event_id: z.uuid(),
  idempotency_key: short,
  schema_version: z.literal("1.0"),
  producer: z.literal("notion"),
  event_type: z.literal("business_task.state_observed"),
  business_task_id: short,
  aggregate_version: z.int().positive(),
  payload: z.strictObject({ business_state: short }),
});
const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("observe"), event: fact }),
  z.strictObject({ action: z.literal("claim") }),
  z.strictObject({ action: z.literal("ack"), event_id: z.uuid(), lease: z.uuid() }),
]);
const digest = (s: string) => createHash("sha256").update(s).digest();
export function mountBusinessSync(app: Hono, db: PrismaClient) {
  app.use(endpoint, requestBodyLimit(8192));
  app.post(endpoint, async (c) => {
    c.header("Cache-Control", "no-store");
    const secret = process.env.TORCHLING_SYNC_BRIDGE_TOKEN,
      org = process.env.TORCHLING_SYNC_ORG,
      uid = process.env.TORCHLING_SYNC_OWNER,
      space = process.env.TORCHLING_SYNC_SPACE;
    if (!secret || !org || !uid || !space) return c.json({ error: "未配置业务同步连接" }, 503);
    if (!timingSafeEqual(digest(c.req.header("authorization") || ""), digest("Bearer " + secret)))
      return c.json({ error: "连接身份无效" }, 401);
    if (c.req.header("content-type")?.split(";")[0] !== "application/json")
      return c.json({ error: "需要 JSON 请求" }, 415);
    const parsed = command.safeParse(parseJson(await c.req.text()));
    if (!parsed.success) return c.json({ error: "事件格式不符" }, 400);
    const op = parsed.data;
    const result = await db.$transaction(async (tx) => {
      const [scope] = await tx.$queryRaw<
        unknown[]
      >`SELECT 1 FROM torchling_governance.personal_workspaces p JOIN public.member m ON m."userId"=p.uid AND m."organizationId"=p.org JOIN public.spaces s ON s.id=p.space AND s."organizationId"=p.org JOIN public."user" u ON u.id=p.uid WHERE p.org=${org} AND p.uid=${uid} AND p.space=${space} AND u."deactivatedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR SHARE OF p,m,s,u`;
      if (!scope) return { conflict: true, error: "同步范围已失效" };
      if (op.action === "ack") {
        const n =
          await tx.$executeRaw`UPDATE torchling_governance.sync_outbox o SET disposition='delivered',delivered_at=coalesce(delivered_at,now()) FROM torchling_governance.workflow_instances i WHERE o.instance=i.id AND i.org=${org} AND i.owner_id=${uid} AND i.space_id=${space} AND o.event_id=${op.event_id}::uuid AND o.lease=${op.lease}::uuid AND o.disposition IN ('leased','delivered')`;
        return n
          ? { received: true, event_id: op.event_id }
          : { conflict: true, error: "投递凭证已失效" };
      }
      if (op.action === "claim") {
        await tx.$executeRaw`UPDATE torchling_governance.sync_outbox o SET disposition='dead' FROM torchling_governance.workflow_instances i WHERE i.id=o.instance AND i.org=${org} AND i.owner_id=${uid} AND i.space_id=${space} AND o.disposition='leased' AND o.available_at<=now() AND o.tries>=8`;
        const [item] = await tx.$queryRaw<
          { event: unknown; lease: string }[]
        >`WITH next AS (SELECT o.event_id FROM torchling_governance.sync_outbox o JOIN torchling_governance.workflow_instances i ON i.id=o.instance WHERE i.org=${org} AND i.owner_id=${uid} AND i.space_id=${space} AND o.disposition IN ('pending','leased') AND o.available_at<=now() AND NOT EXISTS(SELECT 1 FROM torchling_governance.sync_outbox p WHERE p.instance=o.instance AND p.version<o.version AND p.disposition<>'delivered') ORDER BY o.available_at,o.source_event LIMIT 1 FOR UPDATE OF o SKIP LOCKED) UPDATE torchling_governance.sync_outbox o SET disposition='leased',tries=o.tries+1,lease=gen_random_uuid(),available_at=now()+interval '1 second'*least(600,30*(o.tries+1)) FROM next WHERE next.event_id=o.event_id RETURNING o.envelope AS event,o.lease`;
        return { delivery: item ?? null };
      }
      const e = op.event,
        v = e.aggregate_version,
        task = e.business_task_id,
        state = e.payload.business_state;
      const hash = digest(JSON.stringify(e)).toString("hex");
      await tx.$executeRaw`INSERT INTO torchling_governance.business_task_mirrors(org,owner_id,space_id,business_task_id) VALUES(${org},${uid},${space},${task}) ON CONFLICT DO NOTHING`;
      const [m] = await tx.$queryRaw<
        { version: number; business_state: string }[]
      >`SELECT version,business_state FROM torchling_governance.business_task_mirrors WHERE org=${org} AND owner_id=${uid} AND space_id=${space} AND business_task_id=${task} FOR UPDATE`;
      const disposition =
        v < m!.version
          ? "stale"
          : v === m!.version
            ? m!.business_state === state
              ? "equivalent"
              : "conflict"
            : "applied";
      const inserted =
        await tx.$executeRaw`INSERT INTO torchling_governance.sync_inbox(org,owner_id,space_id,event_id,idem,task,version,state,payload_hash,disposition) VALUES(${org},${uid},${space},${e.event_id}::uuid,${e.idempotency_key},${task},${v}::int,${state},${hash},${disposition}) ON CONFLICT DO NOTHING`;
      if (!inserted) {
        const [old] = await tx.$queryRaw<
          { payload_hash: string; disposition: string }[]
        >`SELECT payload_hash,disposition FROM torchling_governance.sync_inbox WHERE org=${org} AND owner_id=${uid} AND space_id=${space} AND event_id=${e.event_id}::uuid AND idem=${e.idempotency_key}`;
        return old?.payload_hash === hash
          ? {
              duplicate: true,
              conflict: old.disposition === "conflict",
              disposition: old.disposition,
            }
          : { conflict: true, error: "事件编号或幂等键内容冲突" };
      }
      if (disposition === "applied")
        await tx.$executeRaw`UPDATE torchling_governance.business_task_mirrors SET version=${v}::int,business_state=${state},last_event=${e.event_id}::uuid WHERE org=${org} AND owner_id=${uid} AND space_id=${space} AND business_task_id=${task}`;
      return { disposition, conflict: disposition === "conflict" };
    });
    return c.json(result, "conflict" in result && result.conflict ? 409 : 200);
  });
}
