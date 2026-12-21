import { SectionHeading } from "@rakazo/ui-web";
import type { EvolutionDiffSummary } from "./schemas";

type Governance = Extract<
  EvolutionDiffSummary,
  { kind: "create_ai_org" | "org_charter" | "enterprise_standard" }
>;
type Organization = Extract<Governance, { kind: "create_ai_org" }>;
const columns = "grid min-w-0 gap-3 sm:grid-cols-2";
const panel = "min-w-0 space-y-1 rounded-xl bg-muted p-3 whitespace-pre-wrap";
const categories = { custom: "自建组织", coding: "研发组织", evolution: "进化组织" };
const source = { task: "任务", order: "工作单", cross: "跨组织转入" };

function Member({ member, index }: { member: Organization["leader"]; index: number }) {
  return (
    <li className={panel}>
      <strong>
        {index === 0 ? "首任主 Bot" : "成员 " + index}　{member.botName}
      </strong>
      <p>
        模板名　{member.templateName}（第 {member.templateVersion} 版）
      </p>
      <p>自定义名　{member.customName || "未设置，沿用模板名"}</p>
      <p>岗位　{member.roleName}</p>
      {member.initialDuties && <p>初始职责　{member.initialDuties}</p>}
    </li>
  );
}

function OrganizationView({ d }: { d: Organization }) {
  const flow = d.initialWorkflowBlueprint;
  return (
    <>
      <div className={columns}>
        <section className={panel}>
          <strong>
            {categories[d.orgKind]}　{d.orgName}
          </strong>
          <p>{d.positioning}</p>
        </section>
        <section className={panel}>
          <strong>新增专属空间　{d.dedicatedSpaceName}</strong>
          <p>
            已用空间 {d.usedSpacesBefore} → {d.usedSpacesBefore + 1}，上限 {d.maxSpacesPerMember}
          </p>
        </section>
      </div>
      <section className="space-y-2">
        <SectionHeading variant="title">初始纲领</SectionHeading>
        <p className="max-w-prose whitespace-pre-wrap">{d.charter}</p>
      </section>
      <section className="space-y-2">
        <SectionHeading variant="title">
          首批成员与权限（{d.initialMembers.length + 1} 人）
        </SectionHeading>
        <p>初始关闭成员管理、跨空间通信和每日签到。</p>
        {flow && <p>仅初始化默认流程。下方蓝图供参考，定制流程须另行审查与确认。</p>}
        <ul className={columns}>
          {[d.leader, ...d.initialMembers].map((member, index) => (
            <Member key={member.botName} member={member} index={index} />
          ))}
        </ul>
      </section>
      {flow && (
        <section className="space-y-2">
          <SectionHeading variant="title">参考蓝图　{flow.name}</SectionHeading>
          <p>
            {source[flow.routeSource]} · {flow.purpose}
          </p>
          <p className="max-w-prose">{flow.reviewNotice}</p>
          <ol className={columns}>
            {flow.nodes.map((n, i) => (
              <li key={n.nodeId} className={panel}>
                <strong>
                  {i + 1}. {n.name}　{n.assigneeBotName}
                </strong>
                <p>职责　{n.duty}</p>
                <p>准入　{n.entry}</p>
                <p>交接　{n.handoff}</p>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
const marks = { del: "− 删除", add: "+ 新增", ctx: "保留" };
function Hunks({
  lines,
}: {
  lines: Extract<Governance, { kind: "org_charter" }>["charterDiffHunks"];
}) {
  return lines.length ? (
    <section className="space-y-2">
      <SectionHeading variant="title">逐行变更</SectionHeading>
      {lines.map((h, i) => (
        <div key={String(i) + h.op} className="flex min-w-0 items-start gap-3">
          <span className="shrink-0 rounded-md border bg-muted px-2 py-1 text-label font-medium">
            {marks[h.op]}
          </span>
          <p className="min-w-0 max-w-prose whitespace-pre-wrap">{h.line}</p>
        </div>
      ))}
    </section>
  ) : null;
}

export function GovernanceDiffViews({ diff: d }: { diff: Governance }) {
  if (d.kind === "create_ai_org") return <OrganizationView d={d} />;
  const enabled = (value: boolean | null) =>
    value === null ? "尚未发布" : value ? "启用" : "停用";
  const charter = d.kind === "org_charter";
  return (
    <>
      <section className="space-y-2">
        <SectionHeading variant="title">
          {charter
            ? (d.isDefault ? "默认组织" : "自建组织") + "　" + d.teamName
            : d.title + "　" + (d.mode === "publish" ? "发布新版本" : enabled(d.afterEnabled))}
        </SectionHeading>
        {!charter && <p>适用范围　{d.scope}</p>}
        <p className="max-w-prose whitespace-pre-wrap">调整理由　{d.rationale}</p>
        <p className="max-w-prose">{d.impactNotice}</p>
      </section>
      <div className={columns}>
        <section className={panel}>
          <strong>变更前 · 修订 {d.beforeRevision}</strong>
          <p>
            {charter
              ? d.beforeCharter || "尚无纲领"
              : [d.beforeVersion, enabled(d.beforeEnabled)].join("　")}
          </p>
        </section>
        <section className={panel}>
          <strong>确认后 · 修订 {d.afterRevision}</strong>
          <p>{charter ? d.afterCharter : [d.afterVersion, enabled(d.afterEnabled)].join("　")}</p>
        </section>
      </div>
      <Hunks lines={charter ? d.charterDiffHunks : d.contentDiffHunks} />
      {!charter && (
        <section className="space-y-2">
          <SectionHeading variant="title">规范全文</SectionHeading>
          <p className="max-w-prose whitespace-pre-wrap">{d.fullContentPreview}</p>
        </section>
      )}
    </>
  );
}
