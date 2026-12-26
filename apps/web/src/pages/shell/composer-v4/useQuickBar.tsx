import { selectedSkill, skillReference } from "@rakazo/core";
import { Button, OptionSelect } from "@rakazo/ui-web";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AtSign,
  BookOpen,
  CheckCircle2,
  FileText,
  Lightbulb,
  Paperclip,
  Plug,
  Plus,
  ShieldCheck,
  Shrink,
  Slash,
  Target,
  X,
} from "lucide-react";
import type { CSSProperties, KeyboardEvent, ReactNode, RefObject } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Notice } from "../../../components/Notice";
import { SpaLink } from "../../../components/SpaLink";
import { PersonalDemonstration } from "../../../components/teach/TeachComputerOverlay";
import { attachmentPickerAccept } from "../../../lib/composer/attachment-picker-accept";
import { runsOnUserMachine } from "../../../lib/computers/computer-sandbox";
import { useQueryUserId } from "../../../lib/query/query";
import { rpcForSpace } from "../../../lib/query/rpc";
import { useEventListener } from "../../../lib/use-event-listener";
import { MentionHelp } from "../../../stage-a/live/Experience";
import type { Catalog } from "../../torchling/permissions/client";
import { api, modeName, usePolicy } from "../../torchling/permissions/client";
import {
  HarnessControls,
  PermissionDialog,
} from "../../torchling/permissions/GrokOrgPermissionsPanel";
import { presentSlashSkill } from "../composer/slash-skill-display";
import { useContextRing } from "./ContextRing";
import { useGoalTarget } from "./GoalTarget";
import type { Proposal } from "./PlanCard";
import { PlanCard } from "./PlanCard";
import type { Draft } from "./TeachCard";
import { TeachCard } from "./TeachCard";

