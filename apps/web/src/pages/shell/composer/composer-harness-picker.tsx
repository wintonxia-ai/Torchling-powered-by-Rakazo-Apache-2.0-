import {
  Button,
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  SectionHeading,
} from "@rakazo/ui-web";
import { Check, ChevronDown, Monitor, RefreshCw } from "lucide-react";
import { useState } from "react";
import { SpaLink } from "../../../components/SpaLink";
import { useSave } from "../../../lib/query/query";
import { BindingAction } from "../../../stage-a/runtime/BotBindingSection";
import type { Center } from "../../../stage-a/runtime/harness-api";
import { useHarnessCenter, useRequestSignal } from "../../../stage-a/runtime/harness-api";
import type { Bot, Computer } from "../../../stage-a/runtime/harness-schemas";
import {
  access,
  intensity,
  modes,
  sameTarget,
  status,
} from "../../../stage-a/runtime/harness-schemas";
import type { Selection } from "../../../stage-a/runtime/harness-target-resolver";
import {
  allows,
  available,
  completeTarget,
  resolveDraft,
  targetSummaryLabel,
} from "../../../stage-a/runtime/harness-target-resolver";
import { usePolicy } from "../../torchling/permissions/client";

function issue(node: Computer) {
  if (!node.enabled) return "已停用";
  if (!node.online) return "离线";
  if (node.incompatible) return "版本不兼容";
  if (!node.capabilitiesFresh) return "能力待刷新";
  if (!node.agents.some((a) => available(node, a))) return "暂无可用引擎";
}

function Dot({ ready }: { ready: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`size-2 shrink-0 rounded-full ${ready ? "bg-success" : "bg-warning"}`}
    />
  );
}

export function ComposerHarnessPicker({
  uid,
  botId,
  spaceId,
  disabled,
}: {
  uid: string;
  botId: string;
  spaceId: string;
  disabled?: boolean;
}) {
  const center = useHarnessCenter(uid);
  // Observe the quick bar's existing per-bot capability without a second policy request.
  const { query } = usePolicy("bots/" + encodeURIComponent(botId) + "/composer", false);
  const data = center.data;
  const bot = data?.bots.find((b) => b.botId === botId && b.spaceId === spaceId);
  if (!data || !bot || data.uid !== uid) return null;
  const terminal =
    !query.isError && query.data?.spaceId === spaceId && query.data.terminal?.binding;
  if (!bot.binding && !(terminal && data.runtimeAvailable)) return null;
  return (
    <Picker
      key={JSON.stringify([uid, center.home, spaceId, botId, bot.revision])}
      center={center}
      bot={bot}
      nodes={data.nodes}
      disabled={disabled}
    />
  );
}

