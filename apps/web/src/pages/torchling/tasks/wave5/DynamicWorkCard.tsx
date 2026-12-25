import { ArrowUpRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useQueryUserId } from "../../../../lib/query/query";
import { rpcForSpace } from "../../../../lib/query/rpc";
import { useEventListener } from "../../../../lib/use-event-listener";
import { useLiveRefresh } from "../../../../stage-a/live/transport";
import { getWork } from "../api";
import type { Detail, WorkCardRef } from "../types";
import { CollabInlineProgress } from "./CollabInlineProgress";
import { WorkCodes, WorkDualStatusPill } from "./WorkDualStatusPill";
import { WorkSupplementDrawer } from "./WorkSupplementDrawer";
import { getWorkOverview } from "./work-overview-api";

export { focusConversation } from "./WorkSupplementDrawer";

export function taskUrl(spaceId: string, workId: string) {
  return "/w/tasks/list?" + new URLSearchParams({ spaceId, workId });
}
export function anchorKey(card: WorkCardRef) {
  return JSON.stringify([
    card.hostKind,
    card.spaceId,
    card.botId,
    card.assignmentId,
    card.groupId,
    card.threadId,
    card.messageId,
    card.workId,
  ]);
}
export function validAnchor(c: WorkCardRef) {
  if (!c.spaceId || !c.threadId || !c.messageId || !c.workId || (c.kind && c.kind !== "work_card"))
    return false;
  if (c.hostKind === "managed_group" || c.hostKind === "native_group")
    return !!c.groupId && !c.assignmentId;
  if (!c.botId || c.groupId) return false;
  if (c.assignmentId)
    return (
      (c.hostKind === "service_message" || c.hostKind === "supervision") &&
      c.threadId === c.assignmentId
    );
  return c.hostKind === "workbench" || c.hostKind === "service_message";
}
export function authorizedAnchor(identity: string, ref?: WorkCardRef | null) {
  return !!ref && validAnchor(ref) && anchorKey(ref) === identity;
}
export function DynamicWorkCard({ card }: { card: WorkCardRef }) {
  const uid = useQueryUserId();
  if (!uid || !validAnchor(card)) return null;
  return <CurrentCard key={JSON.stringify([uid, anchorKey(card)])} uid={uid} card={card} />;
}

type Scope = { threadId: string; spaceId?: string; botId?: string; assignmentId?: string | null };
export async function readAnchors(scope: Scope, ids: string[], signal: AbortSignal) {
  const matches = new Map<string, WorkCardRef>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!scope.threadId) return [];
  for (let start = 0; start < unique.length; start += 40) {
    const batch = unique.slice(start, start + 40);
    const params = new URLSearchParams({ threadId: scope.threadId });
    if (scope.spaceId) params.set("spaceId", scope.spaceId);
    if (scope.botId) params.set("botId", scope.botId);
    if (scope.assignmentId) params.set("assignmentId", scope.assignmentId);
    for (const id of batch) params.append("messageId", id);
    const seen = new Set<string>();
    for (;;) {
      const page = await getWorkOverview(params, signal);
      for (const item of page.items) {
        const c = item.dynamicCard;
        if (
          !c ||
          !validAnchor(c) ||
          c.workId !== item.workId ||
          c.spaceId !== item.spaceId ||
          c.threadId !== scope.threadId ||
          !batch.includes(c.messageId ?? "") ||
          (scope.botId && c.botId !== scope.botId) ||
          (scope.assignmentId ?? null) !== (c.assignmentId ?? null)
        )
          continue;
        if (
          scope.assignmentId
            ? c.hostKind !== "supervision" && c.hostKind !== "service_message"
            : c.hostKind !== (scope.spaceId ? "workbench" : "service_message")
        )
          continue;
        matches.set(anchorKey(c), c);
      }
      if (!page.nextCursor) break;
      if (seen.has(page.nextCursor) || !page.items.length) throw Error("锚点分页未推进");
      seen.add(page.nextCursor);
      params.set("cursor", page.nextCursor);
    }
  }
  return [...matches.values()];
}
export function useAuthorizedAnchors(scope: Scope, ids: string[]) {
  const uid = useQueryUserId();
  const [revision, bump] = useState(0);
  const [state, set] = useState<{ key: string; cards: WorkCardRef[] }>();
  const active = useRef<AbortController | null>(null);
  function clear() {
    active.current?.abort();
    set(undefined);
  }
  function refresh() {
    clear();
    bump((v) => v + 1);
  }
  useLiveRefresh(refresh, clear, "execution");
  useEventListener(window, "focus", refresh);
  useEventListener(window, "online", refresh);
  const key = JSON.stringify({ uid, scope, ids, revision });
  useEffect(() => {
    const { scope, ids, uid } = JSON.parse(key) as {
      scope: Scope;
      ids: string[];
      uid: string | null;
    };
    set(undefined);
    if (!uid || !scope.threadId || !ids.length) return;
    const controller = new AbortController();
    active.current = controller;
    void readAnchors(scope, ids, controller.signal)
      .then((cards) => {
        if (!controller.signal.aborted) set({ key, cards });
      })
      .catch(() => {
        if (!controller.signal.aborted) set(undefined);
      });
    return () => controller.abort();
  }, [key]);
  return state?.key === key ? state.cards : [];
}
function isComposerMutationTarget(target: Node): boolean {
  const el = target instanceof Element ? target : target.parentElement;
  return Boolean(el?.closest('[data-testid="composer-bar"], [data-composer-stack]'));
}

