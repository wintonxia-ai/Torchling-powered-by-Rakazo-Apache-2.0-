import { Badge, SectionHeading } from "@rakazo/ui-web";
import { Notice } from "../../components/Notice";
import type { Instance } from "../torchling/org/studio";
import { useSummary } from "../torchling/workflows/internal-gov";
import type { Workflow } from "../torchling/workflows/internal-gov/data";

export function WorkflowSteps({
  flow,
  botId,
}: {
  flow: Pick<Workflow, "version" | "enabled" | "name" | "nodes">;
  botId: string;
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SectionHeading>{flow.name}</SectionHeading>
        <Badge variant="outline">{flow.enabled ? "已启用" : "已停用"}</Badge>
        <span className="text-muted-foreground">v{flow.version}</span>
      </div>
      <ol className="list-decimal space-y-3 ps-5">
        {flow.nodes.map((step) => (
          <li key={step.nodeId}>
            <strong>{step.name}</strong>
            {step.assigneeBotId === botId && (
              <Badge variant="secondary" className="ms-2 text-action-fill">
                本 Bot 负责环节
              </Badge>
            )}
            {step.duty && <p className="text-body-sm text-muted-foreground">{step.duty}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}
export function WorkflowReference({ teamId, botId }: { teamId: string; botId: string }) {
  const query = useSummary(teamId);
  if (query.isError || (query.data && query.data.teamId !== teamId))
    return <Notice tone="error">无法核实组织工作流。</Notice>;
  if (!query.data) return <p role="status">正在读取组织流程…</p>;
  return query.data.workflows.length ? (
    query.data.workflows.map((flow) => (
      <WorkflowSteps key={flow.workflowId} flow={flow} botId={botId} />
    ))
  ) : (
    <p>未绑定多岗协作流程</p>
  );
}
export function ProjectWorkflows({
  profile,
}: {
  profile: NonNullable<Instance["projectProfile"]>;
}) {
  return (
    <>
      <p>已启用 {profile.routines} 条定时工作流</p>
      {profile.workflows.length ? (
        <ul>
          {profile.workflows.map((flow) => (
            <li key={flow.id}>已关联发布版本 v{flow.revision}</li>
          ))}
        </ul>
      ) : (
        <p>未绑定多岗协作流程</p>
      )}
    </>
  );
}
