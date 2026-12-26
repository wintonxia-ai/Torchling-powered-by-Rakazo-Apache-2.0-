import type {
  CompanionHostAdapter,
  TorchlingCompanionBridge,
} from "@rakazo/contracts/companion-bridge";
import type { VisualReferenceItem, VisualSession } from "@rakazo/contracts/visual-studio";
import { Button } from "@rakazo/ui-web";
import { useEffect, useMemo, useRef, useState } from "react";
import { useEventListener } from "../../lib/use-event-listener";
import {
  useCompanionHost,
  useCompanionHostSnapshot,
} from "../../shell-v3/workbench/companion-host-adapter";
import type { CompanionRendererProps } from "../../shell-v3/workbench/companion-registry";
import { useVisualConversation } from "../../shell-v3/workbench/companion-session";
import {
  approveVisualSession,
  getVisualSession,
  iterateVisualSession,
  mergeMonotonicVisualSession,
  searchVisualReferences,
  VisualStudioApiError,
} from "./api";
import type { VisualApproveChoice } from "./VisualApproveDialog";
import { VisualApproveDialog } from "./VisualApproveDialog";
import { VisualCanvasStage } from "./VisualCanvasStage";
import { VisualConflictDialog, VisualRemoteUpdateBanner } from "./VisualConflictDialog";
import { VisualDetailsDrawer } from "./VisualDetailsDrawer";
import { VisualGroupNotes } from "./VisualGroupNotes";
import { VisualReferenceLibrary } from "./VisualReferenceLibrary";
import type { VisualDraftScope } from "./visual-draft-store";
import { useVisualDraft, visualDraftStore } from "./visual-draft-store";
import { visualTurn } from "./visual-turn";

export type VisualCompanionPaneProps = {
  scope: VisualDraftScope;
  composerText?: string;
  viewportWidth?: number;
  host?: CompanionHostAdapter;
  bridge?: TorchlingCompanionBridge;
  initialSession?: VisualSession;
  updatedSession?: VisualSession;
  hybrid?: boolean;
  conflict?: boolean;
  onClose?: () => void;
  fetchImpl?: typeof fetch;
  onFocusComposer?: () => void;
  onReturnToChat?: () => void;
};

function selectedCount(scope: VisualDraftScope): number {
  const draft = visualDraftStore.get(scope);
  return (
    Object.values(draft.decisions).filter((value) => value !== "default").length +
    draft.sketchGroups.filter((group) => group.strokes.length > 0).length
  );
}

function conflictRoundFromError(error: VisualStudioApiError, fallback: number): number {
  if (error.payload && typeof error.payload === "object" && "currentRoundNo" in error.payload) {
    return Number((error.payload as { currentRoundNo: number }).currentRoundNo);
  }
  return fallback;
}

