import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { ThreadMessage } from "@rakazo/contracts";
import { stripBuiltinSkillName } from "@rakazo/contracts";
import { governanceSkillCatalog } from "@rakazo/contracts/stage-a";
import type { ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { z } from "zod";
import { useEventListener } from "../../lib/use-event-listener";
import { watch } from "../../stage-a/live/transport";

import { detectSpoofedSkillReceipt } from "./skill-receipt-detector";

const builtins = new Map(
  governanceSkillCatalog.map(({ skill, name }) => [skill, stripBuiltinSkillName(name)]),
);
const reasons = {
  invalidated: "读取凭据已失效",
  failed: "读取失败",
  denied: "读取被拒绝",
  required_unmet: "必读技能尚未读取",
};
const issue = z.object({
  kind: z.enum(["invalidated", "failed", "denied", "required_unmet"]),
  skillId: z.string().nullable(),
  expectedDigest: z.string().nullable(),
  reasonCode: z.string(),
  skillLabel: z.string().optional(),
});
const status = z.object({
  runId: z.string(),
  state: z.enum(["none", "verified", "partial", "unverified"]),
  verifiedCount: z.int().nonnegative(),
  issues: z.array(issue),
});
const receipt = z.object({
  runId: z.string().regex(/\S/),
  skillId: z.string().regex(/\S/),
  callId: z.string().regex(/\S/),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  success: z.literal(true),
  skillLabel: z.string().optional(),
});
const response = z.object({ reads: z.array(receipt), statuses: z.array(status).optional() });
type Read = z.infer<typeof receipt>;
type Batch = { reads: Read[]; statuses: z.infer<typeof status>[] };
type Session = { key: (runId: string) => string; wasVerifiedInSession: Set<string> };
type Status = Batch & Session & { thread: string };
type Result = Batch & { key: string; checking: boolean; tick: number };
const Verified = createContext<Status | null>(null);
const EMPTY_READS: Read[] = [];
const EMPTY_STATUSES: z.infer<typeof status>[] = [];

function sameBatch(prev: Batch | undefined, reads: Read[], statuses: z.infer<typeof status>[]) {
  if (!prev) return false;
  if (prev.reads.length !== reads.length || prev.statuses.length !== statuses.length) return false;
  for (let i = 0; i < reads.length; i++) {
    const a = prev.reads[i];
    const b = reads[i];
    if (
      !a ||
      !b ||
      a.runId !== b.runId ||
      a.skillId !== b.skillId ||
      a.callId !== b.callId ||
      a.digest !== b.digest ||
      a.skillLabel !== b.skillLabel
    )
      return false;
  }
  return JSON.stringify(prev.statuses) === JSON.stringify(statuses);
}

async function readBatch(
  space: string,
  threadId: string,
  botId: string,
  runIds: string[],
  signal: AbortSignal,
): Promise<Batch> {
  const res = await fetch("/api/v1/torchling/workbench/skill-reads", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-rakazo-space-id": space },
    body: JSON.stringify({ threadId, botId, runIds }),
    signal,
    cache: "no-store",
    redirect: "error",
    mode: "same-origin",
  });
  if (!res.ok) throw Error("技能回执暂不可用");
  const { reads, statuses = [] } = response.parse(await res.json());
  const requested = new Set(runIds);
  const byRun = new Map(statuses.map((s) => [s.runId, s]));
  return {
    reads: reads.filter((r) => {
      const s = byRun.get(r.runId);
      return (
        requested.has(r.runId) &&
        (!s || ((s.state === "verified" || s.state === "partial") && s.verifiedCount > 0))
      );
    }),
    statuses: statuses.filter((s) => requested.has(s.runId)),
  };
}

