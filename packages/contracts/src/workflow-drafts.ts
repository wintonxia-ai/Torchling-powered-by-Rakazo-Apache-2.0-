import { z } from "zod";
import { EngineeringKind, EngineeringWorkOrder } from "./engineering-work-order.js";

// Only the saved node input may select methods, never text returned by upstream nodes.
export function workflowMethodNames(input:string) {
  return [...new Set(input.split(/\r?\n/).flatMap(line=>{
    const m=/^\s*使用自训技能\s*[:：](.*)$/u.exec(line);
    return m?[m[1]!.trim()]:[];
  }))];
}

// Only standalone declarations opt into machine checks. Other criteria remain human-readable.
export function workflowTableRules(criteria:string) {
  const required:string[]=[],units:[string,string][]=[],products:[string,string,string][]=[];
  let issue:string|null=null;
  for(const line of criteria.split(/\r?\n/)){
    const match=/^\s*(必填列|单位一致|乘积核对)\s*[:：](.*)$/u.exec(line);
    if(!match)continue;
    const rule=match[2]!.trim().replace(/。$/u,"");
    if(match[1]==="必填列"){
      required.push(...rule.split(/[、,，]/u).map(name=>name.trim()));
      continue;
    }
    const names=rule.split(/[=＝×*]/u).map(s=>s.trim());
    const valid=names.every(s=>s.length>0 && !s.includes("|")) && new Set(names).size===names.length;
    const [a,b,c]=names;
    if(match[1]==="单位一致"){
      if(valid && a && b && names.length===2 && /[=＝]/u.test(rule)) units.push([a,b]);
      else issue="请按「单位一致：采购单位=报价单位」填写两个不同的列名。";
    } else if(valid && a && b && c && names.length===3 && /[=＝].+[×*]/u.test(rule)) products.push([a,b,c]);
    else issue="请按「乘积核对：金额=数量×单价」填写三个不同的列名。";
  }
  if(required.some(v=>!v||v.includes("|"))||new Set(required).size!==required.length)
    issue="请核对必填列设置，列名不能为空或重复。";
  const columns=[...new Set([...required,...units.flat(),...products.flat()])];
  return {columns,units,products,issue};
}

const short = z
  .string()
  .max(120)
  .regex(/^[^\u0000]*$/);
const note = z
  .string()
  .max(1500)
  .regex(/^[^\u0000]*$/);
export const workflowNodeNames = {
  START: "开始",
  BOT_TASK: "Bot 任务",
  ENGINEERING_TASK: "OpenHands 工程任务",
  CONDITION: "条件分支",
  PARALLEL_SPLIT: "并行分支",
  JOIN: "汇合",
  HUMAN_APPROVAL: "人工审批",
  QUALITY_CHECK: "质量检查",
  DELIVERABLE: "交付成果",
  END: "结束",
} as const;
export type NodeKind = keyof typeof workflowNodeNames;
const nodeSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(Object.keys(workflowNodeNames) as [NodeKind, ...NodeKind[]]),
  name: short,
  x: z.int().min(0).max(8000),
  y: z.int().min(0).max(8000),
  botId: short,
  role: short,
  assignmentRoleId: short.optional(),
  roleFieldOverrides: z.array(z.enum(["output","criteria"])).max(2).optional(),
  methodPins:z.array(z.strictObject({skillId:z.string().min(1).max(180),name:note,digest:z.string().regex(/^[a-f0-9]{64}$/)})).max(220).optional(),
  nodeTools: z.array(z.enum(["skill_read","read_workflow_input"])).max(2).optional(),
  gatewayKind: EngineeringKind.optional(),
  gatewayTarget: z.strictObject({project: short.min(1), repository: short.min(1), branch: short.min(1)}).optional(),
  input: note,
  output: note,
  criteria: note,
});
export const WorkflowDraftSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    name: short.trim().min(1),
    category: short,
    goal: note.optional(),
    nodes: z.array(nodeSchema).max(80),
    edges: z
      .array(
        z.strictObject({
          from: z.uuid(),
          to: z.uuid(),
          condition: short,
          maxReturns: z.int().min(0).max(100),
        }),
      )
      .max(240),
  })
  .refine((d) => new Set(d.nodes.map((n) => n.id)).size === d.nodes.length, "节点标识重复");
export type WorkflowDraft = z.infer<typeof WorkflowDraftSchema>;
export type DraftNode = WorkflowDraft["nodes"][number];
export type DraftSummary = {
  id: string;
  name: string;
  category: string;
  revision: number;
  updatedAt: string;
};
export const DraftSaveSchema = z.strictObject({
  id: z.uuid(),
  revision: z.int().min(0).max(2147483646),
  definition: WorkflowDraftSchema,
});