const modes = {
  goal: {
    title: "目标",
    icon: <Target size={16} className="text-tone-jade" />,
    hint: "输入预期结果，在上方填写达成条件，发送时提交意图审查",
  },
  plan: { title: "计划", icon: <Lightbulb size={16} />, hint: "描述任务，先生成分步计划供你确认" },
  teach: {
    title: "教它做一项任务",
    icon: <span className="size-3 rounded-full bg-destructive" />,
    hint: "描述操作步骤、示例和验收标准，提炼成可复用技能",
  },
};
type Mode = keyof typeof modes;
type Item = {
  label: string;
  icon: ReactNode;
  run: () => void;
  hint?: string;
  description?: string;
  group?: string;
  searchText?: string;
};
type Props = {
  botId?: string;
  bindBot?: (id: string, name: string, start: number, end: number) => void;
  caret?: number | null;
  composing?: boolean;
  name?: string;
  text: string;
  change: (s: string) => void;
  channel?: "service" | "supervision";
  conversation?: string;
  field: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  execute?: (text: string, nonce: string) => Promise<boolean>;
  pick?: () => void;
  files?: File[];
  clearFiles?: () => void;
  disabled?: boolean;
  mailMention?: () => void;
  /** False for public service Bots and shared project space Bots. */
  allowWorkbenchModes?: boolean;
};
function useActiveBar({
  bindBot,
  composing,
  caret,
  botId = "",
  text,
  name,
  change,
  field,
  channel,
  conversation,
  execute,
  pick,
  files,
  clearFiles,
  disabled,
  mailMention,
  allowWorkbenchModes: allowWorkbenchModesProp,
}: Props) {
  const enabled = !!botId && import.meta.env.VITE_TORCHLING_V3 === "1";

  const base = `bots/${encodeURIComponent(botId)}`;
  const { query } = usePolicy(`${base}/composer`, enabled);
  const data = query.isError ? undefined : query.data;
  const uid = useQueryUserId();
  const effectiveSessionId =
    conversation ?? (channel === "service" ? data?.conversationId : data?.threadId) ?? "";
  const sessionKey = JSON.stringify([
    uid,
    channel ?? "native",
    data?.spaceId ?? "",
    botId,
    effectiveSessionId,
  ]);
  const generationRef = useRef(0);
  const active = useRef(sessionKey);
  const binding = useRef("");
  const valid = (generation: number) =>
    generation === generationRef.current && active.current === sessionKey;
  const ctx = useContextRing(
    botId,
    enabled ? effectiveSessionId || undefined : undefined,
    data?.spaceId,
  );
  const [mode, setMode] = useState<Mode>();
  const [popup, setPopup] = useState<"more" | "terminal" | "mention" | "slash">();
  const [settings, setSettings] = useState(false);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<Draft>();
  const { mutateAsync, isPending: busy } = useMutation({ mutationFn: processMode });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dismissed, setDismissed] = useState<string>();
  const root = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLElement>(null);
  const [overlayHost, setOverlayHost] = useState<HTMLElement | null>(null);
  const [overlayStyle, setOverlayStyle] = useState<CSSProperties>();
  const file = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const [proposal, setProposal] = useState<Proposal>();
  const [demo, showDemo] = useState<string>();
  const [teachText, setTextMode] = useState(false);
  const [goalId, setGoalId] = useState("");
  const planRequest = useRef<{ value: string; id: string } | undefined>(undefined);
  const cloud = useQuery({
    queryKey: ["composer-computer", uid, data?.spaceId, botId],
    enabled: mode === "teach" && data?.kind === "private" && !!botId && !channel,
    queryFn: () => rpcForSpace(data?.spaceId ?? "").computer.status({ botId }),
    retry: false,
    gcTime: 0,
  });
  const graphical =
    cloud.data &&
    !cloud.isError &&
    !cloud.data.controlledByOther &&
    !runsOnUserMachine(cloud.data) &&
    cloud.data.state !== "error";
  const [plan, setPlan] = useState("");
  const goal = useGoalTarget(data, botId, mode === "goal", busy, sessionKey);
  const resetGoal = goal.reset;
  const sessionRef = useRef(sessionKey);
  useLayoutEffect(() => {
    const previous = sessionRef.current;
    sessionRef.current = sessionKey;
    active.current = sessionKey;
    binding.current = "";
    lock.current = false;
    const prev = JSON.parse(previous) as string[];
    const next = JSON.parse(sessionKey) as string[];
    const sameSurface = prev[0] === next[0] && prev[1] === next[1] && prev[3] === next[3];
    const catalogHydration = sameSurface && (!prev[2] || !prev[4]) && !!next[2] && !!next[4];
    if (previous === sessionKey || catalogHydration) return;
    generationRef.current++;
    setMode(undefined);
    resetGoal();
    setError("");
    setNotice("");
    setDraft(undefined);
    setPopup(undefined);
    setPlan("");
    setProposal(undefined);
    showDemo(undefined);
    setGoalId("");
    setTextMode(false);
    planRequest.current = undefined;
  }, [sessionKey, resetGoal]);
  useLayoutEffect(() => {
    return () => {
      generationRef.current++;
      active.current = "";
    };
  }, []);

  const plans = data?.skills ?? [];
  const allowWorkbenchModes =
    allowWorkbenchModesProp !== false &&
    channel !== "service" &&
    channel !== "supervision" &&
    data?.kind !== "shared" &&
    data?.kind !== "project";
  const previous = useRef(text);
  const terminal = data?.terminal;
  const end = Math.min(caret ?? text.length, text.length);
  const prefix = text.slice(0, end).replace(/＠([^\s/@＠]*)$/u, "@$1");
  const typed =
    composing || disabled || caret === null
      ? null
      : ((bindBot && prefix.endsWith("@") ? /(@)$/u.exec(prefix) : null) ??
        /(?:^|[\s\p{Script=Han}\p{P}])(@)([^\s/@]*)$/u.exec(prefix) ??
        (end === text.length ? /(?:^|\s|[\p{Script=Han}])([/])([^\s/@]*)$/u.exec(text) : null));
  const start = typed && !popup ? end - (typed[2]?.length ?? 0) - 1 : end;
  const menu = composing
    ? undefined
    : (popup ??
      (typed && dismissed !== text ? (typed[1] === "@" ? "mention" : "slash") : undefined));
  const needle = popup ? "" : (typed?.[2]?.toLowerCase() ?? "");
  function focus() {
    requestAnimationFrame(() => field.current?.focus());
  }
  function close() {
    setPopup(undefined);
    setDismissed(text);
    setIndex(0);
  }
  function insert(value: string) {
    change(text.slice(0, start) + value + text.slice(end));
    close();
    focus();
  }
  function select(next: Mode) {
    if (!allowWorkbenchModes) return;
    generationRef.current++;
    binding.current = sessionKey;
    goal.reset();
    setPlan("");
    setTextMode(false);
    setProposal(undefined);
    setGoalId("");
    planRequest.current = undefined;
    setMode(next);
    setDraft(undefined);
    setError("");
    setNotice("");
    insert("");
  }
  const menuOpenRef = useRef(false);
  menuOpenRef.current = Boolean(menu);
  useEffect(() => {
    if (!allowWorkbenchModes && mode) setMode(undefined);
  }, [allowWorkbenchModes, mode]);
  useEffect(() => {
    if (previous.current !== text) {
      previous.current = text;
      setDismissed((current) => (current === undefined ? current : undefined));
      setPopup((current) => (current === undefined ? current : undefined));
      setIndex((current) => (current === 0 ? current : 0));
    }
  }, [text]);
  useEventListener(enabled ? document : null, "pointerdown", (e) => {
    if (!menuOpenRef.current || !(e.target instanceof Node)) return;
    if (
      root.current?.contains(e.target) ||
      overlayRef.current?.contains(e.target) ||
      e.target === field.current
    )
      return;
    close();
  });
  useEventListener(enabled ? window : null, "keydown", (e) => {
    if (
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === "u" &&
      document.activeElement === field.current
    ) {
      e.preventDefault();
      if (!disabled && !busy) attach();
    }
  });
  useEffect(() => {
    if (enabled && menu) void query.refetch();
  }, [enabled, menu, query.refetch]);

  function attach() {
    close();
    if (mode !== "teach" && channel === "service" && !pick) {
      setError("当前岗位未开放附件上传");
      return;
    }
    if (pick && mode !== "teach") pick();
    else file.current?.click();
  }
  const modeItem = (value: Mode): Item => ({
    icon: modes[value].icon,
    label: modes[value].title,
    run: () => select(value),
  });
  const items: Item[] =
    menu === "mention"
      ? [
          ...(mailMention
            ? [
                {
                  group: "邮件与成员",
                  label: "邮件",
                  hint: "引用只读邮件",
                  icon: <AtSign size={16} />,
                  run: () => {
                    mailMention();
                    close();
                    focus();
                  },
                } satisfies Item,
              ]
            : []),
          ...(data?.mentions ?? []),
        ]
          .filter((m) => !("kind" in m) || m.kind !== "文件")
          .map((m) =>
            "run" in m
              ? m
              : {
                  group: mailMention ? "邮件与成员" : "成员",
                  label: m.name,
                  hint: m.kind,
                  icon: m.kind === "文件" ? <FileText size={16} /> : <AtSign size={16} />,
                  run: () => {
                    if (m.kind !== "Bot" || !bindBot) return insert(`@${m.name} `);
                    bindBot(m.id, m.name, start, end);
                    close();
                    focus();
                  },
                },
          )
      : menu === "slash"
        ? [
            {
              label: "压缩上下文",
              icon: <Shrink size={16} />,
              run: () => {
                insert("");
                ctx.preview();
                if (!effectiveSessionId)
                  setNotice("当前会话还没有可压缩的消息，发送至少两轮对话后再试。");
                else if (!data?.spaceId) setNotice("正在读取会话容量，请稍后再试压缩上下文。");
              },
            },
            ...(allowWorkbenchModes
              ? [modeItem("goal"), { ...modeItem("teach"), label: "教它做任务" }, modeItem("plan")]
              : []),
            ...(data?.skills ?? []).map((s) => {
              const display = presentSlashSkill(s);
              return {
                group: "已装备技能",
                icon: <BookOpen size={16} />,
                label: display.title,
                description: display.summary,
                searchText: display.searchText,
                run: () => {
                  setMode(undefined);
                  const prefix =
                    typed && !popup
                      ? text.slice(0, text.length - (typed[2]?.length ?? 0) - 1)
                      : text;
                  change(skillReference(botId, s) + prefix);
                  close();
                  focus();
                },
              } satisfies Item;
            }),
            ...(data?.connectors ?? []).map((c) => ({
              group: "插件 / 连接器",
              label: c,
              icon: <Plug size={16} />,
              run: () => insert(`【连接器 ${c}】 `),
            })),
          ]
        : [
            {
              label: mode === "teach" ? "添加带教示例" : "上传文件 / 图片",
              icon: <Paperclip size={16} />,
              hint: "Ctrl+U",
              run: attach,
            },
          ];
  const rows = items.filter(
    (item) =>
      item.label.toLowerCase().includes(needle) ||
      (item.searchText?.includes(needle) ?? false) ||
      (item.label === "压缩上下文" && "compact".startsWith(needle)),
  );
  function keyDown(e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (!enabled || composing || e.nativeEvent.isComposing || e.keyCode === 229) return false;
    if (e.key === "Escape") {
      close();
      ctx.close();
      return true;
    }
    if (!menu || menu === "terminal") return false;
    if (rows.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      setIndex((index + rows.length + (e.key === "ArrowDown" ? 1 : -1)) % rows.length);
    } else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && rows[index])
      rows[index].run();
    else return false;
    e.preventDefault();
    return true;
  }
  async function prepare(value: string) {
    if (!enabled) return value;
    if (
      lock.current ||
      disabled ||
      active.current !== sessionKey ||
      (mode && binding.current !== sessionKey)
    )
      return null;
    const generation = generationRef.current;
    setError("");
    setNotice("");
    if (!mode && ["/compact", "/压缩上下文"].includes(value.trim().toLowerCase())) {
      close();
      ctx.preview();
      if (!effectiveSessionId) setNotice("当前会话还没有可压缩的消息，发送至少两轮对话后再试。");
      else if (!data?.spaceId) setNotice("正在读取会话容量，请稍后再试压缩上下文。");
      return "";
    }
    if (!mode && !value.trim().startsWith("使用技能「")) return value;
    lock.current = true;
    try {
      const result = await mutateAsync({ value, generation });
      return valid(generation) ? result : null;
    } catch (e) {
      if (valid(generation)) setError(e instanceof Error ? e.message : "请求失败");
      return null;
    } finally {
      if (valid(generation)) lock.current = false;
    }
  }
  async function processMode({ value, generation }: { value: string; generation: number }) {
    const current = () => valid(generation);
    if (!current()) return null;
    if (!allowWorkbenchModes && (mode === "teach" || mode === "goal" || mode === "plan"))
      throw Error("公共服务或项目空间 Bot 不支持此快捷指令，请在私人工作台操作");
    if (mode === "teach") {
      if (!data?.spaceId || !effectiveSessionId || channel || data.kind !== "private")
        throw Error("请在本人私人 Bot 会话中带教");
      if (graphical && !teachText) {
        if (files?.length) throw Error("演示时请先移除普通附件，或选择文字带教并将文本作为示例。");
        showDemo(value);
        return null;
      }
      const refs = await Promise.all((files ?? []).map(readExample));
      if (!current()) return null;
      const card = await api<Draft>(
        `${base}/teach-task`,
        {
          text: [value, ...refs].join("\n"),
          captureSource: "chat_teach",
          threadId: effectiveSessionId,
        },
        "POST",
        undefined,
        data.spaceId,
      );
      if (!current()) return null;
      setDraft(card);
      setMode(undefined);
      clearFiles?.();
      return "";
    }
    if (mode === "goal") {
      if (!effectiveSessionId || binding.current !== sessionKey) throw Error("请先选择当前对话。");
      const result = await goal.save(value, current);
      if (!current()) return null;
      setGoalId(result.id);
      setNotice(result.notice);
      setMode(undefined);
      return result.prompt;
    }
    if (mode === "plan") {
      if (!data?.spaceId || !effectiveSessionId) throw Error("请先选择会话");
      if (files?.length) throw Error("请先移除附件，或在对话中单独提交附件后再制定计划。");
      const text = plan + value;
      if (planRequest.current?.value !== text)
        planRequest.current = { value: text, id: crypto.randomUUID() };
      const result = await api<Proposal>(
        `${base}/plans`,
        { threadId: effectiveSessionId, text, requestId: planRequest.current.id },
        "POST",
        undefined,
        data.spaceId,
      );
      if (current()) {
        setProposal(result);
        setMode(undefined);
      }
      return "";
    }
    const message = value;
    const menu = await api<Catalog>(`${base}/composer`);
    if (!current()) return null;
    if (!selectedSkill(message, botId, menu.skills))
      throw Error("所选技能已换版、停用或无权使用，请从 / 重新选择。");
    setMode(undefined);
    return message;
  }
  async function submit(send: (s: string) => void) {
    const generation = generationRef.current;
    const prepared = await prepare(!text.trim() && files?.length && !mode ? "请查看附件" : text);
    if (!valid(generation) || prepared === null) return;
    if (prepared) send(prepared);
    else change("");
  }
  const placeholder = enabled
    ? mode
      ? mode === "goal" && goal.target
        ? "记录本轮进展、完成的里程碑和下一步"
        : modes[mode].hint
      : `给 ${name || "Bot"} 发消息，输入 @ 提及或 / 唤起技能与指令`
    : undefined;
  const chip = (visibility: string) =>
    mode ? (
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className={`${visibility} rounded-full`}
        aria-label={`关闭${modes[mode].title}模式`}
        disabled={busy}
        onClick={() => {
          generationRef.current++;
          binding.current = "";
          goal.reset();
          setMode(undefined);
          setNotice("");
          setError("");
        }}
      >
        {modes[mode].icon}
        <span className="truncate">{modes[mode].title}</span>
        <X size={13} />
      </Button>
    ) : null;
  const info =
    enabled && (proposal || draft || notice || error || busy || mode) ? (
      <div
        className={
          "col-span-full w-full min-w-0 pb-2 " +
          (proposal ||
          draft ||
          notice ||
          error ||
          busy ||
          mode === "goal" ||
          mode === "plan" ||
          mode === "teach"
            ? ""
            : "sm:hidden")
        }
      >
        {chip("sm:hidden")}
        {goal.picker}
        {mode === "teach" && (
          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2 rounded-xl bg-card px-2 py-2">
            <Button
              type="button"
              size="sm"
              disabled={!graphical || busy}
              variant={graphical && !teachText ? "secondary" : "ghost"}
              onClick={() => setTextMode(false)}
            >
              在云电脑演示操作（推荐）
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy}
              variant={!graphical || teachText ? "secondary" : "ghost"}
              onClick={() => setTextMode(true)}
            >
              口语文字描述规则
            </Button>
            <p className="text-caption text-muted-foreground">
              {graphical && !teachText
                ? "输入任务目标，发送后确认录制"
                : cloud.isFetching
                  ? "正在核对云电脑…"
                  : "描述步骤和示例，生成草案后只读试跑"}
            </p>
          </div>
        )}
        {demo && data?.spaceId && (
          <PersonalDemonstration
            key={sessionKey}
            spaceId={data.spaceId}
            botId={botId}
            goal={demo}
            onCancel={(reason) => {
              showDemo(undefined);
              if (reason) {
                setError(reason);
                setTextMode(true);
              }
            }}
            onDraft={(skill) => {
              showDemo(undefined);
              setMode(undefined);
              setDraft({
                draftId: skill.id,
                recording: true,
                revision: 1,
                draft: { name: skill.name || skill.goal.slice(0, 80), playbook: skill.playbook },
              });
              change("");
            }}
          />
        )}
        {proposal && data?.spaceId && (
          <PlanCard
            value={proposal}
            base={base}
            spaceId={data.spaceId}
            threadId={effectiveSessionId}
            close={() => setProposal(undefined)}
            edit={() => {
              const value = proposal.card.goal;
              select("plan");
              change(value);
            }}
            execute={
              execute
                ? async (text, nonce) =>
                    active.current === sessionKey && (await execute(text, nonce))
                : undefined
            }
          />
        )}
        {mode === "plan" && (
          <div className="px-2 text-body-sm text-muted-foreground">
            {plans.length ? (
              <div className="flex items-center gap-2">
                <span className="shrink-0">可选技能</span>
                <OptionSelect
                  aria-label="计划技能"
                  value={plans.some((s) => skillReference(botId, s) === plan) ? plan : null}
                  placeholder="内置计划"
                  onValueChange={setPlan}
                  options={plans.map((s) => ({
                    value: skillReference(botId, s),
                    label: presentSlashSkill(s).title,
                  }))}
                />
              </div>
            ) : channel === "service" ? (
              "仅生成方案，不能执行写操作"
            ) : (
              "使用内置计划，批准前不会执行操作"
            )}
          </div>
        )}
        {busy && (
          <p role="status" className="animate-pulse px-3 py-2 text-body-sm text-muted-foreground">
            {mode === "teach"
              ? "正在提炼示教步骤…"
              : mode === "goal"
                ? "正在保存目标…"
                : mode === "plan"
                  ? "正在生成计划…"
                  : "正在核对技能版本…"}
          </p>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {notice && (
          <div role="status" className="flex items-center gap-2 px-2 text-body-sm">
            <CheckCircle2 size={16} className="text-tone-jade" />
            {notice}
            {goalId && data?.spaceId && (
              <SpaLink
                className="shrink-0 text-action-fill"
                to={`/w/tasks/goals?${new URLSearchParams({ spaceId: data.spaceId, goalId })}`}
              >
                查看目标
              </SpaLink>
            )}
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="关闭提示"
              onClick={() => setNotice("")}
            >
              <X size={14} />
            </Button>
          </div>
        )}
        {draft && (
          <TeachCard
            key={draft.draftId}
            spaceId={data?.spaceId ?? ""}
            threadId={effectiveSessionId}
            value={draft}
            base={base}
            close={() => setDraft(undefined)}
            saved={(msg) => {
              setDraft(undefined);
              setNotice(msg);
            }}
          />
        )}
      </div>
    ) : null;
  function toggle(next: typeof popup) {
    ctx.close();
    if (menu === next) close();
    else {
      setIndex(0);
      setPopup(next);
      if (next !== "mention") focus();
    }
  }
  useLayoutEffect(() => {
    if (!enabled || !menu) {
      setOverlayHost(null);
      setOverlayStyle(undefined);
      return;
    }
    const bar = root.current;
    if (!bar) return;
    const stack = bar.closest<HTMLElement>("[data-composer-stack]");
    const composer = bar.closest<HTMLElement>("[data-testid='composer-bar']");
    const capsules = stack?.querySelector<HTMLElement>("[data-composer-capsules]");
    const host = stack ?? composer ?? bar;
    setOverlayHost(host);
    const place = () => {
      const hostRect = host.getBoundingClientRect();
      const anchor = (capsules ?? composer ?? bar).getBoundingClientRect();
      const gap = 12;
      const bottom = Math.max(gap, hostRect.bottom - anchor.top + gap);
      const available = Math.max(96, anchor.top - gap - 8);
      setOverlayStyle({
        position: "absolute",
        bottom,
        marginBottom: 0,
        maxHeight: Math.min(available, window.innerHeight * 0.55, window.innerHeight - 32),
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [enabled, menu]);
  const overlay =
    menu && enabled ? (
      <section
        ref={overlayRef}
        aria-label="快捷操作"
        data-overlay-lift="12"
        data-overlay-anchor={
          overlayHost?.querySelector("[data-composer-capsules]") ? "capsules" : "composer"
        }
        style={overlayStyle}
        className={
          "pointer-events-auto absolute -left-1 z-50 max-h-[min(55dvh,calc(100dvh-8rem))] max-w-[min(82vw,calc(100vw-7rem))] overflow-y-auto rounded-2xl border bg-popover text-body-sm text-popover-foreground shadow-lg " +
          (overlayStyle ? "" : "bottom-[calc(100%+12px)] mb-4 ") +
          (menu === "terminal" ? "w-80 p-4" : "w-72 p-1.5")
        }
      >
        {menu === "terminal" ? (
          <HarnessControls
            botId={botId}
            expand={() => {
              close();
              setSettings(true);
            }}
          />
        ) : (
          <>
            {menu === "mention" ? (
              <MentionHelp loading={query.isLoading} empty={!rows.length} />
            ) : (
              menu !== "more" && (
                <p className="px-2 py-1.5 text-caption font-medium text-muted-foreground">
                  快捷指令
                </p>
              )
            )}
            {rows.map((item, i) => (
              <div key={item.label + String(i)}>
                {item.group && item.group !== rows[i - 1]?.group && (
                  <p className="mx-2 mt-1 border-t pb-1 pt-2 text-caption text-muted-foreground">
                    {item.group}
                  </p>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  className={
                    "h-auto w-full justify-start gap-3 rounded-xl px-2.5 py-2 " +
                    (item.description ? "items-start " : "items-center ") +
                    (i === index ? "bg-muted" : "")
                  }
                  onPointerMove={() => setIndex(i)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={item.run}
                >
                  <span
                    className={
                      "grid size-5 shrink-0 place-items-center " +
                      (item.description ? "mt-0.5" : "")
                    }
                  >
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block truncate">{item.label}</span>
                    {item.description && (
                      <span className="block truncate text-caption font-normal text-muted-foreground">
                        {item.description}
                      </span>
                    )}
                  </span>
                  {item.hint && (
                    <span className="shrink-0 text-caption font-normal text-muted-foreground">
                      {item.hint}
                    </span>
                  )}
                </Button>
              </div>
            ))}
            {menu !== "mention" && !rows.length && (
              <p className="p-3 text-body-sm text-muted-foreground">
                {query.isLoading
                  ? "正在加载…"
                  : query.isError
                    ? "快捷指令暂时无法加载，仍可继续输入。"
                    : "无匹配项"}
              </p>
            )}
          </>
        )}
      </section>
    ) : null;
  const toolbar = enabled ? (
    <div ref={root} className="relative col-start-1 row-start-2 flex min-w-0 items-center gap-1">
      <input
        ref={file}
        type="file"
        hidden
        accept={attachmentPickerAccept(typeof navigator === "undefined" ? "" : navigator.userAgent)}
        onChange={async (e) => {
          const example = e.target.files?.[0];
          e.target.value = "";
          if (!example) return;
          try {
            insert(`\n${await readExample(example)}\n`);
          } catch (e) {
            setError(e instanceof Error ? e.message : "无法读取附件");
          }
        }}
      />
      <Button
        aria-label="快捷菜单"
        type="button"
        disabled={disabled || busy}
        size="icon"
        variant="outline"
        className="rounded-full"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => attach()}
      >
        <Plus size={17} />
      </Button>
      {terminal && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="rounded-full"
          aria-label={`终端授权，${modeName[terminal.mode]}`}
          onClick={() => toggle("terminal")}
        >
          <ShieldCheck size={16} />
          <span className="hidden sm:inline">{modeName[terminal.mode]}</span>
        </Button>
      )}
      {mode ? (
        chip("max-sm:hidden")
      ) : (
        <>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="提及同事、Bot 或文件"
            disabled={disabled || busy}
            className="shrink-0 rounded-full text-muted-foreground"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => toggle("mention")}
          >
            <AtSign size={15} />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="技能与指令"
            disabled={disabled || busy}
            className="shrink-0 rounded-full text-muted-foreground"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => toggle("slash")}
          >
            <Slash size={14} />
          </Button>
        </>
      )}
      {overlay && (overlayHost ? createPortal(overlay, overlayHost) : overlay)}
      {settings && <PermissionDialog close={() => setSettings(false)} />}
    </div>
  ) : null;
  return {
    enabled,
    toolbar,
    documentMention:
      enabled && menu === "mention"
        ? { start, end, query: popup ? "" : (typed?.[2] ?? ""), close, focus }
        : undefined,
    info,
    withRing: (picker: ReactNode) =>
      enabled ? (
        <>
          {picker}
          {ctx.ring}
        </>
      ) : (
        picker
      ),
    ring: enabled ? ctx.ring : null,
    placeholder,
    prepare,
    submit,
    keyDown,
    busy,
  };
}
// The standalone composer is also shipped without the Torchling query providers.
function useStandaloneBar({ text }: Props): ReturnType<typeof useActiveBar> {
  return {
    enabled: false,
    toolbar: null,
    documentMention: undefined,
    info: null,
    ring: null,
    placeholder: undefined,
    busy: false,
    keyDown: () => false,
    withRing: (picker) => picker,
    prepare: async (value) => value,
    submit: async (send) => send(text),
  };
}
export const useQuickBar =
  import.meta.env.VITE_TORCHLING_V3 === "1" ? useActiveBar : useStandaloneBar;
async function readExample(file: File) {
  if (
    file.size > 16000 ||
    !(/\.(txt|md|csv|json)$/i.test(file.name) || file.type.startsWith("text/"))
  )
    throw Error("示例支持 16 KB 以内的文本、Markdown、CSV 或 JSON 文件");
  return `参考附件「${file.name}」\n${await file.text()}`;
}
