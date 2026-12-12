import {randomUUID} from "node:crypto";
import {engineeringTrialConfig} from "@rakazo/adapters";
import {EngineeringWorkOrder, type DraftNode} from "@rakazo/contracts";
import type {Pool} from "@rakazo/db";

type Tx=Pick<Pool,"query">;
type Instance={id:string;org:string;owner_id:string;space_id:string};

export async function queueWorkflowEngineering(tx:Tx, i:Instance, n:DraftNode, attempt:number) {
  const cfg=engineeringTrialConfig(n.gatewayKind), t=n.gatewayTarget;
  if (!cfg || cfg.task_kind !== (n.gatewayKind ?? "fix-readme-bom") || !t || cfg.user!==i.owner_id || cfg.organization_id!==i.org || cfg.bot_id!==n.botId ||
      t.project!==cfg.project_id || t.repository!==cfg.repository_ref || t.branch!==cfg.branch)
    return "工程网关目标授权已变更";
  const eligible=await tx.query("SELECT 1 FROM torchling_governance.workflow_node_engineering_roles WHERE org=$1 AND uid=$2 AND home=$3 AND bot=$4 AND role_key=$5 AND $6=ANY(task_capabilities)",
    [i.org,i.owner_id,i.space_id,n.botId,n.assignmentRoleId,"gateway:"+cfg.task_kind]);
  if (!eligible.rowCount) return "工程 Bot 的任职已失效或不可访问";
  const unresolved=await tx.query(`SELECT 1 FROM torchling_governance.workflow_engineering_jobs j
    JOIN torchling_governance.engineering_requests q USING(request_id)
    WHERE j.instance=$1 AND j.node=$2 AND q.state NOT IN ('rejected','returned')`,[i.id,n.id]);
  if (unresolved.rowCount) return "上次工程任务尚无终态回执，请核对原任务";
  const parsed=EngineeringWorkOrder.safeParse({objective:n.input,deliverable:n.output,acceptance:n.criteria});
  if(cfg.task_kind==="add-boundary-test" && !parsed.success)return "本节点的工程工单缺少目标、交付成果或完成标准";
  const order=cfg.task_kind==="add-boundary-test" ? parsed.data : undefined;
  const id=randomUUID();
  const {rows:[dm]}=await tx.query(`INSERT INTO torchling_governance.bot_dm(org,bot,member_id) VALUES($1,$2,$3)
    ON CONFLICT(org,bot,member_id) DO UPDATE SET member_id=excluded.member_id RETURNING id`,[i.org,n.botId,i.owner_id]);
  const handoff = [order ? "工程目标："+order.objective : "工作流工程任务：修复示例仓库 README 的 BOM", n.output && "交付成果："+n.output, n.criteria && "完成标准："+n.criteria].filter(Boolean).join("\n");
  const {rows:[turn]}=await tx.query(`INSERT INTO torchling_governance.bot_dm_turn(conversation,nonce,prompt,state,answer)
    VALUES($1,$2,$3,'done','等待工程网关回执') RETURNING seq`,[dm.id,id,handoff]);
  await tx.query(`INSERT INTO torchling_governance.engineering_requests(request_id,conversation,turn_seq,org,bot,uid,target,work_order)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,dm.id,turn.seq,i.org,n.botId,i.owner_id,{project_id:t.project,repository_ref:t.repository,branch:t.branch},order??null]);
  await tx.query(`INSERT INTO torchling_governance.workflow_engineering_jobs(instance,node,attempt,request_id,role_key)
    VALUES($1,$2,$3,$4,$5)`,[i.id,n.id,attempt,id,n.assignmentRoleId]);
  return null;
}

type Evidence={kind:string;sha256:string;bytes:number};
export async function workflowEngineeringReceipt(tx:Tx,instance:string) {
  const {rows:[q]}=await tx.query(`SELECT j.node,j.attempt,j.request_id,q.state,q.terminal_status,q.grant_id,q.task_id,
      q.work_order,q.gateway_attempt,q.gateway_attempt_state,q.gateway_engine,q.gateway_trace,q.delivery_id,q.delivery_digest,q.evidence,live.request_id AS authorized
    FROM torchling_governance.workflow_engineering_jobs j JOIN torchling_governance.engineering_requests q USING(request_id)
    JOIN torchling_governance.workflow_node_runs n ON n.instance=j.instance AND n.node=j.node AND n.attempt=j.attempt AND n.state='running'
    LEFT JOIN torchling_governance.current_workflow_engineering_jobs live ON live.request_id=j.request_id
    WHERE j.instance=$1 AND (q.state IN ('rejected','returned') OR live.request_id IS NULL)
    ORDER BY j.node LIMIT 1`,[instance]);
  if (!q) return;
  if (!q.authorized || q.state!=="returned" || q.terminal_status!=="COMPLETED")
    return {node:q.node as string,error:q.authorized?"工程网关未完成任务":"工程节点的授权已失效"};
  const artifacts:Evidence[]=Array.isArray(q.evidence)?q.evidence:[];
  const expectedEngine=q.work_order ? "openhands-native-work-order-model" : "openhands-native-fixed-program";
  const required=q.work_order ? ["change_ref","test_report","commit","model_evidence"] : ["change_ref","test_report","commit"];
  if (!q.gateway_attempt || q.gateway_attempt_state!=="SUCCEEDED" || q.gateway_engine!==expectedEngine || q.gateway_trace!==q.request_id || !q.task_id || !q.delivery_id || !q.grant_id || !q.delivery_digest ||
      !required.every(kind=>artifacts.some(a=>a.kind===kind && a.bytes>0 && /^[a-f0-9]{64}$/.test(a.sha256))))
    return {node:q.node as string,error:"工程回执缺少长期授权、变更、测试或提交证据"};
  return {node:q.node as string,attempt:q.attempt as number,body:JSON.stringify({
    attemptId:q.gateway_attempt,attemptState:q.gateway_attempt_state,engine:q.gateway_engine,traceId:q.gateway_trace,requestId:q.request_id,taskId:q.task_id,deliveryId:q.delivery_id,grantId:q.grant_id,receiptSha256:q.delivery_digest,artifacts,
  })};
}