export function VisualCompanionPane({
  scope,
  composerText = "",
  viewportWidth,
  host,
  bridge,
  initialSession,
  updatedSession,
  conflict,
  hybrid,
  onClose,
  fetchImpl,
  onFocusComposer,
  onReturnToChat,
}: VisualCompanionPaneProps) {
  const draft = useVisualDraft(scope);
  const [session, setSession] = useState<VisualSession | null>(initialSession ?? null);
  const [width, setWidth] = useState(
    viewportWidth ?? (typeof window === "undefined" ? 1280 : window.innerWidth),
  );
  const [approveOpen, setApproveOpen] = useState(false);
  const [conflictRound, setConflictRound] = useState<number | null>(null);
  const [remoteHint] = useState<{ displayName: string; roundNo: number } | null>(null);
  const [notice, setNotice] = useState("");
  const [targetRoundNo, setTargetRoundNo] = useState<number | null>(null);
  const [searchHits, setSearchHits] = useState<VisualReferenceItem[] | null>(null);
  const pendingApproveRound = useRef<number | null>(null);
  const compact = width < 768;
  const client = useMemo(() => ({ spaceId: scope.spaceId, fetchImpl }), [scope.spaceId, fetchImpl]);
  const contextRoundNo =
    draft.selectedRoundNo > 0 ? draft.selectedRoundNo : (session?.currentRoundNo ?? 0);

  useEventListener(window, "resize", () => {
    if (viewportWidth == null) setWidth(window.innerWidth);
  });

  useEffect(() => {
    let current = true;
    visualDraftStore.bindUser(scope.userId);
    if (initialSession) {
      visualDraftStore.setUnderlay(scope, initialSession.currentRoundNo);
      return;
    }
    void getVisualSession(client, scope.sessionId)
      .then((next) => {
        if (!current) return;
        const saved = visualDraftStore.get(scope);
        if (saved.hasActionableChanges && saved.underlayRoundNo !== next.currentRoundNo)
          setConflictRound(next.currentRoundNo);
        setSession((prev) => mergeMonotonicVisualSession(prev, next));
        if (!saved.hasActionableChanges) visualDraftStore.setUnderlay(scope, next.currentRoundNo);
      })
      .catch(() => {
        if (current) setNotice("无法加载视觉会话");
      });
    return () => {
      current = false;
    };
  }, [
    client,
    initialSession,
    scope.orgId,
    scope.spaceId,
    scope.scopeType,
    scope.scopeId,
    scope.sessionId,
    scope.userId,
  ]);

  useEffect(() => {
    if (updatedSession?.sessionId === scope.sessionId)
      setSession((prev) => mergeMonotonicVisualSession(prev, updatedSession));
  }, [scope.sessionId, updatedSession]);
  useEffect(() => {
    if (conflict && session) setConflictRound(session.currentRoundNo + 1);
  }, [conflict, session]);
  useEffect(() => {
    if (!session) return;
    const payload = {
      skillSlotId: "visual-studio" as const,
      sessionId: scope.sessionId,
      baseRoundNo: draft.hasActionableChanges ? draft.underlayRoundNo : session.currentRoundNo,
      targetRoundNo: contextRoundNo || session.currentRoundNo,
      hasActionableChanges: draft.hasActionableChanges,
      hasUnsentSketches: draft.hasUnsentSketches,
      summaryChips: draft.summaryChips,
      payload: {},
    };
    host?.setDraftContext(payload);
    host?.setReviewFirst(draft.hasActionableChanges);
    bridge?.setDraftContext(payload);
  }, [
    bridge,
    contextRoundNo,
    draft.hasActionableChanges,
    draft.hasUnsentSketches,
    draft.underlayRoundNo,
    draft.summaryChips,
    host,
    scope.sessionId,
    session,
  ]);

  const canIterate = Boolean(session?.permissions.canIterate) && !session?.readOnlyReason;
  const canApprove = Boolean(session?.permissions.canApprove);
  const currentDetails = session?.versions.find(
    (item) => item.roundNo === session.currentRoundNo,
  )?.details;

  const sendIterate = async () => {
    if (!session || !canIterate) return;
    try {
      if (draft.hasActionableChanges && draft.underlayRoundNo !== session.currentRoundNo) {
        setConflictRound(session.currentRoundNo);
        return;
      }
      const next = await iterateVisualSession(
        client,
        scope.sessionId,
        visualTurn(scope, session.currentRoundNo, composerText),
      );
      void host?.invalidateCard(scope.sessionId);
      setSession((prev) => mergeMonotonicVisualSession(prev, next));
      visualDraftStore.clearAll(scope);
      visualDraftStore.setUnderlay(scope, next.currentRoundNo);
    } catch (error) {
      if (error instanceof VisualStudioApiError && error.status === 409) {
        setConflictRound(conflictRoundFromError(error, session.currentRoundNo + 1));
        return;
      }
      setNotice(error instanceof Error ? error.message : "迭代失败");
    }
  };

  const sendApprove = async (roundNo: number, ignoredUnsent: boolean) => {
    if (!session) return;
    try {
      const result = await approveVisualSession(client, scope.sessionId, {
        baseRoundNo: session.currentRoundNo,
        targetRoundNo: roundNo,
        ...(ignoredUnsent ? { ignoredUnsent: true } : {}),
      });
      pendingApproveRound.current = null;
      setTargetRoundNo(null);
      setSession((prev) => mergeMonotonicVisualSession(prev, result.session));
      visualDraftStore.destroy(scope);
      const approval = {
        skillSlotId: "visual-studio" as const,
        sessionId: scope.sessionId,
        approvedRoundNo: result.approvedRoundNo,
        ...(result.finalEntryId
          ? { finalEntryId: result.finalEntryId }
          : { finalDocAssetId: result.finalDocAssetId! }),
      };
      bridge?.commitApproval(approval);
      void host?.invalidateCard(scope.sessionId);
      host?.setDraftContext(null);
      onClose?.();
    } catch (error) {
      if (error instanceof VisualStudioApiError && error.status === 409) {
        setConflictRound(conflictRoundFromError(error, session.currentRoundNo + 1));
        return;
      }
      setNotice(error instanceof Error ? error.message : "审批失败");
    }
  };

  const onApproveClick = (explicitRoundNo?: number) => {
    if (!session || !canApprove) return;
    const resolved = explicitRoundNo ?? session.currentRoundNo;
    pendingApproveRound.current = resolved;
    setTargetRoundNo(resolved);
    if (!draft.hasActionableChanges) {
      void sendApprove(resolved, false);
      return;
    }
    setApproveOpen(true);
  };

  const onApproveChoice = (choice: VisualApproveChoice) => {
    setApproveOpen(false);
    if (!session) return;
    const resolved = pendingApproveRound.current ?? session.currentRoundNo;
    if (choice === "keep-marking") {
      pendingApproveRound.current = null;
      setTargetRoundNo(null);
      return;
    }
    if (choice === "ignore-unsent") {
      void sendApprove(resolved, true);
      return;
    }
    pendingApproveRound.current = null;
    setTargetRoundNo(null);
    const hasNotes = draft.sketchGroups.some((group) => group.note?.trim()) || composerText.trim();
    const hasElements = Object.values(draft.decisions).some((value) => value !== "default");
    if (hasNotes || hasElements) {
      void sendIterate();
      return;
    }
    onFocusComposer?.();
    setNotice("补一句这几处怎么改后发送");
  };

  const onFollowLatest = async () => {
    try {
      const next = await getVisualSession(client, scope.sessionId);
      setSession((prev) => mergeMonotonicVisualSession(prev, next));
      visualDraftStore.clearSketches(scope);
      visualDraftStore.setUnderlay(scope, next.currentRoundNo);
      setConflictRound(null);
    } catch {
      setNotice("无法切到最新版本，请稍后重试");
    }
  };

  const onSearch = (query: string) => {
    if (!query.trim()) {
      setSearchHits(null);
      return;
    }
    void searchVisualReferences(client, scope.sessionId, query)
      .then((items) => setSearchHits(items))
      .catch((error) => setNotice(error instanceof Error ? error.message : "素材检索失败"));
  };

  if (!session) {
    return (
      <div className="p-4 text-body text-muted-foreground" data-testid="visual-companion-pane">
        {notice || "正在加载视觉工作台"}
      </div>
    );
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col gap-3 bg-background p-3 text-foreground"
      data-testid="visual-companion-pane"
    >
      {hybrid ? (
        <p role="status" className="text-label text-muted-foreground">
          体验预览模式（上游 HMAC 未闭环）
        </p>
      ) : null}
      {remoteHint ? (
        <VisualRemoteUpdateBanner
          displayName={remoteHint.displayName}
          roundNo={remoteHint.roundNo}
        />
      ) : null}
      {session.readOnlyReason || !canIterate ? (
        <span
          className="w-fit rounded-full bg-muted px-2 py-0.5 text-label"
          data-testid="visual-readonly-badge"
        >
          只读审图模式
        </span>
      ) : null}
      {!canApprove ? (
        <p className="text-body-sm text-muted-foreground">仅发起人或管理员可确认终版</p>
      ) : null}
      <div className="flex gap-1">
        <Button
          type="button"
          size="sm"
          variant={draft.viewingTab === "canvas" ? "secondary" : "ghost"}
          onClick={() => visualDraftStore.setViewingTab(scope, "canvas")}
        >
          当前画布
        </Button>
        <Button
          type="button"
          size="sm"
          variant={draft.viewingTab === "library" ? "secondary" : "ghost"}
          onClick={() => visualDraftStore.setViewingTab(scope, "library")}
        >
          素材与元素库
        </Button>
        {onClose ? (
          <Button className="ms-auto" type="button" size="sm" variant="ghost" onClick={onClose}>
            收起画板
          </Button>
        ) : null}
      </div>
      <div
        className={`mx-auto flex min-h-0 w-full flex-1 flex-col gap-3 ${width >= 2560 ? "max-w-[1280px]" : ""}`}
      >
        {draft.viewingTab === "canvas" ? (
          <VisualCanvasStage
            scope={scope}
            previewUrl={session.previewUrl}
            versions={session.versions}
            currentRoundNo={session.currentRoundNo}
            canIterate={canIterate}
            compact={compact}
            onContinueFromVersion={(roundNo) => {
              visualDraftStore.setSelectedRound(scope, roundNo);
              void sendIterate();
            }}
            onApproveVersion={(roundNo) => onApproveClick(roundNo)}
          />
        ) : (
          <VisualReferenceLibrary
            scope={scope}
            references={searchHits ?? session.references}
            onSearch={onSearch}
          />
        )}
        <VisualGroupNotes scope={scope} composerText={composerText} />
        <VisualDetailsDrawer roundNo={session.currentRoundNo} details={currentDetails} />
      </div>
      {notice ? <p className="text-body-sm text-muted-foreground">{notice}</p> : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {canIterate ? (
          <Button type="button" variant="outline" onClick={() => void sendIterate()}>
            发给助手改一版
          </Button>
        ) : null}
        {canApprove && session.currentRoundNo > 0 ? (
          <Button
            type="button"
            variant="default"
            data-testid="visual-approve-button"
            onClick={() => onApproveClick()}
          >
            ✅ 方案通过
          </Button>
        ) : null}
      </div>
      {compact ? (
        <div className="sticky bottom-0 border-t border-border bg-background pt-2">
          <Button
            type="button"
            variant="default"
            data-testid="visual-mobile-return"
            onClick={() => onReturnToChat?.()}
          >
            {`已选 ${selectedCount(scope)} 项，返回对话说要求`}
          </Button>
        </div>
      ) : null}
      <VisualApproveDialog
        open={approveOpen}
        unsentCount={Math.max(
          1,
          draft.summaryChips.filter((chip) => chip.kind !== "underlay").length,
        )}
        currentRoundNo={targetRoundNo ?? session.currentRoundNo}
        onChoice={onApproveChoice}
      />
      <VisualConflictDialog
        open={conflictRound !== null}
        latestRoundNo={conflictRound ?? session.currentRoundNo}
        onFollowLatest={() => {
          void onFollowLatest();
        }}
        onStay={() => setConflictRound(null)}
      />
    </div>
  );
}

export function ConnectedVisualPane({
  sessionId,
  scopeType,
  scopeId,
  orgId,
  spaceId,
  onClose,
}: CompanionRendererProps) {
  const context = useVisualConversation();
  const host = useCompanionHost();
  const { turnPatch, returnBannerVisible } = useCompanionHostSnapshot();
  useEffect(() => {
    if (returnBannerVisible) host?.setReturnBannerVisible(false);
  }, [returnBannerVisible, host]);
  if (!context || !host) return null;
  const c = context.conversation;
  if (
    c.scopeType !== scopeType ||
    c.scopeId !== scopeId ||
    c.orgId !== orgId ||
    c.spaceId !== spaceId
  )
    return null;
  const focus = () => {
    if (window.innerWidth < 1280) onClose();
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLTextAreaElement>(
          '[data-testid="composer-bar"] textarea,textarea[data-work-group]',
        )
        ?.focus(),
    );
  };
  return (
    <VisualCompanionPane
      key={sessionId}
      scope={{ ...c, sessionId }}
      host={host}
      bridge={host}
      updatedSession={turnPatch?.session}
      hybrid={context.hybrid}
      conflict={returnBannerVisible}
      onFocusComposer={focus}
      onReturnToChat={focus}
      onClose={onClose}
    />
  );
}
export default VisualCompanionPane;

export function applyVisualTurnPatch(
  current: VisualSession,
  incoming: VisualSession,
  onRemote?: (hint: { displayName: string; roundNo: number }) => void,
): VisualSession {
  const next = mergeMonotonicVisualSession(current, incoming);
  if (next !== current && incoming.currentRoundNo > current.currentRoundNo) {
    onRemote?.({
      displayName: incoming.versions.at(-1)?.updatedBy ?? "同事",
      roundNo: incoming.currentRoundNo,
    });
  }
  return next;
}

export function revokeVisualCompanion(scope: VisualDraftScope): void {
  visualDraftStore.destroy(scope);
}