function Picker({
  center,
  bot,
  nodes,
  disabled,
}: {
  center: Center;
  bot: Bot;
  nodes: Computer[];
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const binding = bot.binding;
  const bound = nodes.find((n) => n.deviceId === binding?.deviceId);
  const saved = completeTarget(resolveDraft(bound, binding, true));
  const problem = !center.data?.runtimeAvailable
    ? "服务不可用"
    : (bound && issue(bound)) ||
      (binding?.health !== "ready"
        ? status(binding)
        : !saved || !sameTarget(binding, saved)
          ? "配置待核对"
          : undefined);
  const label =
    !problem && bound && saved
      ? targetSummaryLabel(bound, saved)
      : [bound?.name ?? binding?.deviceName ?? "本地执行", problem].join(" · ");
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (submitting || confirming) return;
        setOpen(next);
        if (next && problem && !center.busy) center.refresh();
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        aria-label={"本地执行配置，" + label}
        className="inline-flex max-w-full items-center gap-1.5 rounded-full border bg-muted px-2.5 py-1 text-label hover:bg-accent focus-visible:outline-ring disabled:opacity-50"
      >
        <Dot ready={!problem} />
        <span className="min-w-0 text-start wrap-anywhere">{label}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
      </PopoverTrigger>
      {/* The shell reserves dialog and menu roles for surfaces that suspend model shortcuts. */}
      <PopoverContent
        role="region"
        aria-label="本地执行配置"
        side="top"
        align="end"
        className="max-h-[min(82dvh,var(--available-height))] w-[min(47rem,calc(100vw-2rem))] gap-2 overflow-y-auto overscroll-contain p-3 text-body-sm wrap-anywhere sm:gap-3 sm:p-4"
      >
        {open && (
          <Options
            {...{ center, bot, nodes, bound, submitting, setSubmitting, setConfirming }}
            disabled={disabled}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

const choice =
  "flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-start hover:bg-accent aria-pressed:bg-accent aria-pressed:font-semibold disabled:cursor-not-allowed disabled:text-muted-foreground focus-visible:outline-ring sm:py-1.5";

function Options({
  center,
  bot,
  nodes,
  bound,
  submitting,
  setSubmitting,
  setConfirming,
  disabled,
}: {
  center: Center;
  bot: Bot;
  nodes: Computer[];
  bound?: Computer;
  submitting: boolean;
  setSubmitting: (busy: boolean) => void;
  setConfirming: (open: boolean) => void;
  disabled?: boolean;
}) {
  const [device, setDevice] = useState(bound?.deviceId ?? nodes[0]?.deviceId);
  const [draft, setDraft] = useState<Selection>();
  const node = nodes.find((n) => n.deviceId === device);
  const target = resolveDraft(node, draft ?? bot.binding ?? {}, !!draft) ?? resolveDraft(node, {});
  const complete = completeTarget(target);
  const agent = node?.agents.find((a) => a.agentId === target?.agentId);
  const model = agent?.models.find((m) => m.modelId === target?.modelId);
  const signal = useRequestSignal();
  const probe = useSave({
    save: (id: string) => center.operate("probe", id, true, signal()),
    stale: [center.key],
    failed: "重新探测未完成",
  });
  const canProbe = node?.online && node.enabled && center.writable;
  const busy = disabled || submitting || center.busy || probe.pending;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PopoverTitle className="flex items-center gap-2">
          <Monitor size={16} />
          本地执行
        </PopoverTitle>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => (canProbe && node ? probe.run(node.deviceId) : center.refresh())}
        >
          <RefreshCw size={14} />
          {probe.pending || center.busy ? "刷新中" : canProbe ? "重新探测" : "刷新设备"}
        </Button>
      </div>
      {!center.writable && <p role="status">{center.data?.readOnlyReason ?? "当前仅可查看"}</p>}
      <fieldset
        disabled={busy || !center.writable}
        className="grid min-w-0 items-start gap-2 sm:grid-cols-[0.95fr_1fr_1.55fr] sm:gap-3"
      >
        <div className="min-w-0 space-y-1">
          <SectionHeading>设备</SectionHeading>
          {!nodes.length && <p>请先前往「连接电脑与选择本地工具」完成配对。</p>}
          {nodes.map((n) => (
            <button
              type="button"
              key={n.deviceId}
              aria-pressed={n === node}
              className={choice}
              onClick={() => {
                if (node === n) return;
                setDevice(n.deviceId);
                setDraft(resolveDraft(n, { deviceId: n.deviceId }));
                probe.reset();
              }}
            >
              <Dot ready={!issue(n)} />
              <span className="min-w-0 flex-1">{n.name}</span>
              <span className="text-caption font-normal text-muted-foreground">
                {issue(n) ?? "在线"}
              </span>
            </button>
          ))}
        </div>
        {node && target && agent && model ? (
          <div className="min-w-0 space-y-1">
            <SectionHeading>执行引擎</SectionHeading>
            {node.agents
              .filter((a) => available(node, a))
              .map((a) => (
                <button
                  type="button"
                  key={a.agentId}
                  className={choice}
                  aria-pressed={a === agent}
                  onClick={() =>
                    setDraft(
                      resolveDraft(
                        node,
                        a === agent ? target : { deviceId: node.deviceId, agentId: a.agentId },
                      ),
                    )
                  }
                >
                  {a.displayName}
                  {a === agent && <Check size={15} />}
                </button>
              ))}
            <SectionHeading className="pt-2">执行模型</SectionHeading>
            <Command key={node.deviceId + agent.agentId} label="执行模型" className="h-auto p-0">
              <CommandInput placeholder="搜索模型" />
              <CommandList className="max-h-36">
                <CommandEmpty>未找到模型</CommandEmpty>
                {agent.models.map((m) => (
                  <CommandItem
                    key={m.modelId}
                    value={m.modelId}
                    keywords={[m.label]}
                    data-checked={m === model}
                    disabled={busy || !center.writable || !m.supportedReasoningEfforts.length}
                    className="text-body-sm"
                    onSelect={() => setDraft(resolveDraft(node, { ...target, modelId: m.modelId }))}
                  >
                    <span className="min-w-0 wrap-anywhere">{m.label}</span>
                  </CommandItem>
                ))}
              </CommandList>
            </Command>
          </div>
        ) : (
          <p role="status" className="text-muted-foreground">
            {node ? issue(node) : nodes.length ? "请重新选择设备" : null}
          </p>
        )}
        {node && (target || !node.isolationVerified) && (
          <div className="min-w-0 space-y-1">
            {target && model && (
              <>
                <SectionHeading>推理强度</SectionHeading>
                <div className="flex flex-wrap gap-1">
                  {model.supportedReasoningEfforts.map((effort) => (
                    <Button
                      key={effort}
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-pressed={effort === target.reasoningEffort}
                      className="flex-1 aria-pressed:bg-accent aria-pressed:font-semibold"
                      onClick={() => setDraft({ ...target, reasoningEffort: effort })}
                    >
                      {intensity[effort]}
                    </Button>
                  ))}
                </div>
              </>
            )}
            <SectionHeading className="pt-2">执行权限</SectionHeading>
            {modes.map((mode) => {
              const allowed =
                target &&
                agent &&
                allows(node, agent, mode) &&
                (mode !== "full_access" || agent.fullAccessBotIds?.includes(bot.botId));
              return (
                <button
                  type="button"
                  key={mode}
                  className={`${choice} flex-wrap gap-y-0.5`}
                  aria-pressed={target?.permissionMode === mode}
                  disabled={!allowed}
                  onClick={() => target && setDraft({ ...target, permissionMode: mode })}
                >
                  <span>{access[mode]}</span>
                  {!allowed ? (
                    <span className="text-caption font-normal text-muted-foreground">
                      {mode === "full_access"
                        ? (agent?.fullAccessReason ??
                          (agent?.supportedPermissionModes.includes("full_access")
                            ? "服务端未授权此引擎"
                            : (node.agents.find((a) => a.fullAccessReason)?.fullAccessReason ??
                              "未在本机开启完全访问")))
                        : !node.isolationVerified &&
                            mode !== "read_only" &&
                            !agent?.supportedPermissionModes.includes("full_access")
                          ? "隔离未核验（仅允许只读）"
                          : "暂不支持"}
                    </span>
                  ) : (
                    target.permissionMode === mode && <Check size={15} />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </fieldset>
      <div className="flex flex-wrap items-start justify-between gap-2 border-t pt-3">
        <SpaLink
          className="py-1 text-muted-foreground underline-offset-4 hover:underline"
          to="/w/capability/harness"
        >
          前往「连接电脑与选择本地工具」
        </SpaLink>
        {bot.binding?.health === "legacy_binding" ? (
          <p>{status(bot.binding)}</p>
        ) : (
          complete && (
            <fieldset className="min-w-0" disabled={disabled || probe.pending || center.busy}>
              <BindingAction
                key={JSON.stringify([target, node?.capabilityRevision, center.writable, disabled])}
                center={center}
                bot={bot}
                target={complete}
                onConfirming={setConfirming}
                inline
                bindOnly
                onSubmitting={setSubmitting}
              />
            </fieldset>
          )
        )}
      </div>
    </>
  );
}
