import { type WorkflowDraft, workflowIssues } from "./workflow-drafts.js";

export function launchIssues(d: WorkflowDraft): string[] {
  const issues = workflowIssues(d);
  for (const e of d.edges.filter((e) => e.maxReturns)) {
    if (!/^结果包含：.{1,100}$/u.test(e.condition.trim()))
      issues.push("返工条件请使用「结果包含：关键词」");
    const seen = new Set([e.to]);
    for (const id of seen)
      for (const f of d.edges.filter((f) => !f.maxReturns && f.from === id)) seen.add(f.to);
    if (!seen.has(e.from) || !d.edges.some((f) => f.from === e.from && !f.maxReturns))
      issues.push("返工连线需要返回上游节点，并保留正常出口");
  }
  for (const n of d.nodes) {
    if (n.kind === "CONDITION") {
      const branches = d.edges.filter(
        (e) => e.from === n.id && !e.maxReturns && e.condition.trim(),
      );
      if (branches.some((e) => !/^结果包含：.{1,100}$/u.test(e.condition.trim())))
        issues.push(n.name + "的分支条件请使用「结果包含：关键词」");
    }
    if ((n.kind === "HUMAN_APPROVAL" || n.kind === "QUALITY_CHECK") && !n.criteria.trim())
      issues.push(n.name + "需要填写审核标准");
  }
  return issues;
}
