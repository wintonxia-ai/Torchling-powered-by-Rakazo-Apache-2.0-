import type { Bot, MemoryDocument, VoiceStatus } from "@rakazo/contracts";
import { bindExternalBot, unbindExternalBot } from "@rakazo/contracts";
import { defaultPosition, readBoundedJsonResponse } from "@rakazo/core";
import {
  Badge,
  Button,
  SectionHeading,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Briefcase, ChevronDown, ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ApprovalRulesSettings } from "../../components/settings/ApprovalRulesSettings";
import { TorchlingModal } from "../../components/TorchlingModal";
import type { BotVoicePatch, BotVoiceRpc } from "../../components/voice/BotVoiceCard";
import { BotVoiceCard } from "../../components/voice/BotVoiceCard";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import { withSpaceHeaders } from "../../lib/query/rpc";
import { BotSkillControlPanel } from "../../pages/role-workbench/BotSkillControlPanel";
import { BotApps } from "../../pages/role-workbench/capability-details";
import { DescriptionGroup } from "../../pages/shell/bots/bot-settings-sections";
import { InstructionSettings } from "../../pages/shell/bots/instruction-settings";
import { HarnessControls } from "../../pages/torchling/permissions/GrokOrgPermissionsPanel";
import { EvolutionProposalInbox } from "../../stage-a/evolution/EvolutionProposalInbox";
import { usePersonalEvolutionAccess } from "../enterprise-access";
import { BotDriveAccess } from "../file-spaces/BotDriveAccess";
import { useKeepAliveActive } from "../KeepAliveHost";
import { navigationKey, navigationSignal, reportNavigationStatus } from "../navigation-cache";
import { useWorkspace } from "../workspace-context";
import { BotDailyCheckInToggle } from "./BotDailyCheckInToggle";
import type { BotMemoryRpc } from "./BotMemoryListCard";
import { BotMemoryListCard } from "./BotMemoryListCard";
import { ArchivePrivateBot, BotPersonaCard } from "./private-profile";
import { extractPublicBotSkills, usePublicBotComposerSkills } from "./public-bot-details";
import type { Focus } from "./use-insight";
import { useInsight } from "./use-insight";

type PositionInsight = {
  roles?: {
    name: string;
    roleId?: string;
    revision?: number;
    fields: (string | null)[];
  }[];
};

type RuntimeNorms = {
  rules: { source: string; version: string }[];
  owned: boolean;
  audit: {
    at?: string;
    model: string | null;
    usage?: {
      inputTokens: number | null;
      outputTokens: number | null;
      totalTokens: number | null;
    };
  };
};

const D2_POSITION_SECTIONS = [
  { index: 0, label: "岗位定位" },
  { index: 1, label: "核心职责" },
  { index: 2, label: "边界与禁区" },
  { index: 3, label: "交付与验收标准" },
] as const;

function fallbackPositionRole(bot: Bot, isMain: boolean) {
  const position = defaultPosition(isMain ? "ROLE-001" : undefined);
  return {
    name: isMain ? "私人主助手标准岗位" : `${bot.name} 通用协助岗位`,
    fields: [
      isMain ? position.positioning : `${bot.name} ${position.positioning}`,
      position.responsibilities.join("\n"),
      position.boundaries.join("\n"),
      position.acceptanceCriteria.join("\n"),
    ],
  };
}

function plainDutySummary(
  positioning: string | null | undefined,
  responsibilities: string | null | undefined,
  fallback?: string,
) {
  const text = positioning?.trim() ?? "";
  if (text) {
    const sep = String.fromCharCode(183);
    const parts = text.split(new RegExp("\\s*" + sep + "\\s*", "u"));
    if (parts.length > 1) {
      const rest = parts.slice(1).join(" ").trim();
      if (rest) return rest;
    }
    return text;
  }
  const firstDuty = responsibilities
    ?.split(/\r?\n/u)
    .map((line) => line.replace(/^[-•]\s*/u, "").trim())
    .find(Boolean);
  return firstDuty || fallback?.trim() || "按所属岗位职责与安全边界协助处理工作。";
}