function useSkillReads(
  key: string,
  space: string,
  thread: string,
  bot: string,
  ids: string,
  disabled: boolean,
  session: Session,
) {
  const [value, set] = useState<Result>();
  const blocked = useRef(false);
  const current = useRef<AbortController | null>(null);
  const clear = useCallback(() => {
    current.current?.abort();
    set(undefined);
  }, []);
  const check = useCallback(
    (preserveWhileChecking = false) => {
      if (!key || blocked.current || document.hidden || !navigator.onLine) return clear();
      current.current?.abort();
      const request = new AbortController();
      current.current = request;
      set((prev) =>
        preserveWhileChecking && prev?.key === key
          ? { ...prev, checking: true }
          : {
              key,
              reads: EMPTY_READS,
              statuses: EMPTY_STATUSES,
              checking: true,
              tick: (prev?.tick ?? 0) + 1,
            },
      );
      const runs: string[] = JSON.parse(ids);
      const batches: Promise<Batch>[] = [];
      for (let i = 0; i < runs.length; i += 128)
        batches.push(readBatch(space, thread, bot, runs.slice(i, i + 128), request.signal));
      void Promise.allSettled(batches).then((results) => {
        if (request.signal.aborted) return;
        const data = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
        const reads = disabled ? EMPTY_READS : data.flatMap((b) => b.reads);
        const statuses = data.flatMap((b) => b.statuses);
        for (const r of reads) session.wasVerifiedInSession.add(session.key(r.runId));
        set((prev) => {
          const tick = (prev?.tick ?? 0) + 1;
          if (prev?.key === key && sameBatch(prev, reads, statuses)) {
            return { key, reads: prev.reads, statuses: prev.statuses, checking: false, tick };
          }
          return { key, reads, statuses, checking: false, tick };
        });
      });
    },
    [key, space, thread, bot, ids, disabled, session, clear],
  );
  const recheckInBackground = useCallback(() => check(true), [check]);
  const recheckImmediate = useCallback(() => check(false), [check]);
  useLayoutEffect(() => {
    blocked.current = false;
  }, [session]);
  useLayoutEffect(() => {
    const off = watch((action, domain) => {
      if (action !== "refresh" && domain !== "conversation" && domain !== "execution") return;
      blocked.current = action !== "refresh";
      recheckImmediate();
    });
    recheckImmediate();
    return () => {
      current.current?.abort();
      off();
    };
  }, [recheckImmediate]);
  useEventListener(document, "visibilitychange", recheckImmediate);
  useEventListener(window, "focus", recheckImmediate);
  useEventListener(window, "pageshow", recheckImmediate);
  useEventListener(window, "online", recheckImmediate);
  useEventListener(window, "offline", clear);
  // Expire only live positive results. No polling for empty or hidden conversations.
  useTimeout(recheckInBackground, value?.reads.length ? 2000 : null, value?.tick);
  useTimeout(clear, value?.checking ? 5000 : null, value?.tick);
  return value?.key === key ? value : undefined;
}

