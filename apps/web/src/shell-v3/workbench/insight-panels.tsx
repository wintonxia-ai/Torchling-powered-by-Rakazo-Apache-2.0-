import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { BotAvatarSet } from "@rakazo/contracts";
import { BotAvatar, Button, Input, SectionHeading } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ChevronDown, Clock3, History, RotateCcw, SquareMinus } from "lucide-react";
import type { ReactNode } from "react";
import { useLayoutEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { TorchlingModal } from "../../components/TorchlingModal";
import { useReplyProfile } from "../../lib/models/reply-model";
import { useSave } from "../../lib/query/query";
import type { PublicGuide } from "../../pages/shell/chat/PublicBotGuide";
import type { Turn } from "../../pages/shell/chat/private-chat/history";
import { Timestamp } from "../../pages/torchling/ConversationPanel";
import type { HistoryAction } from "../../pages/torchling/history-jump";
import { historyAction } from "../../pages/torchling/history-jump";
import { finishCleanTopicReset, openCleanTopic } from "./clean-topic";
import {
  extractPublicBotSkills,
  formatPublicModelPolicy,
  PublicBotHistoryList,
  PublicBotReadOnlyCards,
  usePublicBotComposerSkills,
} from "./public-bot-details";
import { previewText } from "./service-previews";
import { AccessLost, readWorkbench } from "./target";
import type { Focus } from "./use-insight";
import { revokeInsight, route, useInsight } from "./use-insight";

type Topic = {
  id: string;
  at: string;
  count: number;
  title: string;
  summary: string;
  points: string[];
  revision: number;
  state: "active" | "excluded" | "compressed" | "manual";
};
type Actor = { id: string; name: string; color: string; avatarSet: BotAvatarSet; label: string };
type WorkLink = {
  id: string;
  spaceId: string;
  run: string;
  task: string;
  revision: number;
  title: string;
  state: string;
  label: string | null;
  node_state: string | null;
  node: string | null;
  mine: boolean;
  at: string;
};
function Trace({ link }: { link: WorkLink }) {
  const status =
    link.state === "pending_review"
      ? "待验收"
      : link.state === "approved"
        ? "已验收"
        : link.state === "returned"
          ? "已退回"
          : "执行中";
  return (
    <div className="space-y-1 rounded-lg bg-muted/70 p-2 text-label">
      <Link
        className="block space-y-1 rounded hover:bg-muted"
        data-work-id={link.id}
        to={"/w/tasks?" + new URLSearchParams({ spaceId: link.spaceId, workId: link.id })}
      >
        <strong className="text-tone-jade">{previewText(link.title)}</strong>
        <p>
          工作单第 {link.revision} 版　 {status}
          {link.mine ? "　去验收" : ""}
        </p>
        {link.label && (
          <p>
            流程节点　{link.label}　{" "}
            {link.node_state === "waiting"
              ? "等待确认"
              : link.node_state === "running"
                ? "执行中"
                : "失败"}
          </p>
        )}
      </Link>
      <details className="text-caption text-muted-foreground">
        <summary className="cursor-pointer">运行详情</summary>运行 {link.run.slice(-8)}　任务{" "}
        {link.task.slice(-8)}
      </details>
    </div>
  );
}
type Exchange = {
  link?: WorkLink;
  returnedAt?: string;
  receiptId?: string;
  id: string;
  from: Actor;
  to: Actor;
  prompt: string;
  reply: string | null;
  kind: string;
  at: string;
  elapsed: number | null;
  state: string;
};
type Anchor = { id: string; title: string };
type Slice = {
  system: number;
  constraints?: number | null;
  dynamicSkills?: number | null;
  memory: number;
  tools: number | null;
  history: number;
};
type Boundary = {
  generation: number;
  startSeq: number;
  nextMessageSeq: number;
  previous?: { id: string; prompt: string; answer: string }[];
};
type Runtime = {
  boundary?: Boundary;
  conversationId?: string;
  archivedMessageIds?: string[];
  name: string;
  label: string;
  owned: boolean;

  persona: string | null;
  positionRevision?: number;
  roles: {
    name: string;
    revision?: number;
    positionRevision?: number;
    fields: (string | null)[];
  }[];
  rules: { source: string; version: string }[];
  active: { text: string; scope: string; source: string; revision: number }[];
  excluded: number;
  archive: { path: string; revision: number }[];
  goals: Anchor[];
  tasks: Anchor[];
  nodes: { label: string; state: string }[];
  topics: Topic[];
  links?: WorkLink[];
  rolling?: { digest: string; chars: number; covered: string[] };
  audit: Slice & {
    source: "actual" | "partial" | "prepared";
    at?: string;
    model: string | null;
    operation?: string;
    receipt?: "received" | "missing";
    evidence?: {
      digest: string;
      systemChars: number;
      promptChars: number;
      history: { chars: number; role: string }[];
      included: { ref: string; scope: string; revision: number; chars: number }[];
      filtered: { ref: string; scope: string; revision: number; reason: string }[];
      archived: number;
      excluded: number;
      limits: { version: string; ref: string; source: number; sent: number; clipped: number }[];
    };
    planned?: Slice;
    usage?: {
      inputTokens: number | null;
      outputTokens: number | null;
      totalTokens: number | null;
      cacheReadTokens: number | null;
      cacheWriteTokens: number | null;
      reasoningTokens: number | null;
    };
  };
};
function TopicCard({
  item,
  focus,
  conversation,
  onJump,
}: {
  item: Topic;
  focus: Focus;
  conversation: string;
  onJump?: () => void;
}) {
  const client = useQueryClient();
  const [confirm, ask] = useState(false);
  const removed = item.state === "excluded";
  const action: HistoryAction = {
    uid: focus.uid,
    channel: focus.service ? "service" : focus.assignment ? "supervision" : "thread",
    conversation,
    bot: focus.bot,
    id: item.id,
  };
  const prefix = ["torchling", "insights", focus.uid, focus.bot];
  const save = useSave<boolean, string[] | undefined>({
    save: async (purge) => {
      const result = await readWorkbench<{
        uid: string;
        data: { saved: boolean; removed?: string[] };
      }>(focus.uid, route(focus, "context"), undefined, {
        id: item.id,
        revision: item.revision,
        excluded: purge || !removed,
        ...(purge ? { purge: true } : {}),
      }).catch((e: unknown) => {
        if (e instanceof AccessLost) revokeInsight(focus);
        throw e;
      });
      if (!result.data.saved) throw Error("主题已更新");
      return result.data.removed;
    },
    onSaved: (ids) => {
      ask(false);
      if (ids) {
        historyAction({ ...action, removed: ids });
        void client.cancelQueries({ queryKey: prefix });
        client.setQueriesData<{ data: Runtime }>(
          { queryKey: [...prefix, route(focus, "context")] },
          (previous) =>
            previous?.data.conversationId === conversation
              ? {
                  ...previous,
                  data: {
                    ...previous.data,
                    topics: previous.data.topics.filter((t) => t.id !== item.id),
                    archivedMessageIds: [...(previous.data.archivedMessageIds ?? []), ...ids],
                  },
                }
              : previous,
        );
        void client.invalidateQueries({ queryKey: ["torchling", "workbench", focus.uid] });
        for (const name of ["search", "service-previews", "chat-files"])
          void client.resetQueries({ queryKey: ["torchling", name, focus.uid] });
      }
      void client.invalidateQueries({ queryKey: prefix });
    },
    onFailed: () => {
      ask(false);
      void client.invalidateQueries({ queryKey: prefix });
    },
    failed: "主题状态已变化，请刷新后重试",
  });
  return (
    <article
      data-topic-state={item.state}
      data-table-preview="展开表格"
      className={`relative mb-3 rounded-xl border p-3 before:absolute before:top-5 before:-start-4 before:size-2 before:rounded-full ${removed ? "bg-muted/40 text-muted-foreground before:bg-muted-foreground" : item.state === "active" ? "bg-card before:bg-tone-jade" : "bg-card/70 before:bg-tone-gold"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-1 text-caption text-muted-foreground">
        <Timestamp date={item.at} />
        <span>{item.count} 条</span>
        <span
          className={`rounded-full px-1.5 py-0.5 ${removed ? "bg-muted" : item.state === "active" ? "bg-tone-jade/10 text-tone-jade" : "bg-tone-gold/10 text-tone-gold"}`}
        >
          {removed
            ? "已从上下文排除"
            : item.state === "active"
              ? "活跃上下文"
              : item.state === "manual"
                ? "主动已压缩"
                : "默认已压缩"}
        </span>
      </div>
      <details className="group peer mt-2">
        <summary className="list-none cursor-pointer">
          <span className="flex items-start gap-1">
            <strong className="min-w-0 flex-1 text-body-sm">{item.title || "会话记录"}</strong>
            <ChevronDown className="mt-0.5 size-4 shrink-0 group-open:rotate-180" />
          </span>
        </summary>
        {item.points.map((text, i) => (
          <div
            key={i === 0 ? "question" : "answer"}
            className="mt-2 whitespace-pre-wrap border-s-2 ps-2 text-label"
          >
            <ChatMarkdown>{text}</ChatMarkdown>
          </div>
        ))}
      </details>
      <div className="mt-1 line-clamp-2 text-label text-muted-foreground has-[.rk-table-card]:line-clamp-none peer-open:hidden!">
        <ChatMarkdown>{item.summary}</ChatMarkdown>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-end gap-1">
        <Button
          size="xs"
          variant="ghost"
          className="me-auto text-tone-jade"
          disabled={save.pending}
          onClick={() => {
            historyAction(action);
            onJump?.();
          }}
        >
          跳转到对话
        </Button>
        <Button
          size="xs"
          variant="ghost"
          className="text-muted-foreground"
          disabled={save.pending}
          onClick={() => save.run(false)}
        >
          {removed ? <RotateCcw /> : <SquareMinus />}
          {removed ? "恢复" : "从上下文移除"}
        </Button>
        {removed && (
          <Button size="xs" variant="destructive" disabled={save.pending} onClick={() => ask(true)}>
            彻底删除
          </Button>
        )}
      </div>
      {confirm && removed && (
        <ConfirmDialog
          title="彻底删除这个主题？"
          description="相关消息会从对话、搜索和上下文中移除，无法恢复。审计记录将保留。"
          confirmLabel="确认删除"
          busy={save.pending}
          onCancel={() => ask(false)}
          onConfirm={() => save.run(true)}
        />
      )}
    </article>
  );
}
const positionLabels = [
  "岗位定位",
  "核心职责",
  "边界与禁区",
  "交付与验收标准",
  "必备技能索引",
  "负责人补充口径",
];
function WorkMode({ focus, space, owned }: { focus: Focus; space: string; owned: boolean }) {
  const mode = useQuery({
    queryKey: ["workbench-mode", focus.uid, space, focus.bot],
    enabled: !!owned,
    retry: false,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/v1/torchling/stage-a/modes/" + encodeURIComponent(focus.bot), {
        headers: { "x-rakazo-space-id": space },
        signal,
        cache: "no-store",
      });
      if (!res.ok) throw Error("工作模式暂不可用");
      const { mode } = (await res.json()) as {
        mode: {
          value: Record<string, number>;
          presets: { dims: Record<string, number>; name: string }[];
        };
      };
      return (
        mode.presets.find((p) => Object.entries(p.dims).every(([k, v]) => mode.value[k] === v))
          ?.name ?? "自定义"
      );
    },
  });
  return (
    <p>
      当前工作模式　{!owned ? "仅本人可见" : mode.isError ? "暂不可用" : (mode.data ?? "读取中…")}
    </p>
  );
}
function revisionLabel(data: Runtime, role: Runtime["roles"][number]) {
  const revision =
    role.revision ??
    role.positionRevision ??
    (data.roles.length === 1 ? data.positionRevision : undefined);
  return typeof revision === "number" ? <span className="ms-2">修订 {revision}</span> : null;
}
export function CognitiveSummary({
  data,
  space,
  focus,
}: {
  data: Runtime;
  space: string;
  focus: Focus;
}) {
  const { audit } = data;
  const counts = audit.planned ?? audit;
  const usage = audit.usage;
  return (
    <details className="rounded-xl border bg-card/85 p-3" data-testid="cognition">
      <summary className="cursor-pointer text-body-sm font-semibold">
        生效认知与规范概览
        <span className="mt-1 block text-label font-normal text-muted-foreground">
          {data.label}　{data.active.length} 条认知　排除 {data.excluded} 版
        </span>
        <span className="mt-1 block text-label font-normal text-tone-jade">
          {audit.model || "自动路由"}
          {usage?.totalTokens ? "　" + usage.totalTokens.toLocaleString() + " Tokens" : ""}
        </span>
      </summary>
      <div className="mt-3 space-y-3 divide-y text-label">
        <section className="space-y-1 pb-3">
          <SectionHeading variant="label">Bot 基础身份</SectionHeading>
          <p className="font-medium">
            {data.name} <span className="text-muted-foreground">{data.label}</span>
          </p>
          {data.persona && <p className="whitespace-pre-wrap">{data.persona}</p>}
        </section>
        <section className="space-y-2 pb-3">
          <SectionHeading variant="label">当前激活岗位</SectionHeading>
          {data.roles.length === 0 && <p>暂无可见岗位</p>}
          {data.roles.map((role, i) => (
            <details key={role.name + i}>
              <summary className="cursor-pointer text-foreground">
                {role.name}
                <span className="ms-2">第 3 层六栏要点</span>
                {revisionLabel(data, role)}
              </summary>
              <dl className="mt-2 space-y-2">
                {positionLabels.map((name, n) => (
                  <div key={name}>
                    <dt className="font-medium">
                      {name}
                      {n === 4 && <span className="ms-2">只读联动</span>}
                    </dt>
                    <dd className="mt-0.5 whitespace-pre-wrap wrap-anywhere text-foreground">
                      {role.fields[n] || "暂无可见内容"}
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          ))}
        </section>
        <section className="space-y-1 pb-3">
          <SectionHeading variant="label">性格与调度策略</SectionHeading>
          <WorkMode owned={data.owned} focus={focus} space={space} />
          <p className="text-muted-foreground">性格走后台调度控制，不占对话提示词</p>
        </section>
        <section className="space-y-1 pb-3">
          <SectionHeading variant="label">治理依据</SectionHeading>
          <p>日常对话不全文注入，仅在建单/目标/工作流意图审查时转化为任务约束</p>
          {data.rules.length === 0 && <p>暂无现行版本</p>}
          {data.rules.map((r) => (
            <p key={r.source} className="text-tone-jade">
              {r.source}　版本 {r.version}
            </p>
          ))}
        </section>
        <section className="space-y-2 pb-3">
          <SectionHeading variant="label">有效记忆与空间知识</SectionHeading>
          {!data.active.length && <p className="text-muted-foreground">暂无可见的现行记忆</p>}
          {data.active.map((m) => (
            <div key={m.scope + m.source}>
              <p className="mb-0.5 text-caption text-tone-jade">
                {m.scope === "bot" ? "长期记忆" : "空间知识"}　生效中
              </p>
              <ChatMarkdown>{m.text}</ChatMarkdown>
              <p className="text-caption text-muted-foreground">
                {m.source}　第 {m.revision} 版
              </p>
            </div>
          ))}
          {data.excluded > 0 && (
            <details>
              <summary className="cursor-pointer text-muted-foreground">
                已归档 {data.excluded} 版，不再注入
              </summary>
              {data.archive.map((a) => (
                <p key={a.path + a.revision}>
                  {a.path}　第 {a.revision} 版
                </p>
              ))}
            </details>
          )}
          {data.owned ? (
            <p className="text-muted-foreground">在「组织」的 Bot 档案中查看记忆</p>
          ) : (
            <p className="text-muted-foreground">仅显示岗位设定与本人的会话</p>
          )}
        </section>
        <section className="space-y-1 pb-3">
          <SectionHeading variant="label">目标与在途工作</SectionHeading>
          {data.goals.map((g) => (
            <p key={g.id}>目标　{previewText(g.title)}</p>
          ))}
          {data.tasks.map((t) => (
            <Link
              key={t.id}
              className="block text-tone-jade"
              to={"/w/tasks?" + new URLSearchParams({ spaceId: space, workId: t.id })}
            >
              {previewText(t.title)}
            </Link>
          ))}
          {data.links?.map((l) => (
            <Trace key={l.run} link={l} />
          ))}
          {data.nodes.map((n) => (
            <p key={n.label}>
              流程　{n.label}　{" "}
              {n.state === "running" ? "执行中" : n.state === "failed" ? "失败" : "等待"}
            </p>
          ))}
          {!data.goals.length &&
            !data.tasks.length &&
            !data.nodes.length &&
            !data.links?.length && <p>本次会话没有待跟进工作</p>}
        </section>
        <section className="space-y-1">
          <SectionHeading variant="label">模型调用与预算</SectionHeading>
          <p>
            {audit.source === "prepared"
              ? "下轮预组装"
              : audit.source === "partial"
                ? "最近调用　切片未留存"
                : "最近调用　实际切片"}
          </p>
          {audit.at && <Timestamp date={audit.at} />}
          {audit.operation && (
            <p className="text-caption text-muted-foreground" title={audit.operation}>
              请求 {audit.operation.slice(-12)}
            </p>
          )}
          {audit.receipt === "missing" && <p className="text-tone-gold">本轮用量回执未取得</p>}
          {usage && audit.receipt !== "missing" && (
            <div className="space-y-1 text-tone-jade tabular-nums">
              <p>
                输入 {usage.inputTokens ?? "—"}　输出 {usage.outputTokens ?? "—"}
              </p>
              <p>
                缓存读 {usage.cacheReadTokens ?? "—"}　写 {usage.cacheWriteTokens ?? "—"}　推理{" "}
                {usage.reasoningTokens ?? "—"}
              </p>
            </div>
          )}
          {audit.evidence ? (
            <details className="rounded-lg bg-muted/50 p-2" data-testid="dispatch-trace">
              <summary className="cursor-pointer">
                本轮发送与过滤　 {audit.evidence.digest.slice(0, 8)}
              </summary>
              <p>
                系统 {audit.evidence.systemChars} 字　 提问 {audit.evidence.promptChars} 字
              </p>
              <p>
                历史{" "}
                {audit.evidence.history
                  .map((h) => (h.role === "user" ? "问" : "答") + h.chars + " 字")
                  .join("、") || "无"}
              </p>
              <p>注入 {audit.evidence.included.length} 条</p>
              {audit.evidence.included.map((d) => (
                <p key={d.ref}>
                  {d.scope === "bot" ? "岗位记忆" : "空间知识"}　 {d.ref.slice(-6)}　 第{" "}
                  {d.revision} 版　 {d.chars} 字
                </p>
              ))}
              <p>
                排除旧版 {audit.evidence.archived} 条　 排除主题 {audit.evidence.excluded} 条
              </p>
              {audit.evidence.filtered.map((d) => (
                <p key={d.ref}>
                  {d.scope === "bot" ? "岗位记忆" : "空间知识"}　{d.ref.slice(-6)} 第 {d.revision}{" "}
                  版　{d.reason}
                </p>
              ))}
              {audit.evidence.limits.length > 0 && (
                <p>
                  {audit.evidence.limits.map((r) => (
                    <span className="block" key={r.ref}>
                      {r.version}　{r.sent} / {r.source} 字
                    </span>
                  ))}
                  按规范长度上限裁剪 {audit.evidence.limits.reduce((v, r) => v + r.clipped, 0)} 字
                </p>
              )}
            </details>
          ) : (
            audit.source !== "prepared" && <p>本轮发送与过滤明细未取得</p>
          )}
          {audit.source === "actual" && (
            <p>
              系统字段 {audit.system}　记忆 {audit.memory}　历史 {audit.history} 条　工具{" "}
              {audit.tools ?? "按需加载"}
            </p>
          )}
          {audit.planned && audit.source !== "prepared" && <p>下轮预组装</p>}
          {(audit.planned || audit.source === "prepared") && (
            <div className="space-y-1 text-muted-foreground">
              <ol
                aria-label="下轮预组装八层上下文"
                className="list-decimal space-y-1 ps-5 marker:text-tone-jade"
              >
                <li>平台规则</li>
                <li>
                  基础身份 <span className="text-foreground">{data.name}</span>
                </li>
                <li>
                  激活岗位{" "}
                  <span className="text-foreground">
                    {data.roles.map((role) => role.name).join("、") || "暂无激活岗位"}
                  </span>
                </li>
                <li>
                  在途任务约束 {counts.constraints == null ? "未取得" : counts.constraints + " 条"}
                  ，仅对应工作单执行时生效
                </li>
                <li>动态技能 {counts.dynamicSkills ?? "未取得"}（按需 skill_read）</li>
                <li>有效记忆 {counts.memory} 条，资料按需检索</li>
                <li>历史对话 {counts.history} 条</li>
                <li>
                  最新输入 <span>当前提问待发送</span>
                </li>
              </ol>
              <p>工具按需加载，实际发送以本轮记录为准</p>
            </div>
          )}
        </section>
      </div>
    </details>
  );
}
export function ServiceContext({
  uid,
  bot,
  projectId,
  admin = false,
  guide,
  turns,
  summary,
  onJump,
}: {
  onJump?: () => void;
  uid: string;
  bot: string;
  projectId?: string;
  admin?: boolean;
  guide?: PublicGuide | null;
  turns?: readonly Turn[];
  summary?: string;
}) {
  const focus: Focus = { uid, bot, project: projectId, service: true };
  const query = useInsight<Runtime>(focus, "context");
  const model = useReplyProfile(bot, projectId ?? null);
  const composerSkills = usePublicBotComposerSkills(bot, !query.revoked);
  const denied = query.revoked || query.error instanceof AccessLost;
  if (denied) return null;
  const runtime = query.data?.data;
  const spaceId = query.data?.spaceId ?? "";
  const duties = [
    guide?.responsibilities,
    guide?.description,
    guide?.collaboration,
    ...(runtime?.roles ?? []).flatMap((role) => [role.fields[1], role.fields[0]]),
    runtime?.persona,
  ].filter((value): value is string => Boolean(value?.trim()));
  const uniqueDuties = [...new Set(duties)];
  const skills = extractPublicBotSkills({
    composerSkills,
    roleSkillFields: (runtime?.roles ?? []).map((role) => role.fields[4]),
  });
  const standardVersion = runtime?.rules.find((rule) => rule.source === "企业规范")?.version;
  return (
    <div className="space-y-3 wrap-anywhere text-body-sm">
      <PublicBotReadOnlyCards
        duties={uniqueDuties}
        skills={skills}
        modelLabel={formatPublicModelPolicy(model.label, runtime?.audit.model)}
        standardVersion={standardVersion}
      />
      {runtime ? (
        <section aria-label="历史话题" data-testid="public-bot-history" className="space-y-2 pt-1">
          <div className="flex items-center gap-1.5">
            <History aria-hidden className="size-4 text-tone-gold" />
            <SectionHeading variant="title">历史话题</SectionHeading>
          </div>
          {runtime.topics.length ? (
            <div className="ms-1 border-s ps-3">
              {runtime.topics.map((t) => (
                <TopicCard
                  key={t.id}
                  item={t}
                  focus={focus}
                  conversation={runtime.conversationId ?? ""}
                  onJump={onJump}
                />
              ))}
            </div>
          ) : (
            <p className="text-label text-muted-foreground">首轮问答完成后会在这里归纳话题。</p>
          )}
        </section>
      ) : (
        <PublicBotHistoryList turns={turns} summary={summary} />
      )}
      {admin && runtime && (
        <details
          data-testid="admin-tech-diagnostics"
          className="rounded-xl border border-dashed bg-muted/30 p-3"
        >
          <summary className="cursor-pointer text-label font-medium text-muted-foreground">
            技术诊断（仅管理员）
          </summary>
          <div className="mt-3">
            <CognitiveSummary data={runtime} space={spaceId} focus={focus} />
          </div>
        </details>
      )}
    </div>
  );
}
export function ContextPanel({
  focus,
  onDenied,
  onJump,
  files,
  userFacing = false,
}: {
  focus: Focus;
  onDenied?: () => void;
  onJump?: () => void;
  files?: { spaceId: string; render: (archived: ReadonlySet<string>) => ReactNode };
  userFacing?: boolean;
}) {
  const query = useInsight<Runtime>(focus, "context");
  const denied = query.revoked || query.error instanceof AccessLost;
  useLayoutEffect(() => {
    if (denied) onDenied?.();
  }, [denied, onDenied]);
  if (denied) return null;
  if (query.isError)
    return (
      <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
        重试读取上下文
      </Button>
    );
  if (!query.data) return focus.service ? null : <p role="status">正在读取上下文…</p>;
  const { data, spaceId } = query.data;
  return (
    <div className="space-y-3 wrap-anywhere text-body-sm">
      {!userFacing && <CognitiveSummary data={data} space={spaceId} focus={focus} />}
      {data.boundary &&
        focus.thread &&
        focus.thread === data.conversationId &&
        !focus.assignment &&
        !focus.project &&
        !focus.service &&
        !focus.restricted && (
          <PrivateTopics
            key={JSON.stringify([
              focus.uid,
              spaceId,
              focus.bot,
              focus.thread,
              data.boundary.generation,
            ])}
            focus={focus}
            thread={focus.thread}
            name={data.name}
            space={spaceId}
            boundary={data.boundary}
          />
        )}
      <div className="flex items-center gap-1.5">
        <History className="size-4 text-tone-gold" />
        <SectionHeading variant="title">主题与上下文管理</SectionHeading>
      </div>
      {!!data.rolling?.covered.length && (
        <p className="text-caption text-muted-foreground">
          滚动摘要　 已归纳 {data.rolling.covered.length} 个主题，共 {data.rolling.chars} 字
        </p>
      )}
      {data.topics.length ? (
        <div className="ms-1 border-s ps-3">
          {data.topics.map((t) => (
            <TopicCard
              key={t.id}
              item={t}
              focus={focus}
              conversation={data.conversationId ?? ""}
              onJump={onJump}
            />
          ))}
        </div>
      ) : (
        <p className="text-label text-muted-foreground">首轮问答完成后会在这里归纳主题。</p>
      )}
      {files &&
        !query.isPlaceholderData &&
        files.spaceId === spaceId &&
        focus.thread &&
        focus.thread === data.conversationId &&
        Array.isArray(data.archivedMessageIds) &&
        files.render(new Set(data.archivedMessageIds))}
    </div>
  );
}
function Participant({ actor }: { actor: Actor }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1 text-center">
      <BotAvatar
        activity="idle"
        size={30}
        identity={actor.id}
        color={actor.color}
        avatarSet={actor.avatarSet}
      />
      <strong className="text-label">{actor.name}</strong>
      <span className="text-caption text-muted-foreground">{actor.label}</span>
    </div>
  );
}
export function PeerPanel({ focus }: { focus: Focus }) {
  const [filter, choose] = useState("");
  const query = useInsight<{ items: Exchange[] }>(focus, "peers");
  if (query.isError)
    return (
      <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
        重试读取协同记录
      </Button>
    );
  const items = query.data?.data.items;
  if (!items) return <p role="status">正在读取协同记录…</p>;
  if (!items.length)
    return (
      <p className="p-2 text-label text-muted-foreground">
        向同空间的 Bot 发起协作后，可在这里跟进回复。
      </p>
    );
  return (
    <div className="space-y-3 wrap-anywhere text-body-sm">
      {items.some((i) => i.link) && (
        <div className="flex flex-wrap gap-1">
          <Button size="xs" variant="ghost" aria-pressed={!filter} onClick={() => choose("")}>
            全部协同
          </Button>
          {[
            ...new Map(
              items.flatMap((i) => (i.link ? [[i.link.id, i.link] as const] : [])),
            ).values(),
          ].map((l) => (
            <Button
              key={l.id}
              size="xs"
              variant={filter === l.id ? "outline" : "ghost"}
              aria-pressed={filter === l.id}
              onClick={() => choose(l.id)}
            >
              {l.title.slice(0, 12)}
            </Button>
          ))}
        </div>
      )}
      {items
        .filter((i) => !filter || i.link?.id === filter)
        .map((item, i) => (
          <article key={item.id} className="rounded-xl border bg-card/75 p-3">
            <div className="flex items-center justify-between text-label">
              <span>{item.kind}</span>
              <span className="rounded-full bg-tone-jade/10 px-2 text-tone-jade">{item.state}</span>
            </div>
            <div className="my-3 flex items-center gap-1">
              <Participant actor={item.from} />
              <ArrowRight className="size-4 shrink-0 text-tone-gold" />
              <Participant actor={item.to} />
            </div>
            {item.link && <Trace link={item.link} />}
            <details open={i === 0} className="group">
              <summary className="cursor-pointer text-label font-semibold">
                {item.prompt.split(/[：。！？\n]/u)[0]?.slice(0, 32)}
              </summary>
              <div className="me-3 mt-2 whitespace-pre-wrap rounded-xl rounded-ss-sm bg-muted p-2.5">
                <ChatMarkdown>{item.prompt}</ChatMarkdown>
              </div>
              {item.reply && (
                <div className="ms-3 mt-2 whitespace-pre-wrap rounded-xl rounded-se-sm bg-tone-jade/10 p-2.5">
                  <ChatMarkdown>{item.reply}</ChatMarkdown>
                </div>
              )}
              {!item.reply && <p className="mt-2 text-tone-gold">尚未取得回执</p>}
              {item.returnedAt && (
                <p className="mt-1 text-caption text-muted-foreground">
                  回传　
                  <Timestamp date={item.returnedAt} />
                </p>
              )}
            </details>
            <div className="mt-3 flex items-center justify-between text-caption text-muted-foreground">
              <Timestamp date={item.at} />
              {item.elapsed !== null && (
                <span className="flex items-center gap-1">
                  <Clock3 className="size-3" />
                  {(item.elapsed / 1000).toFixed(1)} 秒
                </span>
              )}
            </div>
          </article>
        ))}
    </div>
  );
}

export function PrivateTopics({
  focus,
  thread,
  name,
  space,
  boundary,
}: {
  focus: Focus;
  thread: string;
  name: string;
  space: string;
  boundary: Boundary;
}) {
  const client = useQueryClient();
  const [dialog, show] = useState<{ clear: boolean; requestId: string }>();
  const [typed, type] = useState("");
  const [review, setReview] = useState(false);
  const clear = !!dialog?.clear;
  const save = useSave<void, { generation?: number; startSeq?: number } | undefined>({
    save: async (_, rpc) => {
      if (!dialog) throw Error("请选择操作");
      if (clear) {
        if (typed !== "清空") throw Error("请输入清空");
        await rpc.threads.clear({ botId: focus.bot });
        return undefined;
      }
      return openCleanTopic({
        uid: focus.uid,
        spaceId: space,
        botId: focus.bot,
        threadId: thread,
        boundary,
        requestId: dialog.requestId,
        stopRun: () => rpc.threads.stop({ botId: focus.bot }),
      });
    },
    stale: [["torchling", "insights", focus.uid, focus.bot]],
    failed: clear ? "清空未完成，请刷新核实后重试。" : "请先停止运行或刷新会话。",
    onSaved: (result) => {
      finishCleanTopicReset({
        client,
        uid: focus.uid,
        spaceId: space,
        botId: focus.bot,
        threadId: thread,
        generation: result?.generation,
        startSeq: result?.startSeq,
      });
      show(undefined);
    },
  });
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={boundary.nextMessageSeq <= boundary.startSeq}
        onClick={() => show({ clear: false, requestId: crypto.randomUUID() })}
      >
        开新话题
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          type("");
          show({ clear: true, requestId: crypto.randomUUID() });
        }}
      >
        一键清空
      </Button>
      {!!boundary.previous?.length && (
        <Button variant="ghost" size="sm" onClick={() => setReview(true)}>
          回看旧话题
        </Button>
      )}
      {review && (
        <TorchlingModal size="lg" title="旧话题 · 只读" onClose={() => setReview(false)}>
          <div className="space-y-3 wrap-anywhere text-body-sm">
            <p className="text-muted-foreground">最近 200 条消息的摘录，按时间倒序显示。</p>
            {boundary.previous?.map((item) => (
              <div className="space-y-1 border-t pt-3" key={item.id}>
                <p className="font-medium whitespace-pre-wrap">{item.prompt}</p>
                <p className="whitespace-pre-wrap">{item.answer}</p>
              </div>
            ))}
          </div>
        </TorchlingModal>
      )}
      {dialog && (
        <TorchlingModal
          size="sm"
          title={clear ? "清空与 " + name + " 的对话？" : "和 " + name + " 开新话题？"}
          busy={save.pending}
          onClose={() => show(undefined)}
          footer={
            <>
              <Button variant="outline" disabled={save.pending} onClick={() => show(undefined)}>
                取消
              </Button>
              <Button
                variant={clear ? "destructive" : "default"}
                disabled={save.pending || (clear && typed !== "清空")}
                onClick={() => save.run()}
              >
                {clear ? "确认清空" : "开新话题"}
              </Button>
            </>
          }
        >
          {clear ? (
            <div className="space-y-3">
              <p>将停止运行，清除全部历史、草稿、摘要和相关会话记忆，无法撤销。请输入“清空”。</p>
              <Input
                aria-label="输入清空"
                value={typed}
                onChange={(event) => type(event.target.value)}
              />
            </div>
          ) : (
            <p>从空上下文开始。之前的消息仅供回看，当前草稿会清除。</p>
          )}
        </TorchlingModal>
      )}
    </div>
  );
}
