import { Button, Field, FieldLabel, OptionSelect, SectionHeading, Textarea } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { useRef, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { useSave } from "../../../../lib/query/query";
import { authorizedList } from "../../../../shell-v3/navigation-cache";
import {
  displayCode,
  displayText,
  useRequestId,
  waveRequest,
} from "../../connected/wave5/schedule-work-api";

const labels = {
  queued: "排队中",
  running: "执行中",
  disconnected_reconciling: "断线待核",
  waiting_input: "等待输入",
  succeeded_undelivered: "执行成功，尚未交付",
  submitted: "已提交，等待验收",
  failed: "执行失败",
  stopped: "已停止",
};
const eventLabels: Record<string, string> = {
  attempt_started: "开始执行",
  node_started: "进入节点",
  node_completed: "节点完成",
  tool_call: "调用工具",
  tool_result: "工具返回",
  waiting_input: "等待输入",
  delivery: "提交成果",
  attempt_failed: "执行失败",
  attempt_completed: "结束执行",
  input_replied: "收到回复",
  disconnected: "连接中断",
  recovered: "已恢复",
};
export type AttemptRef = {
  attemptId: string;
  attemptNo: number;
  isCurrent?: boolean;
  canRecover?: boolean;
};
type TraceEvent = {
  eventId: string;
  seq: number;
  eventKind: string;
  nodeKey?: string;
  nodeName?: string;
  inputSummary?: string;
  toolName?: string;
  outputSummary?: string;
  durationMs?: number;
  failureReason?: string;
  isLateOrStale?: boolean;
  artifactVersion?: string;
  receiptSummary?: string;
};
type Trace = AttemptRef & {
  workId: string;
  taskNo: string;
  runId: string;
  execState: keyof typeof labels;
  bindingVersion?: number;
  execPath: string;
  costStatus: "known" | "unknown";
  costMicros: string | number | null;
  waitingQuestionId?: string;
  waitingQuestion?: string;
  waitingForUserId?: string;
  waitingForName?: string;
  canReply?: boolean;
  canRecover?: boolean;
  events: TraceEvent[];
  exceptions: {
    id?: string;
    exceptionId: string;
    summary?: string;
    reason?: string;
    resolved?: boolean;
  }[];
  resolutions: { exceptionId: string; resolutionNote?: string }[];
};
export type ExecutionTraceProps = {
  enabled: boolean;
  uid: string;
  spaceId: string;
  workId: string;
  attempts?: AttemptRef[];
  canRecover?: boolean;
  refresh?: () => void;
};
function path(workId: string, attemptId: string) {
  return `work/${encodeURIComponent(workId)}/attempts/${encodeURIComponent(attemptId)}/`;
}
export function traceActions(t: Trace, uid: string) {
  return {
    reply:
      t.isCurrent === true &&
      t.execState === "waiting_input" &&
      t.canReply !== false &&
      !!t.waitingQuestionId &&
      t.waitingForUserId === uid,
    recover:
      t.isCurrent === true &&
      t.canRecover === true &&
      (t.execState === "failed" ||
        (t.execState === "disconnected_reconciling" && t.exceptions.length > 0)),
  };
}
export function ExecutionTraceDrawer(props: ExecutionTraceProps) {
  if (!props.enabled || !props.uid || !props.spaceId || !props.workId) return null;
  return (
    <TraceLauncher key={JSON.stringify([props.uid, props.spaceId, props.workId])} {...props} />
  );
}
export function executionSource(path: string) {
  if (["orca_local", "local_runtime", "local"].includes(path)) return "本机运行";
  if (["gateway", "remote_gateway", "orca_remote", "remote", "remote_runtime"].includes(path))
    return "远程运行";
  return "执行来源待核";
}
export async function fetchAttempts(workId: string, spaceId: string, signal: AbortSignal) {
  const r = await waveRequest<{ workId?: string; attempts: AttemptRef[] }>(
    `work/${encodeURIComponent(workId)}/attempts`,
    spaceId,
    undefined,
    signal,
  );
  if ((r.workId && r.workId !== workId) || !Array.isArray(r.attempts)) throw Error("轮次不可用。");
  return r.attempts;
}
function TraceLauncher(props: ExecutionTraceProps) {
  const list = useQuery({
    queryKey: ["torchling", "attempts", props.uid, props.spaceId, props.workId],
    queryFn: ({ signal }) => fetchAttempts(props.workId, props.spaceId, signal),
    ...authorizedList,
    enabled: !props.attempts?.length,
  });
  const attempts = props.attempts?.length ? props.attempts : list.isSuccess ? list.data : [];
  const trigger = useRef<HTMLButtonElement>(null);
  const [id, select] = useState("");
  const attempt = attempts.find((a) => a.attemptId === id);
  if (!attempts.length) return null;
  const latest = attempts.find((a) => a.isCurrent) ?? attempts[0];
  return (
    <>
      <Button variant="outline" ref={trigger} onClick={() => select(latest?.attemptId ?? "")}>
        <History />
        执行追溯
      </Button>
      {attempt && (
        <TorchlingModal title="执行追溯" onClose={() => select("")} returnFocus={trigger}>
          <Field>
            <FieldLabel htmlFor="trace-attempt">执行轮次</FieldLabel>
            <OptionSelect
              id="trace-attempt"
              aria-label="执行轮次"
              value={id}
              onValueChange={select}
              options={attempts.map((a) => ({
                value: a.attemptId,
                label: `第 ${a.attemptNo} 轮${a.isCurrent ? " · 当前" : ""}`,
              }))}
            />
          </Field>
          <TraceBody {...props} attempt={attempt} key={id} />
        </TorchlingModal>
      )}
    </>
  );
}
function TraceBody({
  attempt,
  uid,
  spaceId,
  workId,
  refresh,
}: ExecutionTraceProps & { attempt: AttemptRef }) {
  const prefix = path(workId, attempt.attemptId);
  const key = ["torchling", "execution-trace", uid, spaceId, workId, attempt.attemptId];
  const query = useQuery({
    queryKey: key,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const t = await waveRequest<Trace>(`${prefix}trace`, spaceId, undefined, signal);
      if (
        t.attemptId !== attempt.attemptId ||
        t.workId !== workId ||
        t.attemptNo !== attempt.attemptNo ||
        !t.runId
      )
        throw Error("现场已变化。");
      const nodes = [...new Set(t.events.flatMap((e) => (e.nodeKey ? [e.nodeKey] : [])))];
      return {
        ...t,
        canRecover: t.canRecover ?? attempt.canRecover ?? false,
        exceptions: t.exceptions.map((e) => ({ ...e, exceptionId: e.exceptionId ?? e.id ?? "" })),
        events: t.events.map((e) =>
          e.nodeName || !e.nodeKey
            ? e
            : {
                ...e,
                nodeName: `节点 ${nodes.indexOf(e.nodeKey) + 1} · ${eventLabels[e.eventKind] ?? "执行记录"}`,
              },
        ),
      };
    },
  });
  const t = query.isSuccess && !query.isFetching ? query.data : null;
  const [answer, change] = useState("");
  const requestId = useRequestId();
  const save = useSave({
    save: (action: { type: "reply-input" } | { type: "recover"; exceptionId: string }) => {
      if (!t || attempt.isCurrent === false || !answer.trim()) throw Error("请核对当前轮次。");
      const rights = traceActions(t, uid);
      if (action.type === "reply-input" ? !rights.reply : !rights.recover)
        throw Error("此轮次不可操作。");
      const payload = {
        expectedAttemptId: t.attemptId,
        ...(action.type === "reply-input"
          ? { questionId: t.waitingQuestionId, answer: answer.trim() }
          : {
              exceptionId: action.exceptionId,
              expectedRunId: t.runId,
              expectedBindingVersion: t.bindingVersion ?? null,
              expectedExecPath: t.execPath,
              resolutionNote: answer.trim(),
            }),
      };
      return waveRequest(prefix + action.type, spaceId, {
        requestId: requestId([key, action.type, payload]),
        ...payload,
      });
    },
    stale: [key],
    failed: "现场已变化，请重新核对。",
    onFailed: () => void query.refetch(),
    onSaved: () => {
      change("");
      refresh?.();
    },
  });
  if (query.isError)
    return (
      <Notice tone="warning">
        现场不可用或已失去访问权限。
        <Button variant="text" onClick={() => void query.refetch()}>
          重新读取
        </Button>
      </Notice>
    );
  if (!t) return <p role="status">正在读取本轮现场…</p>;
  const current = t.isCurrent && attempt.isCurrent !== false;
  const rights = traceActions(t, uid);
  const unresolved = t.exceptions.filter(
    (e) =>
      !!e.exceptionId && !e.resolved && !t.resolutions.some((r) => r.exceptionId === e.exceptionId),
  );
  const recover = rights.recover && unresolved.length > 0;
  const route = executionSource(t.execPath);
  return (
    <div className="space-y-5 wrap-anywhere text-body-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>
          {displayCode(t.taskNo)} · {labels[t.execState] ?? "状态待核"}
        </strong>
        <span>
          {t.costStatus === "known" &&
          t.costMicros !== null &&
          Number.isFinite(Number(t.costMicros))
            ? `费用 ${Number(t.costMicros) / 1000000}`
            : "费用未知"}
        </span>
      </div>
      <p>
        {route}
        {t.bindingVersion ? ` · 绑定第 ${t.bindingVersion} 版` : ""}
        {!current && " · 历史轮次仅可查看"}
      </p>
      {t.execState === "disconnected_reconciling" && (
        <Notice tone="warning">正在核对原执行回执，请勿重复派发。</Notice>
      )}
      {t.execState === "waiting_input" && (
        <p>
          等待{t.waitingForUserId === uid ? "你" : displayText(t.waitingForName) || "指定同事"}
          回复　{displayText(t.waitingQuestion)}
        </p>
      )}
      <ol className="space-y-4 border-s ps-4">
        {[...t.events]
          .sort((a, b) => a.seq - b.seq)
          .map((e) => (
            <li key={e.eventId} className="space-y-1">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {e.seq} · {displayText(e.nodeName) || eventLabels[e.eventKind] || "执行记录"}{" "}
                {displayText(e.toolName)}
                {e.isLateOrStale && <span>迟到记录，仅归档</span>}
                <span className="ms-auto text-label tabular-nums text-muted-foreground">
                  {e.durationMs != null ? `${e.durationMs} 毫秒` : "耗时未知"}
                </span>
              </p>
              {e.inputSummary && <p>输入　{displayText(e.inputSummary)}</p>}
              {e.outputSummary && <p>{displayText(e.outputSummary)}</p>}
              {e.failureReason && <p>失败原因　{displayText(e.failureReason)}</p>}
              {e.artifactVersion && <p>成果版本　{displayText(e.artifactVersion)}</p>}
              {e.receiptSummary && (
                <details>
                  <summary className="cursor-pointer">查看回执</summary>
                  {displayText(e.receiptSummary)}
                </details>
              )}
            </li>
          ))}
      </ol>
      {!!t.exceptions.length && (
        <section className="space-y-2">
          <SectionHeading variant="label">异常与恢复</SectionHeading>
          {t.exceptions.map((e) => (
            <p key={e.exceptionId}>
              {displayText(e.reason || e.summary) || "执行异常"} ·{" "}
              {unresolved.includes(e) ? "待核对" : "已处理"}
            </p>
          ))}
          {t.resolutions.map((r) => (
            <p key={r.exceptionId}>{displayText(r.resolutionNote)}</p>
          ))}
        </section>
      )}
      {current && (rights.reply || recover) && (
        <Field>
          <FieldLabel htmlFor="trace-answer">
            {rights.reply ? "回复本轮问题" : "核对绑定、执行路径和现场差异后填写恢复依据"}
          </FieldLabel>
          <Textarea
            id="trace-answer"
            value={answer}
            maxLength={rights.reply ? 2000 : 1000}
            disabled={save.pending}
            onChange={(e) => change(e.target.value)}
          />
          {rights.reply ? (
            <Button
              disabled={save.pending || !answer.trim()}
              onClick={() => save.run({ type: "reply-input" })}
            >
              回复本轮
            </Button>
          ) : (
            unresolved.map((e, i) => (
              <Button
                key={e.exceptionId}
                disabled={save.pending || !answer.trim()}
                onClick={() => save.run({ type: "recover", exceptionId: e.exceptionId })}
              >
                {t.execState === "disconnected_reconciling" ? "核对原轮次" : "恢复"}第 {i + 1}{" "}
                项异常
              </Button>
            ))
          )}
        </Field>
      )}
    </div>
  );
}