// Drafts can be incomplete. Validation describes what must be resolved before the next phase.
export function workflowIssues(d: WorkflowDraft) {
  const issues = new Set<string>();
  const starts = d.nodes.filter((n) => n.kind === "START"),
    ends = d.nodes.filter((n) => n.kind === "END");
  if (starts.length !== 1) issues.add("需要一个开始节点");
  if (!ends.length) issues.add("需要至少一个结束节点");
  const ids = new Set(d.nodes.map((n) => n.id));
  const pairs = new Set<string>();
  for (const e of d.edges) {
    if (!ids.has(e.from) || !ids.has(e.to)) issues.add("连线指向了不存在的节点");
    const pair = e.from + "/" + e.to;
    if (pairs.has(pair)) issues.add("相同节点之间有重复连线");
    pairs.add(pair);
    if (e.maxReturns && !e.condition.trim()) issues.add("返工连线需要填写条件");
  }
  const edges = d.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  // Return edges are evaluated separately after a node delivers its result.
  const forwardEdges = edges.filter((e) => !e.maxReturns);
  function reachable(seeds: DraftNode[], reverse: boolean) {
    const reached = new Set(seeds.map((n) => n.id));
    for (const id of reached) {
      for (const e of forwardEdges) {
        if ((reverse ? e.to : e.from) === id) reached.add(reverse ? e.from : e.to);
      }
    }
    return reached;
  }
  const forward = reachable(starts, false),
    backward = reachable(ends, true);
  const visited = new Set<string>(),
    path = new Set<string>();
  function visit(id: string) {
    if (path.has(id)) {
      issues.add("存在无上限循环，请为返工连线设置次数和退出路径");
      return;
    }
    if (visited.has(id)) return;
    visited.add(id);
    path.add(id);
    for (const e of forwardEdges) if (e.from === id) visit(e.to);
    path.delete(id);
  }
  for (const n of d.nodes) {
    visit(n.id);
    const label = n.name.trim() || workflowNodeNames[n.kind];
    if (!n.name.trim()) issues.add(label + "缺少名称");
    if (!forward.has(n.id)) issues.add(label + "无法从开始节点到达");
    if (!backward.has(n.id)) issues.add(label + "没有通往结束节点的路径");
    const incoming = forwardEdges.filter((e) => e.to === n.id),
      outgoing = forwardEdges.filter((e) => e.from === n.id);
    if (n.kind === "START" && edges.some((e) => e.to === n.id)) issues.add("开始节点不能有入线");
    if (n.kind === "END" && edges.some((e) => e.from === n.id)) issues.add("结束节点不能有出线");
    if (
      n.kind === "BOT_TASK" &&
      (!n.botId || !n.role.trim() || !n.input.trim() || !n.output.trim() || !n.criteria.trim())
    )
      issues.add(label + "需要执行 Bot、岗位、输入、输出和完成标准");
    if (n.kind === "ENGINEERING_TASK" && n.gatewayKind === "add-boundary-test" &&
        !EngineeringWorkOrder.safeParse({objective:n.input, deliverable:n.output, acceptance:n.criteria}).success)
      issues.add(n.name + "需填写工程目标、交付成果和完成标准");
    if (n.kind === "ENGINEERING_TASK" && (!n.botId || (!n.assignmentRoleId?.startsWith("position/") && n.assignmentRoleId!=="private/ROLE-015") || !n.gatewayTarget))
      issues.add(label + "需要选择具备有效任职的工程 Bot 和授权仓库");
    if (n.kind === "BOT_TASK") {
      const ruleIssue=workflowTableRules(n.criteria).issue;
      if(ruleIssue)issues.add(label+" · "+ruleIssue);
      const methods=workflowMethodNames(n.input);
      if(methods.length && !n.nodeTools?.includes("skill_read"))issues.add(label+"指定了自训技能，请勾选「读取本岗位可用技能」");
      if(methods.some(name=>!name))issues.add(label+"请逐行填写自训技能全名");
    }
    if (n.kind === "BOT_TASK" && !n.assignmentRoleId)  issues.add(label + "需要绑定当前 Bot 的有效任职");
    if (
      n.kind === "CONDITION" &&
      (outgoing.length < 2 || outgoing.filter((e) => !e.condition.trim()).length !== 1)
    )
      issues.add(label + "需要条件分支和一条默认路径");
    if (n.kind === "PARALLEL_SPLIT" && outgoing.length < 2) issues.add(label + "需要至少两个分支");
    if (n.kind === "JOIN" && incoming.length < 2) issues.add(label + "需要至少两条汇入路径");
  }
  return [...issues];
}
