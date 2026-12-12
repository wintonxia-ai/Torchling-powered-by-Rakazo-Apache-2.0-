import { EngineeringWorkOrder } from "@rakazo/contracts";
import { createHash } from "node:crypto";
import { engineeringTrialProfiles, matchesEngineeringSignature } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../http/request-body-limit.js";
const path = "/api/v1/torchling/engineering-callback";
const artifact = z.object({
  kind: z.enum(["commit", "test_report", "change_ref", "model_evidence"]),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.int().nonnegative(),
});
const event = z.object({
  event_type: z.literal("engineering.task.terminal"),
  status: z.enum(["COMPLETED", "FAILED", "REJECTED", "CANCELLED", "TIMEOUT"]),
  task_id: z.uuid(),
  delivery_id: z.uuid(),
  request_id: z.uuid(),
  organization_id: z.string(),
  bot_id: z.string(),
  conversation_ref: z.uuid(),
  artifacts: z.array(artifact).max(12),
  trace_id:z.uuid().optional(),
  attempt:z.object({id:z.uuid(),state:z.string().min(1).max(80)}).nullable().optional(),
  task_kind:z.string().max(80).optional(),
  work_order_sha256:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  engine_mode:z.string().max(100).optional(),
  delivery: z.string().max(40),
  grant_id: z.string().max(180).nullable().optional(),
});
export function mountEngineeringCallback(app: Hono, db: PrismaClient) {
  app.use(path, requestBodyLimit(65536));
  app.post(path, async (c) => {
    const profiles = engineeringTrialProfiles();
    if (!profiles.length) return c.json({ error: "工程回调尚未配置" }, 503);
    const id = c.req.header("idempotency-key") || "",
      stamp = c.req.header("x-ys-timestamp") || "",
      raw = new Uint8Array(await c.req.arrayBuffer());
    const cfg = profiles.find(profile => matchesEngineeringSignature(
        profile.callback_signing_key,
        stamp,
        id,
        raw,
        c.req.header("x-ys-signature") || "",
      ));
    if (!cfg) return c.json({ error: "签名无效" }, 401);
    const ev = event.safeParse(
      await Promise.resolve()
        .then(() => JSON.parse(new TextDecoder().decode(raw)))
        .catch(() => null),
    );
    if (!ev.success) return c.json({ error: "回调格式无效" }, 400);
    const e = ev.data,
      hash = createHash("sha256").update(raw).digest("hex");
    if (
      e.delivery_id !== id ||
      e.organization_id !== cfg.organization_id ||
      e.bot_id !== cfg.bot_id
    )
      return c.json({ error: "来源不匹配" }, 403);
    const code = await db.$transaction(async (tx) => {
      const [q] = await tx.$queryRaw<
        {
          task_id: string | null;
          delivery_id: string | null;
          delivery_digest: string | null;
          turn_seq: bigint;
          state:string;
          work_order:unknown;
        }[]
      >`SELECT task_id,delivery_id,delivery_digest,turn_seq,state,work_order FROM torchling_governance.engineering_requests WHERE request_id=${e.request_id}::uuid AND org=${cfg.organization_id} AND bot=${cfg.bot_id} AND uid=${cfg.user} AND conversation=${e.conversation_ref}::uuid FOR UPDATE`;
      if (!q) return 404;
      if (q.state==="rejected" || (e.trace_id && e.trace_id!==e.request_id)) return 409;
      if (q.task_id && q.task_id !== e.task_id) return 409;
      if (q.work_order!==null){
        const parsed=EngineeringWorkOrder.safeParse(q.work_order);
        if(!parsed.success || cfg.task_kind!=="add-boundary-test" || e.task_kind!==cfg.task_kind)return 409;
        const {objective,deliverable,acceptance}=parsed.data;
        const canonical=JSON.stringify({acceptance,deliverable,objective});
        if(createHash("sha256").update(canonical).digest("hex")!==e.work_order_sha256)return 409;
        if(e.status==="COMPLETED" && (e.trace_id!==e.request_id || e.attempt?.state!=="SUCCEEDED" ||
           e.engine_mode!=="openhands-native-work-order-model" || !e.grant_id ||
           !["change_ref","test_report","commit","model_evidence"].every(kind=>e.artifacts.some(a=>a.kind===kind && a.bytes>0))))return 409;
      } else if(e.task_kind && e.task_kind!=="fix-readme-bom")return 409;
      if (q.delivery_id) return q.delivery_digest === hash && q.delivery_id === id ? 200 : 409;
      const text = [
        "工程网关已回传 · " + e.status,
        "任务 " + e.task_id,
        ...e.artifacts.map(
          (a) =>
            "[" +
            { commit: "提交记录", test_report: "测试报告", change_ref: "代码差异", model_evidence: "模型执行记录" }[a.kind] +
            "](/api/v1/torchling/engineering-artifacts/" +
            e.task_id +
            "/" +
            a.sha256 +
            ") · " +
            a.bytes +
            " 字节",
        ),
      ].join("\n");
      await tx.$executeRaw`UPDATE torchling_governance.engineering_requests SET state='returned',gateway_attempt=${e.attempt?.id??null}::uuid,gateway_attempt_state=${e.attempt?.state??null},gateway_engine=${e.engine_mode??null},gateway_trace=${e.trace_id??null}::uuid,terminal_status=${e.status},task_id=${e.task_id}::uuid,delivery_id=${id}::uuid,delivery_digest=${hash},grant_id=${e.grant_id ?? null},evidence=${JSON.stringify(e.artifacts)}::jsonb WHERE request_id=${e.request_id}::uuid`;
      await tx.$executeRaw`UPDATE torchling_governance.bot_dm_turn SET answer=${text} WHERE seq=${q.turn_seq} AND conversation=${e.conversation_ref}::uuid`;
      return 200;
    });
    return code === 200
      ? c.json({ received: true, delivery_id: id })
      : c.json({ error: "回调与原请求不一致" }, code);
  });
}
