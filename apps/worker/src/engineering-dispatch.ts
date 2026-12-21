import { randomUUID } from "node:crypto";
import {
  engineeringGrantIssue,
  engineeringSignature,
  engineeringTrialConfig,
  engineeringTrialProfiles,
} from "@rakazo/adapters";
import { chatBoundaryOrder, EngineeringWorkOrder, engineeringTask } from "@rakazo/contracts";
import { abortableDelay, deadlineSignal } from "@rakazo/core";
import type { Pool } from "@rakazo/db";

type Source = { org: string; bot: string; member_id: string; conversation: string; seq: string };
export const engineeringCommand = "/工程联调 修复示例仓库 README";
export async function queueEngineering(tx: Pick<Pool, "query">, r: Source) {
  const cfg = engineeringTrialConfig();
  if (
    cfg?.task_kind !== "fix-readme-bom" ||
    cfg.organization_id !== r.org ||
    cfg.bot_id !== r.bot ||
    cfg.user !== r.member_id
  )
    return "当前会话尚未配置示例仓库工程授权。";
  const target = {
    project_id: cfg.project_id,
    repository_ref: cfg.repository_ref,
    branch: cfg.branch,
  };
  await tx.query(
    "INSERT INTO torchling_governance.engineering_requests(request_id,conversation,turn_seq,org,bot,uid,target) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(turn_seq) DO NOTHING",
    [randomUUID(), r.conversation, r.seq, r.org, r.bot, r.member_id, target],
  );
  return "已排队，工程结果将回到这条消息。";
}
export async function directBoundaryOrder(
  tx: Pick<Pool, "query">,
  r: Source,
  space: string,
  prompt: string,
) {
  const text = prompt.trim().replace(/^交给\s*OpenHands\s*[：:]\s*/iu, "");
  if (!/^空输入边界测试[：:]/u.test(text)) return null;
  const order = chatBoundaryOrder(text);
  if (!order) return "请分别填写空输入边界测试的目标、交付成果和完成标准，每项单独一行。";
  const cfg = engineeringTrialConfig("add-boundary-test");
  if (!cfg || cfg.bot_id !== r.bot || cfg.user !== r.member_id || cfg.organization_id !== r.org)
    return "当前 Bot 没有配置这项工程任务的 Gateway 连接。";
  const roles = await tx.query(
    "SELECT DISTINCT role_key,role_name FROM torchling_governance.workflow_engineering_roles WHERE org=$1 AND uid=$2 AND bot=$3 AND 'gateway:add-boundary-test'=ANY(task_capabilities)",
    [r.org, r.member_id, r.bot],
  );
  if (roles.rows.length !== 1)
    return "此任务需要一个有效且唯一的 OpenHands 工程岗位，工单尚未发出。";
  const { role_key, role_name } = roles.rows[0];
  const issue = await engineeringGrantIssue(cfg, order);
  const target = {
    project_id: cfg.project_id,
    repository_ref: cfg.repository_ref,
    branch: cfg.branch,
    direct_role: role_key,
  };
  await tx.query(
    "INSERT INTO torchling_governance.engineering_requests(request_id,conversation,turn_seq,org,bot,uid,target,work_order,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [
      randomUUID(),
      r.conversation,
      r.seq,
      r.org,
      r.bot,
      r.member_id,
      target,
      order,
      issue ? "rejected" : "queued",
    ],
  );
  if (issue) return issue;
  await tx.query(
    "INSERT INTO torchling_governance.task_role_bindings(org,uid,space,bot,task,role_key,role_name) VALUES($1,$2,$3,$4,$5,$6,$7)",
    [r.org, r.member_id, space, r.bot, `${r.conversation}:${r.seq}`, role_key, role_name],
  );
  return "工程任务已在炬灵排队，Gateway 收单和执行结果将回到这条消息。";
}
export async function sendEngineering(pool: Pool, signal: AbortSignal, log: () => void) {
  await Promise.all(
    engineeringTrialProfiles().map((cfg) => dispatchProfile(cfg, pool, signal, log)),
  );
}