function shouldScanTranscriptMutations(mutations: MutationRecord[]): boolean {
  return mutations.some((mutation) => !isComposerMutationTarget(mutation.target));
}

export function useDeskTranscript(
  uid: string,
  spaceId: string,
  botId: string,
  assignmentId: string | null,
) {
  const key = JSON.stringify([uid, spaceId, botId, assignmentId]);
  const [current, set] = useState<{ key: string; threadId: string; ids: string[] }>();
  useEffect(() => {
    const reader = new AbortController();
    const selector = assignmentId
      ? '[data-testid="supervision-flow"] [data-turn-id]'
      : "[data-message-id]";
    const rootSelector =
      '[data-testid="shell-root"][data-target="' + CSS.escape(assignmentId ?? botId) + '"]';
    let threadId = assignmentId ?? "";
    let pending = false;
    function scan() {
      const root = document.querySelector(rootSelector);
      const ids = Array.from(
        root?.querySelectorAll<HTMLElement>(selector) ?? [],
        (el) => (assignmentId ? el.dataset.turnId : el.dataset.messageId) ?? "",
      ).filter(Boolean);
      if (
        !threadId &&
        !pending &&
        root?.querySelector('[data-testid="composer-bar"], [data-message-id]')
      ) {
        pending = true;
        void rpcForSpace(spaceId)
          .threads.head({ botId }, { signal: reader.signal })
          .then((head) => {
            if (!reader.signal.aborted) {
              threadId = head.threadId;
              scan();
            }
          })
          .catch(() => {
            pending = false;
          });
      }
      set((old) =>
        old?.key === key &&
        old.threadId === threadId &&
        JSON.stringify(old.ids) === JSON.stringify(ids)
          ? old
          : { key, threadId, ids },
      );
    }
    const observer = new MutationObserver((mutations) => {
      if (shouldScanTranscriptMutations(mutations)) scan();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-target", "data-turn-id", "data-message-id"],
    });
    scan();
    return () => {
      reader.abort();
      observer.disconnect();
    };
  }, [key, assignmentId, botId, spaceId]);
  const threadId = current?.key === key ? current.threadId : "";
  const cards = useAuthorizedAnchors(
    { threadId, spaceId, botId, assignmentId },
    current?.key === key ? current.ids : [],
  );
  return { threadId, cards };
}

