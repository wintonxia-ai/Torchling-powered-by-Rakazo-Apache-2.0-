import { Checkbox, FieldLabel, SectionHeading } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { Notice } from "../../components/Notice";
import { GovernanceDiffViews } from "./GovernanceDiffViews";
import type { EvolutionDiffSummary, Intent } from "./schemas";

type Of<K extends EvolutionDiffSummary["kind"]> = Extract<EvolutionDiffSummary, { kind: K }>;
const join = (items: string[]) => items.join("、") || "无";
export type SpaceNames = ReadonlyMap<string, string>;
type Organization = { space: string; teamName: string; names?: SpaceNames };
const uuid = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i;
function organizationName(org?: Organization) {
  const name = org?.teamName.trim();
  return name && !uuid.test(name) ? name : undefined;
}
export function scopeNames(items: string[], org: Organization | undefined, diff: Of<"skill">) {
  const authorizedName = (space: string) => {
    const name = org?.names?.get(space)?.trim();
    return name && !uuid.test(name) ? name : undefined;
  };
  const privateSpace = diff.sourceLabel === "本人私人工作台" ? diff.scopeAfter[0] : undefined;
  // All four rows and readback share the same numbering, independent of display order.
  const others = [...new Set([...diff.scopeBefore, ...diff.scopeAfter, ...diff.addedSpaces])]
    .filter(
      (id) => id !== org?.space && id !== privateSpace && uuid.test(id) && !authorizedName(id),
    )
    .sort();
  return join(
    items.map((space) => {
      if (space === org?.space) return organizationName(org) ?? "当前组织空间";
      if (diff.sourceLabel === "本人私人工作台" && space === diff.scopeAfter[0])
        return diff.sourceLabel;
      return (
        authorizedName(space) ??
        (uuid.test(space) ? `其他已授权空间 ${others.indexOf(space) + 1}` : space)
      );
    }),
  );
}
const workflowLabels = new Map([
  ["enterprise", "企业标准"],
  ["task", "普通任务"],
  ["order", "工作单"],
  ["cross", "跨组织转入"],
  ["default", "默认流程"],
]);
const terms = new RegExp(`\\b(?:${[...workflowLabels.keys()].join("|")})\\b`, "g");
export function workflowText(text: string, org?: Organization) {
  return text
    .replace("cross 仅承接外部转入任务", "跨组织转入仅接收外部任务")
    .replace(terms, (key) => workflowLabels.get(key) ?? key)
    .replaceAll(new RegExp(uuid.source, "gi"), () => organizationName(org) ?? "当前组织");
}
const yes = (value: boolean) => (value ? "开启" : "关闭");
const grid = "grid min-w-0 gap-3 sm:grid-cols-2";
const op = { added: "+ 新增", removed: "- 移除", modified: "变更", unchanged: "未变" };
const effects = {
  mount: "+ 挂载",
  remount: "变更为新版挂载",
  stale_after_upgrade: "- 旧绑定失效",
  unchanged: "未变",
};
function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-2">
      <SectionHeading variant="title">{title}</SectionHeading>
      {children}
    </section>
  );
}
function Pair({ before, after }: { before: ReactNode; after: ReactNode }) {
  return (
    <div className={grid}>
      <div className="min-w-0 whitespace-pre-wrap rounded-lg bg-muted p-3">
        <strong className="mb-1 block text-label">原方案</strong>
        {before || "无"}
      </div>
      <div className="min-w-0 whitespace-pre-wrap rounded-lg bg-muted p-3">
        <strong className="mb-1 block text-label">提案</strong>
        {after || "无"}
      </div>
    </div>
  );
}
function NodeDetail({
  node,
}: {
  node: NonNullable<Of<"workflow">["nodesDiff"][number]["before"]>;
}) {
  return (
    <>
      <p>{node.name}</p>
      <p>责任人 {node.assigneeBotName || "未指定"}</p>
      <p>职责　{node.duty || "未指定"}</p>
      <p>准入　{node.entry || "无"}</p>
      <p>交接　{node.handoff || "无"}</p>
    </>
  );
}
function Workflow({ d, review, org }: { d: Of<"workflow">; review?: Intent; org?: Organization }) {
  return (
    <>
      <Block title={d.workflowName}>
        <p>{d.purpose}</p>
        <Pair
          before={
            d.beforeEdition === null ? (
              "新建，无旧版"
            ) : (
              <>
                第 {d.beforeEdition} 版　{yes(!!d.enabledBefore)}
                <p>适用范围　{workflowText(d.routeSourceBefore || "无", org)}</p>
              </>
            )
          }
          after={
            <>
              第 {d.afterEdition} 版　{yes(d.enabledAfter)}
              <p>适用范围　{workflowText(d.routeSourceAfter, org)}</p>
            </>
          }
        />
        <p>
          在途 {d.inFlightCount} 项　{workflowText(d.inFlightPolicy, org)}
        </p>
      </Block>
      {review && (
        <Block
          title={
            "意图审查　" + { pass: "通过", revise: "须修改", conflict: "有冲突" }[review.status]
          }
        >
          <p>依据　{workflowText(join(review.basisRefs), org)}</p>
          <p>结论　{join(review.findings)}</p>
          <p>约束　{join(review.constraints)}</p>
          {review.responsible && <p>负责人　{workflowText(review.responsible, org)}</p>}
        </Block>
      )}
      <Block title={"流程节点（" + d.nodesDiff.length + "）"}>
        {d.nodesDiff.map((node, i) => (
          <div className="space-y-2 border-t py-3" key={node.nodeId}>
            <strong>
              {i + 1}　{op[node.op]}　{node.name}
            </strong>
            {node.op === "modified" && node.before ? (
              <Pair before={<NodeDetail node={node.before} />} after={<NodeDetail node={node} />} />
            ) : (
              <NodeDetail node={node} />
            )}
          </div>
        ))}
      </Block>
    </>
  );
}
type Approval = { checked: boolean; choose: (checked: boolean) => void; disabled: boolean };
export function needsExpansion(d: EvolutionDiffSummary) {
  return (
    d.kind === "skill" &&
    (d.requiresScopeExpansion ||
      d.addedSpaces.length > 0 ||
      d.scopeAfter.some((item) => !d.scopeBefore.includes(item)))
  );
}
function Skill({ d, approval, org }: { d: Of<"skill">; approval?: Approval; org?: Organization }) {
  const added = [
    ...new Set([...d.addedSpaces, ...d.scopeAfter.filter((item) => !d.scopeBefore.includes(item))]),
  ];
  const removed = d.scopeBefore.filter((item) => !d.scopeAfter.includes(item));
  return (
    <>
      <Block title={d.skillName}>
        <p>来源　{d.sourceLabel}　SHA-256</p>
        <Pair
          before={
            d.beforeDigest ? <code className="break-all">{d.beforeDigest}</code> : "新建，无旧版"
          }
          after={<code className="break-all">{d.afterDigest}</code>}
        />
      </Block>
      <Block title="正文变更">
        <div className="rounded-lg bg-muted p-3 font-mono text-body-sm">
          {d.bodyDiffHunks.map(({ op, line }, i) => (
            <div
              key={i}
              className="grid grid-cols-[1.5rem_minmax(0,1fr)] whitespace-pre-wrap break-all"
            >
              <strong>{op === "add" ? "+" : op === "del" ? "-" : " "}</strong>
              <span>{line || " "}</span>
            </div>
          ))}
        </div>
        <details>
          <summary className="cursor-pointer font-medium">提案全文</summary>
          <p className="mt-2 whitespace-pre-wrap break-all">{d.fullBodyPreview}</p>
        </details>
      </Block>
      <Block title="可用范围">
        <Pair before={scopeNames(d.scopeBefore, org, d)} after={scopeNames(d.scopeAfter, org, d)} />
        <p>+ 新增　{scopeNames(added, org, d)}</p>
        <p>- 移除　{scopeNames(removed, org, d)}</p>
      </Block>
      <Block title="挂载影响">
        {d.mode === "upgrade" && !d.remount && (
          <Notice tone="warning">
            本次不重挂。仍绑定旧摘要的 Bot 将无法使用此技能，需重新挂载。
          </Notice>
        )}
        {d.targetBots.length === 0 && <p>未指定挂载对象</p>}
        <div className={grid}>
          {d.targetBots.map((bot) => (
            <div key={bot.botId} className="min-w-0 border-t pt-2">
              <strong>
                {bot.botName}　{effects[bot.effect]}
              </strong>
              {bot.currentDigest && (
                <p>
                  当前摘要　<code className="break-all">{bot.currentDigest}</code>
                </p>
              )}
            </div>
          ))}
        </div>
        {approval && (
          <FieldLabel className="flex items-center gap-3 py-2 text-foreground">
            <Checkbox
              className="border-foreground after:inset-x-0"
              checked={approval.checked}
              disabled={approval.disabled}
              onCheckedChange={(v) => approval.choose(v)}
            />
            我单独核准扩大技能可用范围
          </FieldLabel>
        )}
      </Block>
    </>
  );
}
function Member({ d }: { d: Of<"member_bot"> }) {
  const org = d.targetOrganization,
    cost = d.modelCostBoundary,
    q = cost.quotaPolicy;
  const cap = (amount: string | null) =>
    amount === null ? "未单列" : amount + " 微单位 " + q.currency;
  return (
    <>
      <Block title={(d.mode === "add" ? "+ 新建并编入 " : "+ 编入已有 Bot ") + d.botName}>
        <p>
          {org.teamName}
          <span className="ms-3">当前 {org.currentMemberCount} 人</span>
          <span className="ms-3">成员修订 {org.memberRevision}</span>
        </p>
        <p>
          模板　{d.templateName} 第 {d.templateVersion} 版
        </p>
        <p>岗位　{d.roleName}</p>
        <p>职责　{d.initialDuties}</p>
        {d.existingPositionSummary && <p>原岗位　{d.existingPositionSummary}</p>}
      </Block>
      <Block title="实际权限">
        <p>数据范围　{d.dataAccessScope}</p>
        <p>工具　{join(d.actualTools)}</p>
        <div className={grid}>
          <p>成员管理　{yes(d.flags.fleetManagement)}</p>
          <p>跨空间通信　{yes(d.flags.crossSpaceCommunication)}</p>
          <p>每日签到　{yes(d.flags.dailyCheckIns)}</p>
        </div>
      </Block>
      <Block title={q.mode === "inherited_org_limits" ? "费用继承组织限额" : "费用按单独限额执行"}>
        <p>归属　{cost.orgName}</p>
        <p>付款方　{cost.payer}</p>
        <p>模型策略　{cost.modelPolicy}</p>
        <p>{q.summaryText}</p>
        <div className={grid}>
          <p>单项　{cap(q.rootCostMicrosCap)}</p>
          <p>
            用量上限　{q.tokensCap ?? "未单列"} {q.tokensCap !== null && "Tokens"}
          </p>
          <p>付款方每日　{cap(q.payerDayCostMicrosCap)}</p>
          <p>付款方每月　{cap(q.payerMonthCostMicrosCap)}</p>
        </div>
      </Block>
      <p>重复确认只建立一次成员关系。拒绝不会创建 Bot 或留下成员关系。</p>
    </>
  );
}
function Position({ d }: { d: Of<"position"> }) {
  return (
    <>
      <Block
        title={
          d.targetBotName +
          "　" +
          (d.membershipKind === "native" ? "组织原生成员" : "外链成员") +
          (d.isLeader ? "　负责人" : "")
        }
      >
        <p>优化依据　{d.rationale}</p>
        <p>
          修订 {d.beforeRevision} → {d.afterRevision}　{d.totalLength} / {d.maxLength} 字
        </p>
      </Block>
      {[...d.sixFieldsDiff]
        .sort((a, b) => a.index - b.index)
        .map((f) => (
          <Block
            key={f.index}
            title={
              f.index +
              "　" +
              f.label +
              (f.index === 5 ? "　只读联动" : f.readonly ? "　只读" : "") +
              "　" +
              (f.changed ? "变更" : "未变")
            }
          >
            <Pair before={f.before} after={f.after} />
          </Block>
        ))}
    </>
  );
}
export function DiffViews({
  diff,
  org,
  review,
  approval,
}: {
  diff: EvolutionDiffSummary;
  org?: Organization;
  review?: Intent;
  approval?: Approval;
}) {
  return (
    <div
      className="min-w-0 shrink-0 space-y-5 wrap-anywhere text-body text-foreground"
      data-evolution-diff={diff.kind}
    >
      {(diff.kind === "create_ai_org" ||
        diff.kind === "org_charter" ||
        diff.kind === "enterprise_standard") && <GovernanceDiffViews diff={diff} />}
      {diff.kind === "workflow" && <Workflow d={diff} review={review} org={org} />}
      {diff.kind === "skill" && <Skill d={diff} approval={approval} org={org} />}
      {diff.kind === "member_bot" && <Member d={diff} />}
      {diff.kind === "position" && <Position d={diff} />}
    </div>
  );
}