export function SkillReadScope({
  user,
  bot,
  thread,
  messages,
  children,
}: {
  user?: string | null;
  bot?: {
    id: string;
    spaceId: string;
    threadId?: string | null;
    updatedAt?: string;
    disabledBuiltinTools?: readonly string[];
  } | null;
  thread?: string;
  messages: readonly Pick<ThreadMessage, "role" | "runId">[];
  children: ReactNode;
}) {
  const runIds = [
    ...new Set(messages.flatMap((m) => (m.role === "bot" && m.runId ? [m.runId] : []))),
  ];
  const active = !!(thread && user && bot?.threadId === thread);
  const space = bot?.spaceId,
    botId = bot?.id;
  const session = useMemo(
    () => ({
      wasVerifiedInSession: new Set<string>(),
      key: (runId: string) => JSON.stringify([user, space, botId, thread, runId]),
    }),
    [user, space, botId, thread],
  );
  const disabled = !!bot?.disabledBuiltinTools?.includes("skill_read");
  const key =
    active && runIds.length
      ? JSON.stringify([user, space, botId, thread, bot.updatedAt, disabled, runIds])
      : "";
  const result = useSkillReads(
    key,
    space ?? "",
    thread ?? "",
    botId ?? "",
    JSON.stringify(runIds),
    disabled,
    session,
  );
  const reads = result?.reads ?? EMPTY_READS;
  const statuses = result?.statuses ?? EMPTY_STATUSES;
  const contextValue = useMemo<Status | null>(
    () => (active && thread ? { thread, ...session, reads, statuses } : null),
    [active, thread, session, reads, statuses],
  );
  return <Verified.Provider value={contextValue}>{children}</Verified.Provider>;
}
export function SkillReadReceipt({ message }: { message: ThreadMessage }) {
  const scope = useContext(Verified);
  const [opened, expand] = useState<{ call: string }>();
  const expanded = useRef<HTMLDetailsElement>(null);
  // Measure after native details layout and the transcript's own tail positioning.
  useTimeout(
    () => {
      const box = expanded.current;
      const transcript = box?.closest<HTMLElement>('[data-testid="transcript"]');
      if (!box || !transcript) return;
      const composer = transcript
        .closest(".torch-main-canvas")
        ?.querySelector('[data-testid="composer-bar"]');
      const limit = Math.min(
        transcript.getBoundingClientRect().bottom - 28,
        composer?.getBoundingClientRect().top ?? Infinity,
      );
      const overlap = box.getBoundingClientRect().bottom - limit + 16;
      if (overlap > 0) {
        const remaining =
          box.getBoundingClientRect().top - transcript.getBoundingClientRect().top - 64;
        transcript.scrollBy({
          top: Math.ceil(Math.min(Math.max(overlap, 120), Math.max(0, remaining))),
          behavior: "instant",
        });
      }
    },
    opened ? 80 : null,
    opened,
  );
  if (
    !scope ||
    message.role !== "bot" ||
    scope.thread !== message.threadId ||
    message.id.startsWith("progress:")
  )
    return null;
  const reads = scope.reads.filter((r) => r.runId === message.runId);
  const issues = scope.statuses.find((s) => s.runId === message.runId)?.issues ?? [];
  const revoked =
    !reads.length && !!message.runId && scope.wasVerifiedInSession.has(scope.key(message.runId));
  const steps =
    !reads.length &&
    message.blocks.some(
      (b) =>
        b.kind === "steps" &&
        b.steps.some((s) => s.label === "Skill read" || ("tool" in s && s.tool === "skill_read")),
    );
  const spoofed = detectSpoofedSkillReceipt(message.blocks, reads);
  const warnings = issues.map((i) =>
    [
      i.skillId &&
        (builtins.get(i.skillId) ??
          (i.skillLabel ? stripBuiltinSkillName(i.skillLabel) : undefined) ??
          (/\p{Script=Han}/u.test(i.skillId) ? i.skillId : reads.length ? "另一项技能" : null)),
      reasons[i.kind],
    ]
      .filter(Boolean)
      .join(" · "),
  );
  if (spoofed) warnings.push("正文中的读取声明与凭据不符");
  if (!warnings.length && (revoked || steps))
    warnings.push(revoked ? "当前无法核实原凭据" : "未取得有效读取凭据");
  if (!reads.length && !warnings.length) return null;
  return (
    <>
      {reads.map((r) => (
        <details
          className="text-body-sm text-foreground min-w-0 max-w-full [overflow-wrap:anywhere]"
          key={r.callId}
          ref={opened?.call === r.callId ? expanded : undefined}
          open={opened?.call === r.callId}
          onToggle={(event) => {
            const el = event.currentTarget;
            if (!el.open) {
              expand((previous) => (previous?.call === r.callId ? undefined : previous));
            } else if (opened?.call !== r.callId) {
              expand({ call: r.callId });
            }
          }}
        >
          <summary className="cursor-pointer py-2.5 focus-visible:outline-2 focus-visible:outline-foreground">
            技能读取已验证{" "}
            <span>
              {builtins.get(r.skillId) ??
                (r.skillLabel ? stripBuiltinSkillName(r.skillLabel) : r.skillId)}
              （{r.digest.slice(0, 12)}）
            </span>
          </summary>
          <div className="max-sm:text-caption max-sm:break-all">
            <div>技能编号　{r.skillId}</div>
            <div>运行号　{r.runId}</div>
            <div>调用号　{r.callId}</div>
            <div>SHA-256　{r.digest}</div>
          </div>
        </details>
      ))}
      {warnings.length > 0 && (
        <div className="min-w-0 wrap-anywhere text-body-sm text-foreground">
          <strong>技能读取（本轮未验证）</strong>　{[...new Set(warnings)].join("；")}
        </div>
      )}
    </>
  );
}