export function BotPositionSection({
  bot,
  focus,
  isMain,
  canManagePosition,
  onCloseDialog,
}: {
  bot: Bot;
  focus?: Focus;
  isMain: boolean;
  canManagePosition: boolean;
  onCloseDialog: () => void;
}) {
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
  const insight = useInsight<PositionInsight>(
    focus ?? { uid: "", bot: bot.id },
    "context",
    undefined,
    Boolean(focus),
  );
  const liveRole = insight.data?.data?.roles?.[0];
  const role =
    liveRole && Array.isArray(liveRole.fields) && liveRole.fields.some((field) => field?.trim())
      ? liveRole
      : fallbackPositionRole(bot, isMain);
  const summary = plainDutySummary(role.fields[0], role.fields[1], bot.description);

  return (
    <section
      aria-label="所属岗位"
      data-testid="bot-settings-position-card"
      className="space-y-3 rounded-xl border bg-muted/35 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-tone-jade/15 text-tone-jade">
            <Briefcase aria-hidden className="size-4" />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <SectionHeading variant="label">所属岗位</SectionHeading>
              <Badge variant="outline" className="text-caption">
                只读
              </Badge>
            </div>
            <p data-testid="bot-position-name" className="text-body-sm font-medium text-foreground">
              {role.name}
            </p>
            <p
              data-testid="bot-position-summary"
              className="text-caption leading-relaxed text-muted-foreground"
            >
              {summary}
            </p>
          </div>
        </div>
        {canManagePosition && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-testid="bot-position-manage-button"
            className="shrink-0 gap-1 whitespace-nowrap"
            onClick={() => {
              onCloseDialog();
              navigate(`/w/org/ai-orgs/bots/${encodeURIComponent(bot.id)}?panel=positions`);
            }}
          >
            去岗位管理调整
            <ExternalLink aria-hidden className="size-3" />
          </Button>
        )}
      </div>

      <div className="border-t border-border/60 pt-2">
        <button
          type="button"
          data-testid="bot-position-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md py-1 text-left text-label font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span>{expanded ? "收起岗位职责" : "查看完整岗位职责"}</span>
          <ChevronDown
            aria-hidden
            className={`size-4 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
          />
        </button>
        {expanded && (
          <div className="mt-2.5 space-y-3 border-t border-border/50 pt-2.5">
            <dl data-testid="bot-position-details" className="space-y-2.5 text-label">
              {D2_POSITION_SECTIONS.map(({ index, label }) => (
                <div key={label} className="space-y-0.5">
                  <dt className="font-medium text-foreground">{label}</dt>
                  <dd className="whitespace-pre-wrap wrap-anywhere leading-relaxed text-muted-foreground">
                    {role.fields[index]?.trim() || "暂未配置"}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="text-caption text-muted-foreground/85">
              岗位职责与安全红线由所属岗位层统一生效，此处仅支持查看，不可删改。
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

function RuntimeNormsPanel({
  focus,
  spaceId,
  children,
}: {
  focus?: Focus;
  spaceId: string;
  children: ReactNode;
}) {
  const insight = useInsight<RuntimeNorms>(
    focus ?? { uid: "", bot: "" },
    "context",
    undefined,
    Boolean(focus),
  );
  const data = insight.data?.data;
  const mode = useQuery({
    queryKey: ["workbench-mode", focus?.uid, spaceId, focus?.bot],
    enabled: Boolean(focus?.bot && data?.owned),
    retry: false,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/v1/torchling/stage-a/modes/" + encodeURIComponent(focus!.bot), {
        headers: { "x-rakazo-space-id": spaceId },
        signal,
        cache: "no-store",
      });
      if (!res.ok) throw Error("工作模式暂不可用");
      const body = (await res.json()) as {
        mode: {
          value: Record<string, number>;
          presets: { dims: Record<string, number>; name: string }[];
        };
      };
      return (
        body.mode.presets.find((preset) =>
          Object.entries(preset.dims).every(([key, value]) => body.mode.value[key] === value),
        )?.name ?? "自定义"
      );
    },
  });
  if (!focus)
    return (
      <>
        {children}
        <p className="text-muted-foreground">当前会话尚未就绪。</p>
      </>
    );
  if (insight.isError)
    return (
      <Button size="sm" variant="ghost" onClick={() => void insight.refetch()}>
        重试读取运行与规范
      </Button>
    );
  if (!data) return <p role="status">正在读取运行与规范…</p>;
  const usage = data.audit.usage;
  return (
    <div className="space-y-4 text-body-sm" data-testid="bot-manage-runtime-norms">
      {!insight.revoked && data.owned && insight.data?.spaceId === spaceId && children}
      <section className="space-y-1 rounded-xl border bg-card/70 p-4">
        <SectionHeading variant="label">当前生效企业规范版本</SectionHeading>
        {data.rules.length === 0 ? (
          <p className="text-muted-foreground">暂无现行企业规范版本</p>
        ) : (
          data.rules.map((rule) => (
            <p key={rule.source} className="text-tone-jade">
              {rule.source} 版本 {rule.version}
            </p>
          ))
        )}
      </section>
      <section className="space-y-1 rounded-xl border bg-card/70 p-4">
        <SectionHeading variant="label">性格与调度策略设置</SectionHeading>
        <p>
          当前工作模式{" "}
          {!data.owned ? "仅本人可见" : mode.isError ? "暂不可用" : (mode.data ?? "读取中…")}
        </p>
        <p className="text-muted-foreground">性格走后台调度控制，不占对话提示词</p>
      </section>
      <section className="space-y-1 rounded-xl border bg-card/70 p-4">
        <SectionHeading variant="label">最近一次调用简明用量</SectionHeading>
        {usage?.totalTokens != null ? (
          <p className="tabular-nums text-tone-jade">
            合计 {usage.totalTokens.toLocaleString()} Tokens
            {usage.inputTokens != null ? `，输入 ${usage.inputTokens}` : ""}
            {usage.outputTokens != null ? `，输出 ${usage.outputTokens}` : ""}
          </p>
        ) : (
          <p className="text-muted-foreground">本轮用量回执尚未取得</p>
        )}
      </section>
    </div>
  );
}

class IdentityDenied extends Error {}

function ExternalIdentity({ bot }: { bot: Bot }) {
  const { data, refreshDirectory } = useWorkspace();
  const { uid } = data;
  const user = useQueryUserId();
  const scope = navigationKey(uid, bot.spaceId);
  const self = data.people?.find((person) => person.id === uid);
  const current = self?.externalBot;
  const bound = current?.id === bot.id;
  // A directory refresh must never retarget an open confirmation to a different Bot.
  const [confirming, ask] = useState<string | null>();
  const change = useSave({
    save: async (previous: string | null) => {
      const command = previous
        ? unbindExternalBot.parse({ action: "unbindExternalBot", bot: previous })
        : bindExternalBot.parse({ action: "bindExternalBot", bot: bot.id });
      const signal = navigationSignal();
      const response = await fetch("/api/v1/torchling/workspaces", {
        method: "POST",
        headers: withSpaceHeaders({ "content-type": "application/json" }, bot.spaceId),
        signal,
        cache: "no-store",
        mode: "same-origin",
        redirect: "error",
        body: JSON.stringify(command),
      });
      signal?.throwIfAborted();
      if (response.status === 401 || response.status === 403) {
        if (response.status === 401) reportNavigationStatus(401, scope.sessionEpoch);
        throw new IdentityDenied("当前账号无权更改对外身份，请重新核对权限。");
      }
      const result: { ok?: boolean; code?: string } | null =
        response.status === 409 ? null : await readBoundedJsonResponse(response, 65536, signal);
      if (response.status === 409 || result?.code === "P0409") {
        throw Error(
          previous
            ? "对外身份已变更，请核对当前绑定后再解绑。"
            : "已有对外身份 Bot，请先解绑再绑定。",
        );
      }
      if (!response.ok || result?.ok !== true) throw Error("对外身份未更新，请稍后重试。");
    },
    stale: [
      ["torchling", "directory", uid],
      ["torchling", "groups-inbox", uid],
    ],
    failed: "对外身份未更新，请核对后重试。",
    onSaved: () => ask(undefined),
    onFailed: () => {
      ask(undefined);
      void refreshDirectory();
    },
  });
  if (
    !user ||
    uid !== user ||
    !self ||
    bot.archivedAt ||
    !data.spaces.some((s) => s.id === bot.spaceId && s.kind === "private") ||
    !data.bots.some((b) => b.id === bot.id) ||
    data.publicBots.some((b) => b.id === bot.id) ||
    data.posts?.some((b) => b.id === bot.id) ||
    (current &&
      (current.identityClass !== "personal_external" ||
        !data.bots.some((b) => b.id === current.id))) ||
    change.error instanceof IdentityDenied
  )
    return null;
  const previous = current?.id ?? null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-label">
      <Badge variant={bound ? "jade" : "outline"}>{bound ? "个人对外身份 Bot" : "私人 Bot"}</Badge>
      {current && !bound && (
        <span className="min-w-0 truncate text-muted-foreground" title={current.name}>
          当前对外身份为「{current.name}」
        </span>
      )}
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={change.pending}
        onClick={() => ask(previous)}
      >
        {bound ? "解绑对外身份" : current ? "换绑对外身份" : "绑定对外身份"}
      </Button>
      {confirming === previous && (
        <ConfirmDialog
          title={current ? "解绑当前对外身份？" : "绑定为个人对外身份？"}
          description={
            <span className="wrap-anywhere">
              {current ? (
                <>
                  换绑需先解绑再绑定。解绑后「{current.name}」将退出群聊并停止对外通信。
                  {bound
                    ? "请在目标 Bot 的管理弹窗中重新绑定。"
                    : `然后在此处绑定「${bot.name}」。`}
                </>
              ) : (
                `同事将在通讯录中看到「${bot.name}」作为你的唯一对外身份 Bot。`
              )}
            </span>
          }
          confirmLabel={current ? "确认解绑" : "确认绑定"}
          variant={current ? "destructive" : "default"}
          busy={change.pending}
          onCancel={() => ask(undefined)}
          onConfirm={() => change.run(previous)}
        />
      )}
    </div>
  );
}

export function BotSettingsDialog({
  bot,
  open,
  editable,
  focus,
  isMain = false,
  canManagePosition = false,
  onOpenChange,
  onSaved,
  voiceStatus,
  voiceRpc,
  voiceEditable = false,
  voiceSaving = false,
  onSaveVoice,
  memoryRpc,
  initialMemoryDocuments,
  memoryAllowRemoteRead = true,
  memoryLoadOnMount = true,
  canArchive = false,
  threadId,
  teamId,
}: {
  bot: Bot;
  open: boolean;
  editable: boolean;
  focus?: Focus;
  isMain?: boolean;
  canManagePosition?: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (updated: Bot) => void;
  voiceStatus?: VoiceStatus | null;
  voiceRpc?: Partial<BotVoiceRpc>;
  voiceEditable?: boolean;
  voiceSaving?: boolean;
  onSaveVoice?: (patch: BotVoicePatch) => void;
  memoryRpc?: Partial<BotMemoryRpc>;
  initialMemoryDocuments?: MemoryDocument[];
  memoryAllowRemoteRead?: boolean;
  memoryLoadOnMount?: boolean;
  canArchive?: boolean;
  threadId?: string;
  teamId?: string | null;
}) {
  const ids = useId();
  const queries = useSpaceQueries();
  const { data } = useWorkspace();
  const slotActive = useKeepAliveActive();
  const [tab, setTab] = useState("persona");
  const [draft, setDraft] = useState<string>();
  const identity = `${bot.id}:${bot.spaceId}`;
  const seen = useRef(identity);
  const allowed = usePersonalEvolutionAccess(data.uid, bot.spaceId);
  const composerSkills = usePublicBotComposerSkills(bot.id, !editable && open);
  const readOnlySkills = extractPublicBotSkills({ composerSkills });
  const card = useSave({
    save: (description: string, rpc) => rpc.bots.update({ botId: bot.id, description }),
    stale: [queries.bots.list.key(), queries.bots.get.queryKey({ input: { botId: bot.id } })],
    failed: "对外简介保存失败",
    onSaved: (updated, value) => {
      setDraft((current) => (current?.trim() === value ? undefined : current));
      onSaved(updated);
    },
  });
  useEffect(() => {
    if (!slotActive && open) onOpenChange(false);
  }, [slotActive, open, onOpenChange]);
  useEffect(() => {
    if (seen.current !== identity) {
      seen.current = identity;
      onOpenChange(false);
    }
  }, [identity, onOpenChange]);
  const description = draft ?? bot.description;
  const dirty = description.trim() !== bot.description;
  const shown = open && slotActive;
  const orgTeamId = teamId ?? null;
  return (
    <TorchlingModal
      open={shown}
      size="lg"
      title={`管理「${bot.name}」`}
      subtitle={
        editable
          ? "原地管理人设、对话声音、长期记忆、技能权限、批准记录与运行规范。"
          : "原地查看人设、对话声音、长期记忆、技能权限、批准记录与运行规范。"
      }
      testId="bot-settings-dialog"
      onClose={() => onOpenChange(false)}
      footer={
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          完成
        </Button>
      }
    >
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList variant="line" className="flex w-full flex-wrap">
          <TabsTrigger value="persona">工作人设与对话声音</TabsTrigger>
          <TabsTrigger value="memory">长期记忆</TabsTrigger>
          <TabsTrigger value="skills">技能与权限</TabsTrigger>
          <TabsTrigger value="approvals">批准与变更记录</TabsTrigger>
          <TabsTrigger value="runtime">运行与规范</TabsTrigger>
        </TabsList>
        <TabsContent value="persona" className="mt-4 min-w-0 space-y-4">
          {shown && (
            <BotPositionSection
              bot={bot}
              focus={focus}
              isMain={isMain}
              canManagePosition={canManagePosition}
              onCloseDialog={() => onOpenChange(false)}
            />
          )}
          {editable ? (
            <>
              <section
                data-testid="bot-settings-preference-section"
                className="space-y-2 rounded-xl border bg-card/70 p-4"
              >
                <p className="text-caption text-muted-foreground">
                  仅作为你对这位同事的个人补充偏好生效，不会覆盖企业规范或岗位安全边界。
                </p>
                <InstructionSettings bot={bot} profile onSaved={onSaved} />
              </section>
              <section className="space-y-2 rounded-xl border bg-card/70 p-4">
                <SectionHeading variant="label">对外邮箱与简介</SectionHeading>
                {shown &&
                  !orgTeamId &&
                  (!focus || (focus.uid === data.uid && focus.bot === bot.id)) &&
                  !focus?.service &&
                  !focus?.project &&
                  !focus?.assignment &&
                  !focus?.restricted && (
                    <ExternalIdentity
                      key={JSON.stringify([navigationKey(data.uid, bot.spaceId), bot.id])}
                      bot={bot}
                    />
                  )}
                <fieldset disabled={card.pending} className="min-w-0">
                  <DescriptionGroup
                    profile
                    ids={ids}
                    description={description}
                    onDescriptionChange={setDraft}
                    onCommit={() => {
                      if (dirty) card.run(description.trim());
                    }}
                    feedback={
                      card.pending
                        ? "正在保存…"
                        : dirty
                          ? "有未保存的修改"
                          : card.input !== undefined && !card.error
                            ? "对外简介已保存"
                            : undefined
                    }
                  />
                </fieldset>
              </section>
            </>
          ) : (
            <div className="min-w-0 space-y-3">
              <BotPersonaCard bot={bot} editable={false} />
              {bot.description ? (
                <p className="break-words text-body-sm text-muted-foreground">{bot.description}</p>
              ) : null}
            </div>
          )}
          <BotVoiceCard
            botId={bot.id}
            spaceId={bot.spaceId}
            voiceId={bot.voiceId}
            autoSpeak={bot.autoSpeak}
            editable={editable && voiceEditable}
            compact={false}
            voiceStatus={voiceStatus}
            loadStatus={Boolean(voiceStatus !== undefined || voiceRpc)}
            voiceRpc={voiceRpc}
            saving={voiceSaving}
            onSave={editable && voiceEditable ? onSaveVoice : undefined}
          />
        </TabsContent>
        <TabsContent value="memory" className="mt-4 min-w-0">
          {tab === "memory" && shown ? (
            <BotMemoryListCard
              botId={bot.id}
              botName={bot.name}
              editable={editable}
              defaultExpanded
              allowRemoteRead={memoryAllowRemoteRead}
              loadOnMount={memoryLoadOnMount}
              initialDocuments={initialMemoryDocuments}
              memoryRpc={memoryRpc}
            />
          ) : null}
        </TabsContent>
        <TabsContent value="skills" className="mt-4 min-w-0 space-y-4">
          {tab === "skills" && shown ? (
            editable ? (
              <>
                <BotSkillControlPanel
                  space={bot.spaceId}
                  botId={bot.id}
                  hideOrgLink
                  embeddedInWorkbench
                />
                <BotApps bot={bot} />
                <HarnessControls botId={bot.id} />
                {bot.id && bot.spaceId ? (
                  <BotDriveAccess
                    botId={bot.id}
                    spaceId={bot.spaceId}
                    botName={bot.name}
                    editable={editable}
                  />
                ) : null}
                <details className="rounded-xl border bg-card/70 p-4">
                  <summary className="cursor-pointer text-body-sm font-medium">
                    工具级审批规则
                  </summary>
                  <div className="mt-3">
                    <ApprovalRulesSettings scope="space" />
                  </div>
                </details>
              </>
            ) : (
              <section
                data-testid="bot-settings-skills-readonly"
                className="space-y-2 rounded-xl border bg-card/70 p-4"
              >
                <SectionHeading variant="label">已开通能力 / 技能</SectionHeading>
                {readOnlySkills.length > 0 ? (
                  <ul className="flex flex-wrap gap-1.5">
                    {readOnlySkills.map((skill) => (
                      <li
                        key={skill}
                        className="rounded-full border bg-muted/60 px-2.5 py-0.5 text-caption text-foreground"
                      >
                        {skill}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-label text-muted-foreground">
                    技能与权限沿用所属组织或管理员配置，当前仅支持查看。
                  </p>
                )}
              </section>
            )
          ) : null}
        </TabsContent>
        <TabsContent value="approvals" className="mt-4 min-w-0 space-y-3">
          <p className="text-body-sm text-muted-foreground">
            助手提议建组织、改规则或申请高敏操作后的审批记录会留在这里，支持随时回滚
          </p>
          {tab === "approvals" && shown && (orgTeamId || (allowed && threadId)) ? (
            <EvolutionProposalInbox
              scopeKind={orgTeamId ? "ai_org" : "personal_home"}
              view="history"
              user={data.uid}
              space={bot.spaceId}
              teamId={orgTeamId}
              leader={bot.id}
              threadId={threadId}
              emptyHint="暂无批准或变更记录"
              legacy={<p className="text-body-sm text-muted-foreground">暂无批准或变更记录</p>}
            />
          ) : (
            <p className="text-body-sm text-muted-foreground">当前还不能读取批准与变更记录。</p>
          )}
        </TabsContent>
        <TabsContent value="runtime" className="mt-4">
          {tab === "runtime" && shown ? (
            <RuntimeNormsPanel focus={focus} spaceId={bot.spaceId}>
              {editable &&
                !orgTeamId &&
                (!focus || (focus.uid === data.uid && focus.bot === bot.id)) &&
                !focus?.service &&
                !focus?.project &&
                !focus?.assignment &&
                !focus?.restricted && (
                  <BotDailyCheckInToggle
                    bot={bot}
                    data={data}
                    editable={editable}
                    onSaved={onSaved}
                  />
                )}
            </RuntimeNormsPanel>
          ) : null}
        </TabsContent>
      </Tabs>
      {editable && canArchive ? <ArchivePrivateBot bot={bot} /> : null}
    </TorchlingModal>
  );
}
