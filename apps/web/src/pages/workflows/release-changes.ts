import type { DraftNode, WorkflowDraft } from "@rakazo/contracts";
import { workflowNodeNames } from "@rakazo/contracts";

const nodeFields = [
  ["kind", "类型"],
  ["name", "名称"],
  ["botId", "执行 Bot"],
  ["role", "岗位"],
  ["assignmentRoleId", "岗位绑定"],
  ["gatewayKind", "工程任务类型"],
  ["input", "输入"],
  ["output", "交付物"],
  ["criteria", "完成标准"],
] as const;

export function releaseChanges(before: WorkflowDraft, after: WorkflowDraft) {
  const changes: string[] = [];
  function changed(label: string, oldValue: string, newValue: string) {
    if (oldValue !== newValue) changes.push(`${label}：${oldValue || "空"} → ${newValue || "空"}`);
  }
  changed("流程名称", before.name, after.name);
  changed("协作目标与验收要求", before.goal ?? "", after.goal ?? "");
  changed("分类", before.category, after.category);
  const oldNodes = new Map(before.nodes.map((n) => [n.id, n]));
  const newNodes = new Map(after.nodes.map((n) => [n.id, n]));
  const name = (n: DraftNode) => n.name || workflowNodeNames[n.kind];
  for (const n of before.nodes) if (!newNodes.has(n.id)) changes.push(`移除节点：${name(n)}`);
  for (const n of after.nodes) {
    const old = oldNodes.get(n.id);
    if (!old) {
      changes.push(`新增节点：${name(n)}（${workflowNodeNames[n.kind]}）`);
      continue;
    }
    for (const [key, label] of nodeFields) {
      const value = (node: DraftNode) =>
        key === "kind" ? workflowNodeNames[node.kind] : (node[key] ?? "");
      changed(`${name(n)}的${label}`, value(old), value(n));
    }
    changed(
      `${name(n)}的节点工具`,
      (old.nodeTools ?? []).join("、"),
      (n.nodeTools ?? []).join("、"),
    );
    for (const key of ["project", "repository", "branch"] as const)
      changed(
        `${name(n)}的${{ project: "网关项目", repository: "仓库", branch: "分支" }[key]}`,
        old.gatewayTarget?.[key] ?? "",
        n.gatewayTarget?.[key] ?? "",
      );
    if (n.x !== old.x || n.y !== old.y) changes.push(`移动节点：${name(n)}`);
  }

  const pair = (e: WorkflowDraft["edges"][number]) => `${e.from}/${e.to}`;
  const oldEdges = new Map(before.edges.map((e) => [pair(e), e]));
  const newEdges = new Map(after.edges.map((e) => [pair(e), e]));
  function path(e: WorkflowDraft["edges"][number], nodes: Map<string, DraftNode>) {
    const from = nodes.get(e.from),
      to = nodes.get(e.to);
    return `${from ? name(from) : e.from} → ${to ? name(to) : e.to}`;
  }
  for (const [key, e] of oldEdges)
    if (!newEdges.has(key)) changes.push(`移除连线：${path(e, oldNodes)}`);
  for (const [key, e] of newEdges) {
    const old = oldEdges.get(key);
    const label = path(e, newNodes);
    if (!old) {
      changes.push(`新增连线：${label}${e.condition ? `（${e.condition}）` : ""}`);
      continue;
    }
    changed(`${label}的条件`, old.condition, e.condition);
    changed(`${label}的返工上限`, String(old.maxReturns), String(e.maxReturns));
  }
  return changes;
}
