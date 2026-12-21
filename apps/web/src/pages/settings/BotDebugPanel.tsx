import { useNow, useTimeout } from "@rakazo/chat-ui/hooks";
import { bestEffort } from "@rakazo/logging/best-effort";
import { Button, Input, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import { useCallback, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { Notice } from "../../components/Notice";
import { SettingsCard } from "../../components/settings/SettingsRows";
import { downloadArtifactBytes } from "../../lib/pages/artifact-open";
import { withSpaceHeaders as scopedHeaders } from "../../lib/query/rpc";
import { useRunSignals } from "../../lib/query/use-run-signals";
import { useEventListener } from "../../lib/use-event-listener";
import { ManagementDebug } from "../../stage-a/schedule/DebugAction";
import {
  checkDebugResponse,
  debugSignal,
  useDebugAccess,
} from "../../stage-a/schedule/debug-session";
import { Snapshot } from "../../stage-a/schedule/LegacySnapshot";
import type { Action, Data, Delegation, Row, Settings, Trace, Turn } from "./bot-debug-events";
import { eventText, phases, states, taskStates } from "./bot-debug-events";
import { PromptComparison } from "./PromptComparison";

export const debugPath = (org: string) =>
  `/api/v1/torchling/bot-debug?org=${encodeURIComponent(org)}`;
async function debugResponse(response: Response, access: AbortSignal) {
  checkDebugResponse(response, access);
  if (response.status === 401) throw Error("登录已过期，请重新登录后打开调试窗口。");
  if (response.status === 403) throw Error("当前账号没有查看这项调试记录的权限。");
  const raw = await response.text();
  if (!raw.trim()) throw Error("调试服务未返回数据，请稍后重试。");
  try {
    return JSON.parse(raw);
  } catch {
    throw Error("调试服务返回了无法读取的数据，请稍后重试。");
  }
}
export function BotDebugPanel(props: { org: string; home?: string; managed?: boolean }) {
  const generation = useDebugAccess();
  return generation === null ? null : <PersonalDebug key={generation} {...props} />;
}
function PersonalDebug({ org, home, managed }: { org: string; home?: string; managed?: boolean }) {
  const withSpaceHeaders = (init?: HeadersInit) => scopedHeaders(init, home);
  const fieldId = useId();
  const [reason, setReason] = useState("核对本人 Bot 的对话与执行过程"),
    [rows, setRows] = useState<Row[] | null>(null);
  const [retryLoad, reload] = useState(0);
  const [chats, setChats] = useState<{ id: string; bot: string; name: string }[]>([]);
  const [thread, setThread] = useState(""),
    [count, setCount] = useState(5);
  const [mode, setMode] = useState<"history" | "live">("history");
  const [turns, setTurns] = useState<Turn[]>([]),
    [picked, setPicked] = useState("");
  const [chatText, setChatText] = useState<
    { id: string; role: string; at: string; text: string }[] | null
  >(null);
  const [preview, setPreview] = useState<{ id: string; text: string } | null>(null);
  const [timeline, setTimeline] = useState<Trace[]>([]),
    [refresh, setRefresh] = useState(0);
  const [stopping, setStopping] = useState(false);
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  useEventListener(document, "visibilitychange", () =>
    setVisible(document.visibilityState === "visible"),
  );
  const [phase, setPhase] = useState<"dispatch" | "sdk_result">("dispatch");
  const ownedSession = useRef<string | null>(null),
    epoch = useRef(0);
  const [delegations, setDelegations] = useState<Delegation[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [selected, setSelected] = useState(""),
    [payload, setPayload] = useState<Record<string, unknown> | null>(null);
  const [term, setTerm] = useState(""),
    [query, setQuery] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    setError("");
    const access = debugSignal();
    fetch(debugPath(org), {
      headers: withSpaceHeaders(),
      cache: "no-store",
      signal: AbortSignal.any([ctrl.signal, access, AbortSignal.timeout(15000)]),
    })
      .then((r) => debugResponse(r, access))
      .then((d) => {
        if (ctrl.signal.aborted) return;
        if (!d.allowed) {
          setError("当前账号没有该私人空间的调试权限。");
          return;
        }
        if (d.allowed) {
          setSettings(d);
          setChats(d.conversations);
          const currentBot = location.pathname.match(/^\/app\/([^/]+)\/?$/)?.[1];
          const live = d.captureUntil && Date.parse(d.captureUntil) > Date.now();
          setThread(
            (live && d.captureThread) ||
              d.conversations.find((t: { bot: string }) => t.bot === currentBot)?.id ||
              d.conversations[0]?.id ||
              "",
          );
          if (live) {
            setCount(d.captureRounds);
            setMode("live");
          }
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setError("暂时无法读取调试会话，请稍后重试。");
      });
    return () => ctrl.abort();
  }, [org, home, retryLoad]);
  const stopOnClose = useCallback(() => {
    const id = ownedSession.current;
    if (!id) return;
    ownedSession.current = null;
    void bestEffort(
      "Stop debug capture on close",
      fetch(debugPath(org), {
        method: "POST",
        keepalive: true,
        headers: scopedHeaders({ "content-type": "application/json" }, home),
        body: JSON.stringify({ action: "stop", reason: "关闭调试窗口", captureId: id }),
      }).then((response) => {
        if (!response.ok) throw Error(`HTTP ${response.status}`);
      }),
    );
  }, [org, home]);
  useEventListener(window, "pagehide", stopOnClose);
  useEffect(() => stopOnClose, [stopOnClose]);
  function clear() {
    setPayload(null);
    setQuery("");
    setTerm("");
    setNotice("");
  }
  async function act(action: Action, bodyPhase = phase) {
    if (!reason.trim() || busy) return;
    const ticket = epoch.current;
    if (action === "stop") setStopping(true);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const single = ["detail", "copy", "export", "search"].includes(action);
      const access = debugSignal();
      const r = await fetch(debugPath(org), {
        signal: access,
        method: "POST",
        cache: "no-store",
        headers: withSpaceHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({
          action,
          reason,
          thread,
          turns: count,
          mode,
          captureId: settings?.captureId ?? undefined,
          phase: bodyPhase,
          attempt: single ? selected : undefined,
        }),
      });
      const d: Data = await debugResponse(r, access);
      if (access.aborted || (single && ticket !== epoch.current)) return;
      if (!r.ok) {
        clear();
        if (r.status === 403) {
          setRows(null);
          setSelected("");
        }
        throw Error(d.error || "读取调试记录失败");
      }
      if (d.canView !== undefined) setSettings(d as Settings);
      if (d.rows) {
        setRows(d.rows);
        setDelegations(d.delegations ?? []);
        clear();
        if (!d.rows.some((row) => row.attempt === selected)) setSelected(d.rows[0]?.attempt ?? "");
      }
      if (action === "start" && d.captureId) {
        ownedSession.current = d.captureId;
        setPicked("");
        setMode("live");
        setRefresh((i) => i + 1);
      }
      if (action === "stop") {
        ownedSession.current = null;
        setMode("history");
        setRefresh((i) => i + 1);
      }
      if (action === "start" || action === "stop")
        setNotice(
          action === "start"
            ? "已开始采集。现在可回到自己的 Bot 发送消息。"
            : "已停止采集新请求正文。",
        );
      if (d.payload) {
        const json = JSON.stringify(d.payload, null, 2);
        if (action === "copy") {
          await navigator.clipboard.writeText(json);
          setNotice(phase === "sdk_result" ? "已复制模型输出 JSON" : "已复制模型请求 JSON");
        } else if (action === "export") {
          downloadArtifactBytes(
            `torchling-${phase}-${selected}.json`,
            "application/json",
            new TextEncoder().encode(json),
          );
        } else {
          setPhase(bodyPhase);
          setPayload(d.payload);
          setQuery(action === "search" ? term.trim() : "");
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
    } finally {
      if (action === "stop") setStopping(false);
      setBusy(false);
    }
  }
  const groups = new Map<string, Row[]>();
  for (const row of rows ?? []) {
    const g = groups.get(row.attempt);
    if (g) g.push(row);
    else groups.set(row.attempt, [row]);
  }
  const events = (groups.get(selected) ?? []).slice().sort((a, b) => a.at.localeCompare(b.at));
  const request = events.find((e) => e.phase === "dispatch"),
    current = request ?? events[0];
  const captureId = settings?.captureId;
  const expires = settings?.captureUntil ? Date.parse(settings.captureUntil) : 0;
  const now = useNow(expires > Date.now() ? 1000 : null);
  const active = expires > now && expires > Date.now();
  const watching = mode === "live" && !!captureId && active && visible && !stopping;
  const reading = useRef(false);
  const [nextRead, setNextRead] = useState<{ delay: number } | null>(null);
  const canReadLive = () =>
    watching && document.visibilityState === "visible" && Date.now() < expires;
  const stillWatching = useEffectEvent(canReadLive);
  const refreshView = () => {
    if (!reading.current && canReadLive()) setRefresh((i) => i + 1);
  };
  useRunSignals(refreshView, watching, home);
  // Heartbeats do not renew a capture. Wait for each live view to settle before scheduling another.
  useTimeout(refreshView, watching && nextRead ? nextRead.delay : null, nextRead);
  useEffect(() => {
    if (!thread || !reason.trim() || count < 1 || (mode === "live" && !watching)) return;
    const ctrl = new AbortController();
    reading.current = true;
    setNextRead(null);

    const read = async () => {
      try {
        const access = debugSignal();
        const response = await fetch(debugPath(org), {
          method: "POST",
          cache: "no-store",
          signal: AbortSignal.any([ctrl.signal, access, AbortSignal.timeout(15000)]),
          headers: withSpaceHeaders({ "content-type": "application/json" }),
          body: JSON.stringify({
            action: "view",
            thread,
            turns: count,
            mode,
            captureId: captureId ?? undefined,
            message: picked || undefined,
            reason,
          }),
        });
        const data = (await debugResponse(response, access)) as Data;
        if (!response.ok) throw Error(data.error || "无法读取对话记录");
        if (ctrl.signal.aborted || (mode === "live" && !stillWatching())) return;
        setError("");
        setPreview(
          data.canView && data.message && data.preview
            ? { id: data.message, text: data.preview }
            : null,
        );
        setTurns(data.turns ?? []);
        setRows(data.rows ?? []);
        setTimeline(data.timeline ?? []);
        setDelegations(data.delegations ?? []);
        setSelected((prev) =>
          data.rows?.some((row) => row.attempt === prev) ? prev : (data.rows?.[0]?.attempt ?? ""),
        );
        if (!data.canView) {
          setPayload(null);
          setChatText(null);
        }
        if (data.canView !== undefined) setSettings(data as Settings);
        if (watching) setNextRead({ delay: 2000 });
      } catch (e) {
        if (!ctrl.signal.aborted) {
          setRows(null);
          setTurns([]);
          setTimeline([]);
          setDelegations([]);
          setPayload(null);
          setChatText(null);
          setPreview(null);
          setError(e instanceof Error ? e.message : "读取失败");
          if (watching) setNextRead({ delay: 4000 });
        }
      } finally {
        if (!ctrl.signal.aborted) reading.current = false;
      }
    };
    void read();
    return () => {
      ctrl.abort();
      reading.current = false;
    };
  }, [org, home, thread, count, mode, captureId, picked, reason, refresh, watching]);
  useEffect(() => {
    epoch.current++;
    setPayload(null);
    setQuery("");
  }, [selected, thread, picked, mode]);
  const trace: Trace[] = [...timeline];
  const source = turns.find((t) => t.message === picked) ?? turns[0];
  if (source)
    trace.push({ kind: "收到用户消息", at: source.at, data: { message: source.message } });
  for (const r of rows ?? []) {
    trace.push({
      kind: phases[r.phase] ?? r.phase,
      at: r.at,
      data: {
        bot: r.name,
        provider: r.provider,
        model: r.model,
        run: r.run,
        attempt: r.attempt,
        http: r.status,
      },
    });
  }
  for (const d of delegations) {
    trace.push({
      kind: d.decision === "denied" ? "派工被拒绝" : "发起委派",
      at: d.created_at,
      data: {
        from: d.initiator,
        to: d.kind === "openhands" ? "OpenHands" : d.executor,
        role: d.role_name,
        plan: d.id,
        decision: d.decision,
      },
    });
    if (d.returned_at)
      trace.push({
        kind: "结果回到主 Bot",
        at: d.returned_at,
        data: { to: d.initiator, run: d.return_run, message: d.result_message },
      });
  }
  const currentTurn = source;
  const botName = chats.find((chat) => chat.id === thread)?.name ?? "当前 Bot";
  const visiblePreview =
    source && settings?.canView && preview?.id === source.message ? preview.text : undefined;
  useEffect(() => {
    epoch.current++;
    setChatText(null);
  }, [currentTurn?.message]);
  async function showTranscript() {
    if (!currentTurn) return;
    const ticket = epoch.current;
    setBusy(true);
    try {
      const access = debugSignal();
      const r = await fetch(debugPath(org), {
        signal: access,
        method: "POST",
        headers: withSpaceHeaders({ "content-type": "application/json" }),
        cache: "no-store",
        body: JSON.stringify({
          action: "transcript",
          reason,
          thread,
          message: currentTurn.message,
        }),
      });
      const d = await debugResponse(r, access);
      if (access.aborted) return;
      if (ticket !== epoch.current) return;
      if (!r.ok) throw Error(d.error || "读取会话失败");
      setChatText(d.transcript);
    } catch (e) {
      setError(e instanceof Error ? e.message : "读取失败");
    } finally {
      setBusy(false);
    }
  }

  if (!settings)
    return (
      <section className="space-y-3">
        <SectionHeading as="h2" variant="heading">
          Bot 上下文调试
        </SectionHeading>
        {error ? <Notice tone="error">{error}</Notice> : <p role="status">正在核验调试权限…</p>}
        {error && <Button onClick={() => reload((v) => v + 1)}>重试</Button>}
      </section>
    );
  const disabled = busy || !reason.trim() || !thread;
  return (
    <section className="space-y-4" data-testid="bot-debug-center">
      {!managed && <ManagementDebug />}
      <header>
        <SectionHeading variant="heading">Bot 上下文调试</SectionHeading>
        <p className="text-body-sm text-muted-foreground">
          可按授权查看私人空间或组织 Bot
          的调试记录。在原聊天窗口继续对话，即可在这里查看模型调用和执行记录。请求与输出快照保留 24
          小时。
        </p>
      </header>
      <div className="flex flex-wrap items-end gap-3">
        <label htmlFor={`${fieldId}-session`} className="grid gap-1 text-label">
          调试会话
          <OptionSelect
            id={`${fieldId}-session`}
            aria-label="调试会话"
            value={thread || null}
            onValueChange={(value) => {
              setThread(value);
              setPicked("");
              setRows(null);
            }}
            options={chats.map((c) => ({ value: c.id, label: c.name }))}
            disabled={active || busy}
            className="w-56"
          />
        </label>
        <label className="grid gap-1 text-label">
          对话轮数
          <input
            className="w-20 rounded-lg border bg-background p-2"
            type="number"
            min={1}
            max={50}
            value={count || ""}
            disabled={!!active || busy}
            onChange={(e) =>
              setCount(Math.max(0, Math.min(50, Math.trunc(Number(e.target.value)))))
            }
            onBlur={() => {
              if (count < 1) setCount(1);
            }}
          />
        </label>
        <label
          htmlFor={`${fieldId}-reason`}
          className="grid min-w-0 basis-72 grow gap-1 text-label"
        >
          调试用途
          <Input
            id={`${fieldId}-reason`}
            aria-label="调试用途"
            className="w-full px-2 text-body-sm md:px-3 md:text-body"
            disabled={!!active || busy}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <Button
          variant="outline"
          disabled={disabled || !!active || count < 1}
          onClick={() => {
            setMode("history");
            setRefresh((i) => i + 1);
          }}
        >
          回看最近 {count} 轮
        </Button>
        {settings?.canView && (
          <Button
            disabled={busy || (!active && (disabled || count < 1))}
            onClick={() => void act(active ? "stop" : "start")}
          >
            {active ? "停止采集" : `采集接下来 ${count} 轮`}
          </Button>
        )}
        {mode === "live" && active && (
          <Button variant="ghost" disabled={busy} onClick={refreshView}>
            刷新记录
          </Button>
        )}
      </div>
      <p className="text-body-sm text-muted-foreground" role="status">
        {mode === "live" ? (
          active ? (
            <>
              {turns.length === count
                ? "已收满轮数，继续跟踪这些轮次的回传"
                : `采集中，已收到 ${turns.length} / ${count} 轮`}
              <span className="ms-2 text-muted-foreground">
                当前采集有效至 {new Date(expires).toLocaleTimeString()}
              </span>
            </>
          ) : (
            "采集已结束"
          )
        ) : (
          <>
            历史回看
            <span className="ms-2 text-muted-foreground">
              未开启采集的轮次可查看已留存的执行记录。
            </span>
          </>
        )}
      </p>
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <p>{notice}</p>}
      {turns.length > 0 && (
        <label htmlFor={`${fieldId}-turn`} className="block space-y-1 text-label">
          对话轮次
          <OptionSelect
            id={`${fieldId}-turn`}
            aria-label="对话轮次"
            value={picked}
            onValueChange={(value) => {
              setPicked(value);
              setRows(null);
            }}
            options={[
              { value: "", label: "跟随最新一轮" },
              ...turns.map((t, i) => ({
                value: t.message,
                label: `第 ${turns.length - i} 轮（${new Date(t.at).toLocaleString()}）`,
              })),
            ]}
          />
        </label>
      )}
      {currentTurn && settings?.canView && (
        <div>
          <Button disabled={disabled} variant="outline" onClick={() => void showTranscript()}>
            查看本轮对话内容
          </Button>
          {chatText && (
            <div className="space-y-2">
              {chatText.map((m) => (
                <p key={m.id} className="whitespace-pre-wrap break-words text-body-sm">
                  <strong>{m.role === "user" ? "你" : botName}</strong>
                  <span className="ms-2">{m.text || "本条消息没有文本正文"}</span>
                </p>
              ))}
              <details>
                <summary>本轮消息的原始 JSON</summary>
                <section aria-label="会话输入输出 JSON">
                  <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted p-3 text-caption">
                    {JSON.stringify(chatText, null, 2)}
                  </pre>
                </section>
              </details>
            </div>
          )}
        </div>
      )}
      {trace.length > 0 && (
        <section className="space-y-2">
          <SectionHeading as="h4">执行时间线</SectionHeading>
          <ol>
            {trace
              .sort((a, b) => a.at.localeCompare(b.at))
              .map((e, i) => (
                <li key={i} className="text-body-sm">
                  <div className="border-b py-2">
                    <p className="text-caption text-muted-foreground">
                      {new Date(e.at).toLocaleString()}
                      <span className="ms-2 text-muted-foreground">{e.kind}</span>
                    </p>
                    <p>{eventText(e, botName, visiblePreview, !!settings?.canView)}</p>
                    <details className="text-caption text-muted-foreground">
                      <summary>技术详情</summary>
                      <pre className="overflow-auto">{JSON.stringify(e.data, null, 2)}</pre>
                    </details>
                  </div>
                </li>
              ))}
          </ol>
        </section>
      )}
      {rows && (
        <section className="space-y-2" aria-label="任务委派">
          <SectionHeading as="h4">任务委派</SectionHeading>
          {!delegations.length && (
            <p className="text-caption text-muted-foreground">当前范围还没有委派记录。</p>
          )}
          {delegations.map((d) => (
            <details key={d.id} className="rounded-lg border p-3 text-body-sm">
              <summary>
                {d.initiator} → {d.kind === "openhands" ? "OpenHands" : d.executor}
                <span className="ms-2 text-muted-foreground">
                  {d.decision === "denied"
                    ? "派工已拒绝"
                    : d.returned_at
                      ? "结果已送回"
                      : (taskStates[d.child_state ?? d.gateway_state ?? "queued"] ?? "等待回执")}
                </span>
              </summary>
              <div className="mt-2 space-y-1 break-all">
                <p>
                  发起人 {d.requester}
                  <span className="ms-2 text-muted-foreground">派工 {d.initiator}</span>
                  <span className="ms-2 text-muted-foreground">
                    {new Date(d.created_at).toLocaleString()}
                  </span>
                </p>
                <p>
                  {d.plan_version ? (
                    <>
                      执行计划 V{d.plan_version}
                      <span className="ms-2 text-muted-foreground">{d.id}</span>
                    </>
                  ) : (
                    <>
                      历史委派<span className="ms-2 text-muted-foreground">无执行计划记录</span>
                    </>
                  )}
                </p>
                {d.plan_version && (
                  <>
                    <p>
                      派工判定 {d.decision === "admitted" ? "通过" : "拒绝"}
                      <span className="ms-2 text-muted-foreground">{d.decision_reason}</span>
                    </p>
                    <p>
                      执行岗位 {d.role_name ?? "未绑定"}
                      <span className="ms-2 text-muted-foreground">发起任务 {d.origin_task}</span>
                    </p>
                  </>
                )}
                {d.decision !== "denied" && (
                  <p>
                    执行 {d.kind === "openhands" ? `OpenHands，经 ${d.executor}` : d.executor}
                    <span className="ms-2 text-muted-foreground">
                      {d.terminal_status ??
                        taskStates[d.child_state ?? d.gateway_state ?? "queued"] ??
                        "等待回执"}
                    </span>
                  </p>
                )}
                <p>
                  原始运行 {d.parent_run}
                  {d.child_run && (
                    <span className="ms-2 text-muted-foreground">执行运行 {d.child_run}</span>
                  )}
                  {d.external_task && (
                    <span className="ms-2 text-muted-foreground">网关任务 {d.external_task}</span>
                  )}
                </p>
                {d.decision !== "denied" && (
                  <p>
                    {d.returned_at
                      ? "结果已于 " +
                        new Date(d.returned_at).toLocaleString() +
                        " 送回 " +
                        d.initiator +
                        " 的原会话"
                      : "尚未收到可回传的结果"}
                  </p>
                )}
                {d.result_message && (
                  <p>
                    回传消息 {d.result_message}
                    <span className="ms-2 text-muted-foreground">汇总运行 {d.return_run}</span>
                    <span className="ms-2 text-muted-foreground">
                      {taskStates[d.summary_state ?? "queued"] ?? d.summary_state}
                    </span>
                  </p>
                )}
              </div>
            </details>
          ))}
        </section>
      )}
      {rows?.length === 0 && <p>当前筛选范围没有模型请求记录。</p>}
      {groups.size > 0 && (
        <div className="space-y-3">
          <label htmlFor={`${fieldId}-call`} className="block space-y-1">
            <span className="text-label">模型调用</span>
            <OptionSelect
              id={`${fieldId}-call`}
              aria-label="模型调用"
              value={selected}
              onValueChange={(value) => {
                clear();
                setSelected(value);
              }}
              options={[
                { value: "", label: "选择一次调用（最近 100 条事件）" },
                ...Array.from(groups, ([value, g]) => {
                  const call = g[0]!;
                  const kind = call.run.endsWith("/tier-retry")
                    ? "重试意图判断"
                    : call.run.endsWith("/tier")
                      ? "意图判断"
                      : "执行调用";
                  return {
                    value,
                    label:
                      call.name +
                      "（" +
                      call.model +
                      "）" +
                      kind +
                      " " +
                      new Date(call.at).toLocaleString(),
                  };
                }),
              ]}
              disabled={busy}
            />
          </label>
          {current && (
            <SettingsCard className="space-y-3">
              <SectionHeading as="h4">
                {current.provider === current.model ? (
                  current.model
                ) : (
                  <>
                    {current.provider}
                    <span className="ms-2 text-muted-foreground">{current.model}</span>
                  </>
                )}
              </SectionHeading>
              <ol className="space-y-1 text-body-sm">
                {events.map((e) => (
                  <li key={e.phase}>
                    {new Date(e.at).toLocaleTimeString()}
                    <span className="ms-2 text-muted-foreground">{phases[e.phase] ?? e.phase}</span>
                    {e.status ? (
                      <span className="ms-2 text-muted-foreground">HTTP {e.status}</span>
                    ) : null}
                    {e.wire_info.finishReason && (
                      <span className="ms-2 text-muted-foreground">{e.wire_info.finishReason}</span>
                    )}
                    {e.wire_info.usage && (
                      <p>
                        SDK 用量
                        <span className="ms-2 text-muted-foreground">
                          输入 {e.wire_info.usage.input}
                        </span>
                        <span className="ms-2 text-muted-foreground">
                          输出 {e.wire_info.usage.output}
                        </span>
                        <span className="ms-2 text-muted-foreground">
                          缓存读取 {e.wire_info.usage.cacheRead}
                        </span>
                        <span className="ms-2 text-muted-foreground">
                          缓存写入 {e.wire_info.usage.cacheWrite}
                        </span>
                      </p>
                    )}
                    {!!e.wire_info.toolNames?.length && (
                      <p>
                        模型请求调用的工具
                        <span className="ms-2 text-muted-foreground">
                          {e.wire_info.toolNames.join("、")}
                        </span>
                      </p>
                    )}
                  </li>
                ))}
              </ol>
              {settings?.canView && request && (
                <PromptComparison
                  key={[org, selected, reason, settings.captureUntil].join("/")}
                  endpoint={debugPath(org)}
                  selected={selected}
                  reason={reason}
                  options={Array.from(groups, ([id, g]) => ({
                    id,
                    label: `${g[0]!.name}（${g[0]!.model}） ${id.slice(0, 8)}`,
                  }))}
                />
              )}
              <details>
                <summary>调用标识与来源</summary>
                <div className="mt-2 space-y-1 break-all text-caption">
                  <p>
                    请求 {selected}
                    <span className="ms-2 text-muted-foreground">运行 {current.run}</span>
                    <span className="ms-2 text-muted-foreground">任务 {current.task}</span>
                  </p>
                  {current.parent_run && <p>根运行 {current.parent_run}</p>}
                  {current.conversation && <p>会话 {current.conversation}</p>}
                  {current.message_ref && <p>消息 {current.message_ref}</p>}
                  {request?.wire_info.endpoint && <p>接口 {request.wire_info.endpoint}</p>}
                  {request?.wire_info.previousAttempt && (
                    <p>上一次尝试 {request.wire_info.previousAttempt}</p>
                  )}
                  {request?.digest && (
                    <p>
                      原始正文 {request.bytes} 字节
                      <span className="ms-2 text-muted-foreground">SHA-256 {request.digest}</span>
                    </p>
                  )}
                  {request?.provenance.map((s, i) => (
                    <p key={i}>
                      {s.kind}
                      <span className="mx-2">{s.id}</span>
                      {s.locations?.length
                        ? s.locations.map((l) => `${l.pointer} [${l.start}, ${l.end})`).join("、")
                        : s.fields.join("、") || (
                            <>
                              UNKNOWN
                              <span className="ms-2 text-muted-foreground">
                                尚无证据区分裁剪、摘要或未注入
                              </span>
                            </>
                          )}
                    </p>
                  ))}
                  {request?.fields.map((f) => (
                    <p key={f.field}>
                      {f.field}
                      <span className="ms-2 text-muted-foreground">{f.bytes} 字节</span>
                      <span className="ms-2 text-muted-foreground">{f.digest}</span>
                    </p>
                  ))}
                </div>
              </details>
              {(request?.payload_state === "captured" ||
                events.some((e) => e.phase === "sdk_result" && e.payload_state === "captured")) &&
              settings?.canView ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      disabled={disabled || request?.payload_state !== "captured"}
                      onClick={() =>
                        payload && phase === "dispatch" ? clear() : void act("detail", "dispatch")
                      }
                    >
                      {payload && phase === "dispatch" ? "收起请求" : "查看请求 JSON"}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={
                        disabled ||
                        !events.some(
                          (e) => e.phase === "sdk_result" && e.payload_state === "captured",
                        )
                      }
                      onClick={() => void act("detail", "sdk_result")}
                    >
                      查看输出 JSON
                    </Button>
                    {payload && settings.canExport && (
                      <>
                        <Button
                          variant="outline"
                          disabled={disabled}
                          onClick={() => void act("copy")}
                        >
                          复制 JSON
                        </Button>
                        <Button
                          variant="outline"
                          disabled={disabled}
                          onClick={() => void act("export")}
                        >
                          下载 JSON
                        </Button>
                      </>
                    )}
                  </div>
                  {payload && (
                    <>
                      <p className="text-caption text-muted-foreground">
                        [已隐藏] 表示敏感字段或未经确认可展示的来源。
                      </p>
                      <form
                        className="flex gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void act("search");
                        }}
                      >
                        <Input
                          aria-label="搜索 JSON"
                          placeholder="搜索字段或内容"
                          value={term}
                          onChange={(e) => setTerm(e.target.value)}
                        />
                        <Button type="submit" variant="outline" disabled={disabled}>
                          搜索
                        </Button>
                      </form>
                      <p>
                        {phase === "dispatch" ? (
                          "模型请求 JSON"
                        ) : (
                          <>
                            模型输出 JSON
                            <span className="ms-2 text-muted-foreground">SDK 解码后的可见文本</span>
                          </>
                        )}
                      </p>
                      <Snapshot
                        key={phase}
                        payload={payload}
                        query={query}
                        output={phase === "sdk_result"}
                      />
                    </>
                  )}
                </div>
              ) : (
                <p className="text-caption text-muted-foreground">
                  {states[request?.payload_state ?? ""] ?? "本次调用没有可查看的正文。"}
                </p>
              )}
            </SettingsCard>
          )}
        </div>
      )}
    </section>
  );
}
