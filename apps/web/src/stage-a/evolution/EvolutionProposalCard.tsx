import { useNow } from "@rakazo/chat-ui/hooks";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { Badge, Button } from "@rakazo/ui-web";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { z } from "zod";
import { Notice } from "../../components/Notice";
import { SpaLink, useSpaNavigate } from "../../components/SpaLink";
import { TorchlingModal } from "../../components/TorchlingModal";
import { createSpaceRpc } from "../../lib/query/rpc";
import type { Directory } from "../../shell-v3/directory";
import { navigationKey, verifyAccess } from "../../shell-v3/navigation-cache";
import type { Roster } from "../../shell-v3/workbench/target";
import type { Audit } from "../live/AuditCard";
import { AuditCard } from "../live/AuditCard";
import { currentGrant } from "../live/transport";
import type { Target } from "./api";
import { bindMetaClick, preview, Refusal, record, scopeKey } from "./api";
import type { SpaceNames } from "./DiffViews";
import { DiffViews, needsExpansion, scopeNames, workflowText } from "./DiffViews";
import { MetaConfirmation } from "./MetaConfirmation";
import type { Historical, Preview, Proposal, Result } from "./schemas";
import { createdOrganization } from "./schemas";

const kinds = {
  workflow: "工作流",
  skill: "技能",
  member_bot: "组织成员",
  position: "岗位六栏",
  create_ai_org: "新建组织",
  org_charter: "调整组织纲领",
  enterprise_standard: "企业规范",
};
export const states = {
  pending: "待确认",
  confirmed: "已确认",
  rejected: "已拒绝",
  expired: "已过期",
  revoked: "已撤权",
  superseded: "已替换",
};
export type Decision = { item: Preview; requestId: string; accept: boolean; expand: boolean };
export type Terminal = Pick<Historical, "state" | "eventId">;
export type Receipt = { item: Preview; requestId: string; result?: Result; terminal?: Terminal };
export type Controls = {
  target: Target;
  deadline: (item: Proposal, serverNow?: string, receivedAt?: number) => number;
  reconcile: (receipt: Receipt, row: Terminal) => void;
  busy: boolean;
  refresh?: () => Promise<void>;
  decide: (input: Decision) => void;
  refused: (error: Refusal, item: Proposal) => void;
  formError?: string;
  reset: () => void;
};
export function localLink(url: string | null) {
  if (!url || /[\s\\]/.test(url)) return;
  const current = url
    .replace(/^\/app\//, "/w/workbench/")
    .replace(/^\/skills(?=[?#]|$)/, "/w/capability/skills")
    .replace(/^\/role-workbench(?=[?#]|$)/, "/w/org/ai-orgs");
  return current.startsWith("/w/") ? current : undefined;
}
export function leaderDestination(
  user: string,
  teamId: string,
  spaceId: string,
  botId: string,
  roster?: Roster,
  directory?: Directory,
) {
  if (
    roster?.uid !== user ||
    directory?.uid !== user ||
    !directory.spaces.some((s) => s.id === spaceId && s.kind === "ai-organization")
  )
    return;
  const team = roster.organizations.find((t) => t.teamId === teamId && t.spaceId === spaceId);
  if (
    !team?.bots.some(
      (b) =>
        b.leader &&
        b.teamId === teamId &&
        b.mode === "organization" &&
        b.botId === botId &&
        b.spaceId === spaceId &&
        !b.assignmentId,
    )
  )
    return;
  return "/w/workbench/" + encodeURIComponent(botId) + "?spaceId=" + encodeURIComponent(spaceId);
}
function OrganizationLinks({
  controls,
  resultRef,
  url,
  readback,
}: {
  controls: Controls;
  resultRef: string | null;
  url: string | null;
  readback?: unknown;
}) {
  const { user } = controls.target;
  const client = useQueryClient();
  const navigate = useSpaNavigate();
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const current = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => current.current?.abort(), []);
  const created = createdOrganization.safeParse(readback).data;
  const team = created?.teamId ?? resultRef?.match(/^ai_org:([\da-f-]{36})$/i)?.[1];
  if (!team) return null;
  async function enter(teamId: string) {
    if (current.current) return;
    const request = new AbortController();
    current.current = request;
    const signal = AbortSignal.any([request.signal, currentGrant()]);
    wait(true);
    fail(false);
    try {
      const route = localLink(url)?.match(/^\/w\/workbench\/([^/?#]+)\?spaceId=([^&#]+)$/);
      const space = created?.spaceId ?? decodeURIComponent(route?.[2] ?? "");
      const bot = created?.leaderBotId ?? decodeURIComponent(route?.[1] ?? "");
      const roster = ["torchling", "workbench", user],
        directory = ["torchling", "directory", user];
      await Promise.all([
        ...[roster, directory].map((queryKey) =>
          client.invalidateQueries({ queryKey, exact: true }, { throwOnError: true }),
        ),
        controls.refresh?.(),
      ]);
      signal.throwIfAborted();
      const href = leaderDestination(
        user,
        teamId,
        space,
        bot,
        client.getQueryData<Roster>(roster),
        client.getQueryData<Directory>(directory),
      );
      if (!href) throw Error("名册暂未更新");
      const snapshot = await createSpaceRpc(space).threads.get({ botId: bot }, { signal });
      signal.throwIfAborted();
      if (
        snapshot.groupId ||
        snapshot.botId !== bot ||
        !snapshot.threadId ||
        (created && snapshot.threadId !== created.leaderThreadId)
      )
        throw Error("主会话不匹配");
      navigate(href);
    } catch {
      if (!signal.aborted) fail(true);
    } finally {
      current.current = null;
      if (!request.signal.aborted) wait(false);
    }
  }
  return (
    <>
      <Button size="lg" disabled={busy} onClick={() => void enter(team)}>
        {busy ? "正在核实名册…" : "进入新组织主 Bot 会话"}
      </Button>
      <SpaLink
        className="inline-block py-2.5 font-medium underline"
        to={"/w/org/ai-orgs?teamId=" + encodeURIComponent(team)}
      >
        在 AI 组织页查看
      </SpaLink>
      {failed && <Notice tone="warning">暂时无法核实新组织主会话，请重试。</Notice>}
    </>
  );
}
function ReadLink({ kind, url }: { kind: Proposal["kind"]; url: string | null }) {
  if (kind === "create_ai_org") return null;
  const href = localLink(url);
  return href ? (
    <SpaLink to={href} className="inline-block py-2.5 font-medium underline underline-offset-4">
      {
        {
          position: "回读下轮岗位预览",
          skill: "查看技能与绑定",
          member_bot: "查看成员关系",
          workflow: "查看工作流版本",
          org_charter: "查看组织纲领",
          enterprise_standard: "查看企业规范",
        }[kind]
      }
    </SpaLink>
  ) : null;
}
export function Readback({
  receipt,
  controls,
  names,
}: {
  receipt: Receipt;
  controls: Controls;
  names?: SpaceNames;
}) {
  const { item, result } = receipt;
  if (!result && receipt.terminal) {
    const state = receipt.terminal.state;
    return (
      <span role="status">
        提案{states[state]}，本次请求归属未核实{state === "confirmed" ? "，生效未核实" : ""}。
      </span>
    );
  }
  if (!result) return <span role="status">提交结果待核对，请只读重查原决定。</span>;
  if ("rejected" in result) return <span role="status">已拒绝，未执行变更。</span>;
  if (result.readbackStatus === "unverified_after_commit")
    return <strong role="status">已提交，生效未核实</strong>;
  if (result.kind === "create_ai_org")
    return (
      <OrganizationLinks
        controls={controls}
        readback={result.readback}
        resultRef={result.resultRef}
        url={result.linkUrl}
      />
    );
  if (result.kind === "org_charter" || result.kind === "enterprise_standard")
    return <ReadLink kind={item.kind} url={result.linkUrl} />;
  const summary = result.readback.summary;
  const snapshot = item.diffSummary;
  const org = { space: controls.target.space, teamName: item.teamName, names };
  return (
    <>
      <span role="status">已提交，回读已验证{result.replayed ? "（原决定）" : ""}</span>
      {result.versionText && <p>{result.versionText}</p>}
      {typeof summary === "string" && snapshot.kind !== "workflow" && snapshot.kind !== "skill" ? (
        <p>{summary}</p>
      ) : (
        snapshot && (
          <p>
            {snapshot.kind === "workflow"
              ? snapshot.workflowName +
                " 第 " +
                snapshot.afterEdition +
                " 版，适用范围　" +
                workflowText(snapshot.routeSourceAfter, org) +
                "。" +
                workflowText(snapshot.inFlightPolicy, org)
              : snapshot.kind === "skill"
                ? snapshot.skillName +
                  "　" +
                  (snapshot.targetBots.map((bot) => bot.botName).join("、") || "未指定挂载对象") +
                  "　可用范围　" +
                  scopeNames(snapshot.scopeAfter, org, snapshot)
                : snapshot.kind === "member_bot"
                  ? snapshot.botName + " 已编入 " + snapshot.targetOrganization.teamName
                  : snapshot.kind === "position"
                    ? snapshot.targetBotName + " 岗位修订 " + snapshot.afterRevision
                    : null}
          </p>
        )
      )}
      <ReadLink kind={item.kind} url={result.linkUrl} />
    </>
  );
}
function remaining(deadline: number, now: number) {
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  return seconds
    ? "还剩 " + Math.floor(seconds / 60) + " 分 " + String(seconds % 60).padStart(2, "0") + " 秒"
    : "已过期，请重新提案";
}
type CardProps = {
  compact?: boolean;
  item: Proposal;
  controls: Controls;
  audit?: Audit;
  receipt?: Receipt;
};
export function detailOptions(target: Target, item: Proposal, readonly: boolean) {
  return {
    queryKey: [
      ...scopeKey(target),
      target.teamId,
      target.leader,
      target.threadId,
      item.id,
      item.diffDigest,
      item.kind,
      readonly ? "record" : "preview",
    ],
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const detail = readonly
        ? await record(target.space, item.id, signal)
        : await preview(target.space, item.id, signal);
      if (
        (detail.scopeKind ?? "ai_org") !== (target.scopeKind ?? "ai_org") ||
        detail.kind !== item.kind ||
        detail.diffDigest !== item.diffDigest ||
        detail.baseRevision !== item.baseRevision ||
        detail.baseDigest !== item.baseDigest
      )
        throw new Refusal(409);
      const d = detail.diffSummary;
      if (
        d.kind === "org_charter" &&
        target.scopeKind !== "personal_home" &&
        d.teamId !== target.teamId
      )
        throw new Refusal(403);
      if (
        d.kind === "member_bot" &&
        (d.targetOrganization.spaceId !== target.space ||
          d.targetOrganization.teamId !== target.teamId)
      )
        throw new Refusal(403);
      return { detail, receivedAt: Date.now() };
    },
  } as const;
}
const dimensions = [
  ["role_fulfillment", "岗位履职"],
  ["goal_attainment", "目标达成"],
  ["task_quality", "任务质量"],
  ["proactivity", "主动性"],
  ["collaboration", "协作能力"],
  ["resource_efficiency", "资源效率"],
] as const;
const scores = z.record(
  z.enum(dimensions.map(([key]) => key)),
  z.number().min(0).max(5).nullable(),
);
const vetoLabels = { compliance: "合规", permission_boundary: "权限边界", security: "安全" };
const evaluationRun = z
  .object({
    proposalId: z.string(),
    runStage: z.enum(["baseline_eval", "regression_verify"]),
    scoresJson: scores,
    baselineScores: scores.nullish(),
    humanWaitExemptApplied: z.boolean(),
    vetoTriggered: z.boolean(),
    vetoReasons: z.array(z.enum(["compliance", "permission_boundary", "security"])),
    costFen: z.int().min(0).max(200),
    verdict: z.enum(["pass", "rejected", "unverified"]),
  })
  .refine((run) =>
    run.vetoTriggered
      ? run.vetoReasons.length > 0 && run.verdict === "rejected"
      : run.vetoReasons.length === 0,
  );

async function latestEvaluation(space: string, proposalId: string, cancel: AbortSignal) {
  const signal = deadlineSignal(30000, AbortSignal.any([cancel, currentGrant()]));
  const params = new URLSearchParams({ proposalId, limit: "1" });
  const response = await fetch(
    `/api/v1/torchling/stage-a/evolution-proposals/eval/summary?${params}`,
    {
      method: "GET",
      headers: { "x-rakazo-space-id": space },
      signal,
      cache: "no-store",
      mode: "same-origin",
      redirect: "error",
    },
  );
  signal.throwIfAborted();
  if (response.status === 404) return null;
  if (response.status === 401) throw new Refusal(401);
  if (response.status === 403) {
    let body: { code?: string };
    try {
      body = await readBoundedJsonResponse(response, 65536, signal);
    } catch {
      signal.throwIfAborted();
      throw new Refusal(403);
    }
    signal.throwIfAborted();
    if (body?.code === "FEATURE_DISABLED") return null;
    throw new Refusal(403);
  }
  if (!response.ok) throw new Refusal(response.status);
  const page = await readBoundedJsonResponse<{ items: { proposalId?: string }[] }>(
    response,
    65536,
    signal,
  );
  signal.throwIfAborted();
  const latest = page.items?.[0];
  if (!latest?.proposalId) return null;
  if (latest.proposalId !== proposalId) throw new Refusal(409);
  return evaluationRun.parse(latest);
}

function EvaluationSummary({ run }: { run: z.infer<typeof evaluationRun> }) {
  const regression = run.runStage === "regression_verify";
  const baseline = regression ? run.baselineScores : null;
  const veto = run.vetoTriggered;
  return (
    <section
      aria-label="六维评价"
      className="min-w-0 shrink-0 space-y-2 rounded-xl border p-3 text-label"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong>
          {regression ? "回归" : "基线"}评价
          {{ pass: "通过", rejected: "未通过", unverified: "待核验" }[run.verdict]}
        </strong>
        <span className="inline-flex items-center gap-1">
          <span
            aria-hidden
            className={`size-2 shrink-0 rounded-full ${veto ? "bg-destructive" : "bg-success"}`}
          />
          {veto
            ? `一票否决（${run.vetoReasons.map((reason) => vetoLabels[reason]).join("、")}）`
            : "合规、权限、安全未触发否决"}
        </span>
        <span className="text-muted-foreground tabular-nums">
          {regression ? "单次回归" : "基线花费"} ¥{(run.costFen / 100).toFixed(2)}
          {regression && "（上限 ¥2.00）"}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
        <span>六维评价（满分 5 分{baseline && "，基线 → 回归"}）</span>
        {run.humanWaitExemptApplied && <Badge variant="outline">等待人类决策，公平免责</Badge>}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
        {dimensions.map(([key, label]) => {
          const exempt =
            run.humanWaitExemptApplied && (key === "goal_attainment" || key === "proactivity");
          const value = exempt ? null : run.scoresJson[key];
          return (
            <div
              key={key}
              className="flex min-w-0 flex-wrap items-center justify-between gap-1 wrap-anywhere"
            >
              <dt>{label}</dt>
              <dd className="tabular-nums">
                {value != null && baseline?.[key] != null && `${baseline[key]} → `}
                {value ?? (exempt ? "免责" : "未测")}
              </dd>
              {value != null && (
                <dd
                  aria-hidden
                  className="h-1 w-full overflow-hidden rounded-full bg-foreground/10"
                >
                  <div
                    className="h-full rounded-full bg-foreground/60"
                    style={{ width: `${value * 20}%` }}
                  />
                </dd>
              )}
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function Review({
  item,
  controls,
  receipt,
  names,
  close,
  opener,
}: CardProps & {
  names?: SpaceNames;
  close: () => void;
  opener: React.RefObject<HTMLButtonElement | null>;
}) {
  const { target, busy, refused } = controls;
  const readonly = item.state !== "pending" || !!receipt;
  const evaluation = useQuery({
    ...verifyAccess,
    queryKey: [
      ...scopeKey(target),
      target.teamId,
      target.leader,
      target.threadId,
      item.id,
      item.diffDigest,
      "eval",
      navigationKey(target.user, target.space),
    ],
    enabled: !busy && !!target.user && !!target.space && target.scopeKind !== "personal_home",
    refetchOnWindowFocus: "always",
    queryFn: ({ signal }) => latestEvaluation(target.space, item.id, signal),
  });
  const run = evaluation.isFetchedAfterMount && evaluation.isSuccess ? evaluation.data : null;
  const query = useQuery({
    ...detailOptions(target, item, readonly),
    enabled: !busy,
  });
  const [approved, choose] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!controls.formError) return;
    choose(false);
    const box = panel.current?.querySelector<HTMLElement>('[role="checkbox"]');
    (box ?? closeRef.current)?.focus();
  }, [controls.formError]);
  const error =
    evaluation.error instanceof Refusal && evaluation.error.denied ? evaluation.error : query.error;
  const terminal =
    error instanceof Refusal && (error.denied || (!readonly && [409, 410].includes(error.status)));
  useEffect(() => {
    if (terminal && error instanceof Refusal) refused(error, item);
  }, [terminal, error, item, refused]);
  const detail = query.isFetchedAfterMount && !query.isError ? query.data?.detail : undefined;
  const plan = detail && "targetUrl" in detail ? detail : undefined;
  const frozen = detail && "decision" in detail ? detail : undefined;
  useEffect(() => {
    if (frozen && receipt && !receipt.result && !receipt.terminal)
      controls.reconcile(receipt, frozen);
    if (plan && query.data) controls.deadline(plan, plan.serverNow, query.data.receivedAt);
  }, [frozen, receipt, controls, plan, query.data]);
  const now = useNow(plan ? 1000 : null);
  const deadline =
    plan && query.data
      ? Math.min(
          controls.deadline(item),
          query.data.receivedAt + Date.parse(plan.expiresAt) - Date.parse(plan.serverNow),
        )
      : Infinity;
  const expired = !!plan && Math.max(now, Date.now()) >= deadline;
  const expansion =
    !!plan &&
    (item.requiresScopeExpansion ||
      plan.requiresScopeExpansion ||
      needsExpansion(plan.diffSummary));
  const reviewMissing = plan?.kind === "workflow" && plan.intentReview?.status !== "pass";
  const disabled = expired || !item.canDecide || !plan?.canDecide || busy || query.isFetching;
  const canConfirm =
    plan?.meta?.remaining !== 0 &&
    (!plan?.meta || now < Date.parse(plan.meta.expiresAt)) &&
    !disabled &&
    !evaluation.isFetching &&
    !evaluation.isError &&
    !run?.vetoTriggered &&
    !reviewMissing &&
    (!expansion || approved);
  function submit(accept: boolean) {
    if (!plan || disabled || (accept && !canConfirm)) return;
    if (Date.now() >= Math.min(deadline, controls.deadline(item))) {
      refused(new Refusal(410), item);
      return;
    }
    const requestId = crypto.randomUUID();
    if (accept) bindMetaClick(requestId, plan.meta?.token);
    controls.decide({
      item: plan,
      requestId,
      accept,
      expand: accept && expansion && approved,
    });
  }
  if (terminal) return null;
  const change = plan?.diffSummary;
  const action =
    change?.kind === "create_ai_org"
      ? "确认创建"
      : change?.kind === "org_charter"
        ? "确认调整"
        : change?.kind === "enterprise_standard"
          ? change.mode === "publish"
            ? "确认发布"
            : change.afterEnabled
              ? "确认启用"
              : "确认停用"
          : "确认生效";
  const unverified =
    receipt?.result &&
    "applied" in receipt.result &&
    receipt.result.readbackStatus === "unverified_after_commit";
  return (
    <TorchlingModal
      size="lg"
      headerTestId="proposal-header"
      title={kinds[item.kind] + (readonly ? "　冻结记录" : "　核对差异")}
      testId="evolution-review"
      closeRef={closeRef}
      panelRef={panel}
      returnFocus={opener}
      busy={busy}
      onClose={() => {
        if (!busy) close();
      }}
      hint={
        controls.formError ? (
          <Notice tone="warning">{controls.formError}</Notice>
        ) : expansion && plan?.canDecide && item.canDecide && !approved ? (
          <span className="block text-foreground">请在正文末尾核准范围</span>
        ) : null
      }
      footer={
        plan && item.canDecide && plan.canDecide && (!expired || busy) ? (
          <>
            <Button size="lg" variant="ghost" onClick={close} disabled={busy}>
              取消
            </Button>
            <Button size="lg" variant="outline" disabled={disabled} onClick={() => submit(false)}>
              拒绝
            </Button>
            <Button
              size="lg"
              className="disabled:bg-muted disabled:text-foreground disabled:opacity-100"
              disabled={!canConfirm}
              onClick={() => submit(true)}
            >
              {busy ? "提交中…" : action}
            </Button>
          </>
        ) : (
          <Button size="lg" variant="outline" onClick={close} disabled={busy}>
            关闭
          </Button>
        )
      }
    >
      <style>{`
        [data-testid="proposal-header"] button { min-width:36px; min-height:36px }
        [data-testid="evolution-review"] :focus-visible { outline:2px solid var(--foreground); outline-offset:2px; transition-property: none }
      `}</style>
      {error ? (
        <Notice tone="warning">
          {readonly ? "暂时无法核对原决定。" : "暂时无法读取提案差异。"}
          <Button
            variant="ghost"
            size="lg"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            重新读取
          </Button>
        </Notice>
      ) : !detail ? (
        <p role="status">正在读取差异…</p>
      ) : (
        <>
          <div className="min-w-0 shrink-0 space-y-1 wrap-anywhere text-body-sm">
            <p className="font-medium">
              {item.teamName}　{item.title}
            </p>
            <p>{detail.summary}</p>
            {frozen && (
              <p>
                {states[frozen.state]}　{frozen.deciderName}{" "}
                {frozen.decidedAt && new Date(frozen.decidedAt).toLocaleString("zh-CN")}
              </p>
            )}
            {frozen?.versionText && <p>{frozen.versionText}</p>}
            {frozen && unverified && <strong>已提交，生效未核实</strong>}
            {frozen &&
              frozen.state === "confirmed" &&
              !unverified &&
              (!receipt || receipt.result) &&
              (frozen.kind === "create_ai_org" ? (
                <OrganizationLinks
                  controls={controls}
                  resultRef={frozen.resultRef}
                  url={frozen.linkUrl}
                />
              ) : (
                <ReadLink kind={item.kind} url={frozen.linkUrl} />
              ))}
          </div>
          {run && <EvaluationSummary run={run} />}
          {evaluation.isError && (
            <Notice tone="warning">
              暂时无法核对评价。
              <Button
                variant="ghost"
                size="sm"
                disabled={evaluation.isFetching}
                onClick={() => void evaluation.refetch()}
              >
                重试读取评价
              </Button>
            </Notice>
          )}
          {reviewMissing && <Notice tone="warning">意图审查尚未通过，请修改后重新提案。</Notice>}
          {expired && <Notice tone="warning">提案已过期，请重新提案。</Notice>}
          {plan?.meta && <MetaConfirmation card={plan.meta} />}
          <DiffViews
            diff={detail.diffSummary}
            org={{ space: target.space, teamName: detail.teamName, names }}
            review={plan?.intentReview}
            approval={
              expansion && plan?.canDecide && item.canDecide
                ? { checked: approved, choose, disabled: !!disabled }
                : undefined
            }
          />
        </>
      )}
    </TorchlingModal>
  );
}

export function EvolutionProposalCard(props: CardProps) {
  const { item, controls, receipt } = props;
  const governance =
    item.kind === "create_ai_org" ||
    item.kind === "org_charter" ||
    item.kind === "enterprise_standard";
  const historical = "eventId" in item ? (item as Historical) : undefined;
  const eventId = receipt?.result?.eventId ?? historical?.eventId;
  const audit =
    props.audit ??
    (governance &&
    eventId &&
    !(
      receipt?.result &&
      "applied" in receipt.result &&
      receipt.result.readbackStatus === "unverified_after_commit"
    ) &&
    (receipt?.result || historical?.decision)
      ? {
          eventId,
          actor: receipt?.result ? "本人" : "负责人",
          at: historical?.decidedAt ?? "",
          target: item.targetLabel,
          change: "evo_" + item.kind,
        }
      : undefined);
  const user = controls.target.user;
  const directory = useQuery<Directory>({
    queryKey: ["torchling", "directory", user],
    queryFn: skipToken,
  });
  const names =
    item.kind === "skill" && directory.isSuccess && directory.data.uid === user
      ? new Map(directory.data.spaces.map((s) => [s.id, s.name]))
      : undefined;
  const [open, show] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const readonly = item.state !== "pending" || !!receipt;
  const now = Math.max(useNow(readonly ? null : 1000), Date.now());
  const deadline = controls.deadline(item);
  const expired = !readonly && deadline <= now;
  const button = (
    <Button
      type="button"
      ref={opener}
      size="lg"
      variant={readonly ? "outline" : "secondary"}
      className="shrink-0 self-center border border-border text-foreground disabled:cursor-not-allowed disabled:border-dashed disabled:bg-muted disabled:text-foreground disabled:opacity-100"
      onClick={() => {
        if (!readonly && Date.now() >= controls.deadline(item)) return;
        controls.reset();
        show(true);
      }}
      disabled={!readonly && (expired || controls.busy)}
    >
      {receipt ? "只读重查" : readonly ? "查看差异" : "核对差异"}
    </Button>
  );
  if (props.compact) {
    return (
      <>
        <article
          data-proposal={item.kind}
          aria-label={item.title}
          className="flex min-w-0 flex-1 items-center gap-3 text-body-sm"
        >
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium" title={item.title}>
              <span className="me-2 text-muted-foreground">待确认 · {kinds[item.kind]}</span>
              {item.title}
            </p>
            <p className="truncate text-label text-muted-foreground" title={item.summary}>
              {remaining(deadline, now)}　{item.summary}
            </p>
          </div>
          {button}
        </article>
        {open && <Review {...props} opener={opener} close={() => show(false)} />}
      </>
    );
  }
  const rejected = receipt?.result
    ? "rejected" in receipt.result
    : (receipt?.terminal?.state ?? item.state) === "rejected";
  return (
    <>
      {audit ? (
        <AuditCard card={audit} rejected={rejected}>
          {receipt && !(governance && rejected) && (
            <Readback receipt={receipt} controls={controls} names={names} />
          )}
          {historical?.state === "confirmed" && item.kind === "create_ai_org" && (
            <OrganizationLinks
              controls={controls}
              resultRef={historical.resultRef}
              url={historical.linkUrl}
            />
          )}
          {button}
        </AuditCard>
      ) : (
        <article
          data-proposal={item.kind}
          aria-label={item.title}
          className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2 rounded-xl bg-muted p-3 wrap-anywhere text-body-sm text-foreground"
        >
          <div className="min-w-0 max-w-prose flex-[1_1_16rem] space-y-1">
            <p className="flex flex-wrap gap-x-3 text-label">
              <span>{item.scopeKind === "personal_home" ? "私人空间治理" : item.teamName}</span>
              <span>{kinds[item.kind]}</span>
              {!receipt && (
                <span className="tabular-nums">
                  {readonly ? states[item.state] : remaining(deadline, now)}
                </span>
              )}
            </p>
            <strong className="block text-body">
              {item.title.includes(item.targetLabel)
                ? item.title
                : item.title + "　" + item.targetLabel}
            </strong>
            {receipt ? (
              <Readback receipt={receipt} controls={controls} names={names} />
            ) : (
              <>
                {"versionText" in item && typeof item.versionText === "string" && (
                  <p>{item.versionText}</p>
                )}
                <p>{item.summary.length > 60 ? item.summary.slice(0, 59) + "…" : item.summary}</p>
              </>
            )}
          </div>
          {button}
        </article>
      )}
      {open && <Review {...props} names={names} opener={opener} close={() => show(false)} />}
    </>
  );
}