// A historical message is only an address. Titles, actions and versions come from a new
// authorized detail read, never from a persisted message or a conversation preview.
function CurrentCard({ card, uid }: { card: WorkCardRef; uid?: string | null }) {
  const [data, set] = useState<Detail>();
  const [version, refresh] = useState(0);
  const active = useRef<AbortController | null>(null);
  const { spaceId, workId } = card;
  const identity = anchorKey(card);
  function clear() {
    active.current?.abort();
    set(undefined);
  }
  function reload() {
    clear();
    refresh((n) => n + 1);
  }
  useLiveRefresh(reload, clear, "execution");
  useEventListener(window, "online", reload);
  useEventListener(window, "focus", reload);
  useEffect(() => {
    // The version invalidates this read after a mutation or a reconnect.
    const reader = new AbortController();
    active.current = reader;
    void getWork(workId, { spaceId, signal: reader.signal })
      .then((detail) => {
        const w = detail.work;
        if (
          reader.signal.aborted ||
          (uid && detail.me.id !== uid) ||
          !w.allowedActions?.includes("view") ||
          !w.taskNo
        )
          return;
        if (!authorizedAnchor(identity, w.dynamicCard)) return;
        set(detail);
      })
      .catch(() => {
        if (!reader.signal.aborted) set(undefined);
      });
    return () => reader.abort();
  }, [spaceId, workId, uid, identity, version]);
  if (!data) return null;
  const w = data.work;
  const steps = w.stepProgress;
  return (
    <article
      aria-label="任务进度"
      className="my-2 grid w-full min-w-0 max-w-xl gap-4 rounded-xl bg-card p-5 text-start text-body-sm leading-relaxed text-foreground shadow-sm wrap-anywhere"
    >
      <header className="flex flex-wrap items-center gap-3">
        <WorkCodes work={w} />
        <span className="text-muted-foreground">
          {data.space.name}　·　{w.leadBot.name}
        </span>
      </header>
      <h3 className="text-body-lg font-semibold">{w.title}</h3>
      <WorkDualStatusPill state={w.state} exec={w.executionState ?? w.execState} />
      {steps && steps.total > 0 && (
        <div className="flex items-center gap-3">
          <progress
            className="h-2 min-w-0 flex-1 appearance-none overflow-hidden rounded-full bg-muted [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary"
            aria-label="执行步数"
            value={steps.done}
            max={steps.total}
          />
          <span className="tabular-nums">
            {steps.done} / {steps.total} 步
          </span>
        </div>
      )}
      {w.blockedReason && <p className="text-destructive">阻塞原因　{w.blockedReason}</p>}
      {w.nextAction && (
        <p>
          <span className="me-2 text-muted-foreground">下一步</span>
          {w.nextAction}
        </p>
      )}
      <CollabInlineProgress work={w} spaceId={spaceId} reload={reload} />
      <footer className="flex flex-wrap items-center gap-2">
        <Link
          className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 font-medium text-tone-jade hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          to={taskUrl(spaceId, workId)}
        >
          查看详情
          <ArrowUpRight size={16} />
        </Link>
        <WorkSupplementDrawer work={w} origin={card} spaceId={spaceId} reload={reload} inline />
      </footer>
    </article>
  );
}

// The native transcript owns virtual rows. Attach to the current message only and
// unmount when the virtualizer recycles the row or the active desk changes.
export function TranscriptWorkCard({
  card,
  children,
}: {
  card: WorkCardRef;
  children: React.ReactNode;
}) {
  const [row, attach] = useState<HTMLElement | null>(null);
  const { assignmentId, botId, messageId } = card;
  useEffect(() => {
    if (!messageId || !botId) return;
    const target = assignmentId ?? botId;
    const find = () => {
      const root = document.querySelector<HTMLElement>(
        '[data-testid="shell-root"][data-target="' + CSS.escape(target) + '"]',
      );
      const attribute = assignmentId ? "data-turn-id" : "data-message-id";
      const element = root?.querySelector<HTMLElement>(
        "[" + attribute + '="' + CSS.escape(messageId) + '"]',
      );
      attach(element ?? null);
    };
    const observer = new MutationObserver((mutations) => {
      if (shouldScanTranscriptMutations(mutations)) find();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-target", "data-message-id", "data-turn-id"],
    });
    find();
    return () => observer.disconnect();
  }, [assignmentId, botId, messageId]);
  return row ? createPortal(children, row) : null;
}
export function locateCard(event: React.MouseEvent, card?: WorkCardRef | null) {
  if (!card?.messageId || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const id = CSS.escape(card.messageId);
  const target = document.querySelector<HTMLElement>(
    '[data-message-id="' +
      id +
      '"] [aria-label="任务进度"],[data-turn-id="' +
      id +
      '"] [aria-label="任务进度"]',
  );
  if (!target) return;
  event.preventDefault();
  target.scrollIntoView({ block: "center" });
  target.querySelector("a")?.focus({ preventScroll: true });
}