async function dispatchProfile(
  cfg: NonNullable<ReturnType<typeof engineeringTrialConfig>>,
  pool: Pool,
  signal: AbortSignal,
  log: () => void,
) {
  while (!signal.aborted) {
    try {
      const {
        rows: [q],
      } = await pool.query(
        `WITH next AS (SELECT request_id FROM torchling_governance.engineering_requests WHERE org=$1 AND bot=$2 AND uid=$3 AND state='queued' AND next_at<=now()
          AND NOT EXISTS(SELECT 1 FROM torchling_governance.current_workflow_engineering_jobs live
            WHERE live.request_id=engineering_requests.request_id AND live.workflow_state='paused') ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE torchling_governance.engineering_requests q SET next_at=now()+interval '1 minute',tries=tries+1 FROM next WHERE q.request_id=next.request_id RETURNING q.*`,
        [cfg.organization_id, cfg.bot_id, cfg.user],
      );
      if (q) {
        const live = await pool.query(
          `SELECT false AS controller FROM torchling_governance.bot_dm d JOIN torchling_governance.public_bot_catalog w ON w.org=d.org AND w.bot=d.bot JOIN public.member m ON m."organizationId"=d.org AND m."userId"=d.member_id JOIN public."user" u ON u.id=d.member_id JOIN public.bots b ON b.id=d.bot AND b."spaceId"=w.space JOIN public.spaces s ON s.id=w.space JOIN public.computers pc ON pc.id=b."computerId" LEFT JOIN torchling_governance.representative_posts p ON p.bot=b.id LEFT JOIN torchling_governance.workspace_requests ar ON ar.id=p.request AND ar.state='approved' AND ar.org=d.org AND ar.result_id=b.id WHERE NOT EXISTS (
              SELECT 1 FROM torchling_governance.task_delegations dispatch WHERE dispatch.engineering_turn=$5 AND dispatch.plan_version IS NOT NULL
              AND (dispatch.decision IS DISTINCT FROM 'admitted' OR dispatch.executor IS DISTINCT FROM b.id OR dispatch.executor_space IS DISTINCT FROM b."spaceId"
                OR NOT EXISTS (SELECT 1 FROM torchling_governance.personal_workspaces h WHERE h.org=d.org AND h.uid=d.member_id AND h.main_bot=dispatch.initiator AND h.space=dispatch.space)
                OR NOT EXISTS (SELECT 1 FROM torchling_governance.workflow_engineering_roles r WHERE r.org=d.org AND r.uid=d.member_id AND r.home=dispatch.space AND r.bot=b.id AND r.role_key=dispatch.role_key AND $7=ANY(r.task_capabilities))))
            AND NOT EXISTS(SELECT 1 FROM torchling_governance.workflow_engineering_jobs j
              WHERE j.request_id=$6 AND NOT EXISTS(SELECT 1 FROM torchling_governance.current_workflow_engineering_jobs live
                WHERE live.request_id=j.request_id AND live.workflow_state='running'))
            AND ($8::text IS NULL OR EXISTS (SELECT 1 FROM torchling_governance.workflow_engineering_roles r
              JOIN torchling_governance.task_role_bindings k ON k.org=r.org AND k.uid=r.uid AND k.bot=r.bot AND k.role_key=r.role_key
              WHERE r.org=d.org AND r.uid=d.member_id AND r.bot=b.id AND r.role_key=$8 AND $7=ANY(r.task_capabilities)
                AND k.space=b."spaceId" AND k.task=d.id::text||':'||($5::bigint)::text))
            AND d.id=$1 AND d.org=$2 AND d.bot=$3 AND d.member_id=$4 AND m.role IN ('member','admin','owner') AND u."deactivatedAt" IS NULL AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND pc.scope='dedicated' AND pc."scopeKey"='bot:'||b.id AND pc."spaceId"=s.id AND (p.recipients IS NULL OR d.member_id=ANY(p.recipients) OR ar.applicant=d.member_id)
            UNION ALL
            SELECT true AS controller FROM torchling_governance.current_workflow_engineering_jobs live
            JOIN torchling_governance.workflow_engineering_jobs j ON j.request_id=live.request_id
            JOIN torchling_governance.engineering_requests job ON job.request_id=j.request_id
            JOIN torchling_governance.bot_dm dm ON dm.id=job.conversation AND dm.bot=job.bot AND dm.org=job.org AND dm.member_id=job.uid
            WHERE live.request_id=$6 AND live.workflow_state='running' AND j.role_key='private/ROLE-015'
             AND job.conversation=$1 AND job.org=$2 AND job.bot=$3 AND job.uid=$4 AND job.turn_seq=$5
             AND job.work_order IS NOT NULL AND $8::text IS NULL AND $7='gateway:add-boundary-test'
             AND NOT EXISTS (SELECT 1 FROM torchling_governance.task_delegations d WHERE d.engineering_turn=job.turn_seq)`,
          [
            q.conversation,
            q.org,
            q.bot,
            q.uid,
            q.turn_seq,
            q.request_id,
            `gateway:${cfg.task_kind}`,
            q.target.direct_role ?? null,
          ],
        );
        const target = q.target;
        const parsed = EngineeringWorkOrder.safeParse(q.work_order);
        const kind = q.work_order === null ? "fix-readme-bom" : "add-boundary-test";
        let final: string | undefined;
        if (
          !live.rowCount ||
          cfg.task_kind !== kind ||
          (kind === "add-boundary-test" && !parsed.success) ||
          target.project_id !== cfg.project_id ||
          target.repository_ref !== cfg.repository_ref ||
          target.branch !== cfg.branch
        )
          final = "本次工程请求的成员资格或目标配置已变更。";
        else final = await engineeringGrantIssue(cfg, parsed.data);
        // Direct and delegated tasks must also survive a fresh grant check after queuing.
        if (!final) {
          const payload = {
            request_id: q.request_id,
            source: {
              platform: "rakazo",
              organization_id: q.org,
              platform_bot_id: q.bot,
              conversation_ref: q.conversation,
            },
            project: { project_id: target.project_id },
            target: { repository_ref: target.repository_ref, branch: target.branch },
            task: engineeringTask(parsed.data),
            delivery: { expected: ["change_ref", "test_report", "commit"] },
          };
          const raw = JSON.stringify(payload),
            stamp = String(Math.floor(Date.now() / 1000));
          const res = await fetch(`${cfg.base_url}/api/v1/tasks`, {
            method: "POST",
            body: raw,
            redirect: "error",
            signal: deadlineSignal(8000, signal),
            headers: {
              authorization: `Bearer ${cfg.connector_bearer}`,
              "content-type": "application/json",
              "idempotency-key": q.request_id,
              "x-ys-timestamp": stamp,
              "x-ys-signature": engineeringSignature(
                cfg.connector_bearer,
                stamp,
                q.request_id,
                raw,
              ),
            },
          });
          if (res.ok) {
            const v = (await res.json()) as {
              task_id: string;
              status: string;
              correlation_id: string;
            };
            if (
              v.correlation_id !== q.request_id ||
              !/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(v.task_id)
            )
              throw Error("Invalid Gateway receipt");
            await pool.query(
              "UPDATE torchling_governance.engineering_requests SET task_id=$2,accepted_at=coalesce(accepted_at,now()),state=CASE WHEN delivery_id IS NULL THEN 'submitted' ELSE state END WHERE request_id=$1 AND (task_id IS NULL OR task_id=$2)",
              [q.request_id, v.task_id],
            );
          } else if ([400, 401, 403, 404, 409, 422].includes(res.status))
            final = `工程网关未受理本次请求（HTTP ${res.status}）。`;
        }
        if (final)
          await pool.query(
            "WITH rejected AS (UPDATE torchling_governance.engineering_requests SET state='rejected' WHERE request_id=$1 AND state='queued' RETURNING turn_seq,conversation) UPDATE torchling_governance.bot_dm_turn t SET answer=$2 FROM rejected r WHERE t.seq=r.turn_seq AND t.conversation=r.conversation",
            [q.request_id, final],
          );
      }
    } catch {
      if (!signal.aborted) log();
    }
    await abortableDelay(2200, signal);
  }
}
