import type { CanvasHandoffBlock } from "@rakazo/contracts";
import type { CompanionSkillSlotId } from "@rakazo/contracts/companion-bridge";
import { SAFE_VISUAL_ID_RE } from "@rakazo/contracts/visual-studio";
import { Sheet, SheetContent, SheetTitle } from "@rakazo/ui-web";
import type { ComponentType, ReactNode } from "react";
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { FileReference } from "../../components/doc-host/types";
import { useEventListener } from "../../lib/use-event-listener";
import { watch } from "../../stage-a/live/transport";
import { companionPaneStyle, Divider, docPaneStyle, useColumnRightMode } from "./columns";
import { notifyCompanionRevoked } from "./companion-host-adapter";
import type { CompanionRendererProps } from "./companion-registry";
import {
  assertAllowedCompanionSlot,
  getCompanionRenderer,
  isAllowedCompanionSlot,
} from "./companion-registry";

export const SPLIT_DOC_MIN_WIDTH = 1280;

export type SplitDocMode = "pane" | "modal";

export type CanvasPaneOpenConfig = {
  handoff: CanvasHandoffBlock;
  canvasUrl?: string;
  exchangeCode?: string;
  exchangeCodeIssuedAtMs?: number;
  exchangeCodeTtlSec?: number;
  sessionTtlSec?: number;
  threadId?: string;
};

export type CanvasPaneOpenInput = CanvasHandoffBlock | CanvasPaneOpenConfig;

export type CompanionScopeType = "bot_thread" | "managed_group";

export type CompanionPaneOpenInput = {
  skillSlotId: CompanionSkillSlotId | string;
  sessionId: string;
  scopeType: CompanionScopeType;
  scopeId: string;
  spaceId: string;
  orgId: string;
};

export type CompanionSplitState = {
  kind: "companion";
  skillSlotId: CompanionSkillSlotId;
  sessionId: string;
  scopeType: CompanionScopeType;
  scopeId: string;
  spaceId: string;
  orgId: string;
  mode: SplitDocMode;
  openedAt: number;
};

export type SplitDocState =
  | {
      kind: "doc";
      file: FileReference;
      mode: SplitDocMode;
      openedAt: number;
    }
  | {
      kind: "canvas";
      handoff: CanvasHandoffBlock;
      canvasUrl?: string;
      exchangeCode?: string;
      exchangeCodeIssuedAtMs?: number;
      exchangeCodeTtlSec?: number;
      sessionTtlSec?: number;
      threadId?: string;
      mode: SplitDocMode;
      openedAt: number;
    }
  | CompanionSplitState
  | null;

export interface WorkbenchDocPaneStore {
  getSnapshot(): SplitDocState;
  subscribe(listener: () => void): () => void;
  openDoc(file: FileReference): boolean;
  openCanvas(input: CanvasPaneOpenInput): boolean;
  openCompanion(input: CompanionPaneOpenInput): boolean;
  updateCanvasHandoff(handoff: CanvasHandoffBlock): void;
  expandToModal(): void;
  closeDoc(): void;
  closeCompanion(): void;
  clear(): void;
}

export type WorkbenchDocPaneActions = {
  openDoc: (file: FileReference) => boolean;
  openCanvas: (input: CanvasPaneOpenInput) => boolean;
  openCompanion: (input: CompanionPaneOpenInput) => boolean;
  updateCanvasHandoff: (handoff: CanvasHandoffBlock) => void;
  expandToModal: () => void;
  closeDoc: () => void;
  closeCompanion: () => void;
  store: WorkbenchDocPaneStore;
};

const LazyDocumentHostModal = lazy(() =>
  import("../../components/doc-host/DocumentHostModal").then((m) => ({
    default: m.DocumentHostModal,
  })),
);

const LazyCanvasScopedWindowHost = lazy(() =>
  import("../../components/doc-host/CanvasScopedWindowHost").then((m) => ({
    default: m.CanvasScopedWindowHost,
  })),
);

function normalizeCanvasInput(input: CanvasPaneOpenInput): CanvasPaneOpenConfig {
  if ("handoff" in input) {
    return input;
  }
  return { handoff: input };
}

function viewportWidth(): number {
  return typeof window === "undefined" ? 0 : window.innerWidth;
}

const COMPANION_FORBIDDEN_KEYS = [
  "handoff",
  "exchangeCode",
  "exchange_code",
  "canvasUrl",
  "iframe",
  "url",
  "src",
] as const;

export function isSafeCompanionOpenInput(input: unknown): input is CompanionPaneOpenInput {
  if (!input || typeof input !== "object") return false;
  const record = input as Record<string, unknown>;
  for (const key of COMPANION_FORBIDDEN_KEYS) {
    if (key in record) return false;
  }
  if (!isAllowedCompanionSlot(record.skillSlotId)) return false;
  if (typeof record.sessionId !== "string" || !SAFE_VISUAL_ID_RE.test(record.sessionId))
    return false;
  if (record.scopeType !== "bot_thread" && record.scopeType !== "managed_group") return false;
  if (typeof record.scopeId !== "string" || record.scopeId.length === 0) return false;
  if (typeof record.spaceId !== "string" || record.spaceId.length === 0) return false;
  if (typeof record.orgId !== "string" || record.orgId.length === 0) return false;
  return true;
}

export function createWorkbenchDocPaneStore(options?: {
  minWidth?: number;
  getViewportWidth?: () => number;
  isEnabled?: () => boolean;
}): WorkbenchDocPaneStore {
  const minWidth = options?.minWidth ?? SPLIT_DOC_MIN_WIDTH;
  const getWidth = options?.getViewportWidth ?? viewportWidth;
  const isEnabled = options?.isEnabled ?? (() => true);
  let state: SplitDocState = null;
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of [...listeners]) listener();
  };

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    openDoc(file) {
      if (!isEnabled() || getWidth() < minWidth) return false;
      state = { kind: "doc", file, mode: "pane", openedAt: Date.now() };
      emit();
      return true;
    },
    openCanvas(input) {
      if (!isEnabled() || getWidth() < minWidth) return false;
      const normalized = normalizeCanvasInput(input);
      state = {
        kind: "canvas",
        handoff: normalized.handoff,
        canvasUrl: normalized.canvasUrl,
        exchangeCode: normalized.exchangeCode,
        exchangeCodeIssuedAtMs: normalized.exchangeCodeIssuedAtMs,
        exchangeCodeTtlSec: normalized.exchangeCodeTtlSec,
        sessionTtlSec: normalized.sessionTtlSec,
        threadId: normalized.threadId,
        mode: "pane",
        openedAt: Date.now(),
      };
      emit();
      return true;
    },
    openCompanion(input) {
      if (!isEnabled() || !isSafeCompanionOpenInput(input)) return false;
      const skillSlotId = assertAllowedCompanionSlot(input.skillSlotId);
      const mode: SplitDocMode = getWidth() < minWidth ? "modal" : "pane";
      state = {
        kind: "companion",
        skillSlotId,
        sessionId: input.sessionId,
        scopeType: input.scopeType,
        scopeId: input.scopeId,
        spaceId: input.spaceId,
        orgId: input.orgId,
        mode,
        openedAt: Date.now(),
      };
      emit();
      return true;
    },
    updateCanvasHandoff(handoff) {
      if (state?.kind !== "canvas") return;
      if (handoff.bindingId === state.handoff.bindingId && handoff.rev <= state.handoff.rev) {
        return;
      }
      state = { ...state, handoff };
      emit();
    },
    expandToModal() {
      if (!state || state.mode === "modal") return;
      state = { ...state, mode: "modal" };
      emit();
    },
    closeDoc() {
      if (state === null) return;
      state = null;
      emit();
    },
    closeCompanion() {
      if (state?.kind !== "companion") return;
      state = null;
      emit();
    },
    clear() {
      if (state === null) return;
      state = null;
      emit();
    },
  };
}

const WorkbenchDocPaneActionsContext = createContext<WorkbenchDocPaneActions | null>(null);

export function WorkbenchDocPaneProvider({
  enabled = true,
  scopeKey,
  children,
}: {
  enabled?: boolean;
  scopeKey?: string;
  children: ReactNode;
}) {
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const [store] = useState(() =>
    createWorkbenchDocPaneStore({
      isEnabled: () => enabledRef.current,
    }),
  );

  // Referentially stable context value so opening/closing docs or typing never re-renders chat consumers.
  const actions = useMemo<WorkbenchDocPaneActions>(
    () => ({
      openDoc: (file) => store.openDoc(file),
      openCanvas: (input) => store.openCanvas(input),
      openCompanion: (input) => store.openCompanion(input),
      updateCanvasHandoff: (handoff) => store.updateCanvasHandoff(handoff),
      expandToModal: () => store.expandToModal(),
      closeDoc: () => store.closeDoc(),
      closeCompanion: () => store.closeCompanion(),
      store,
    }),
    [store],
  );

  const prevScopeRef = useRef(scopeKey);
  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      store.clear();
    }
  }, [scopeKey, store]);

  useEffect(() => {
    if (!enabled) store.clear();
  }, [enabled, store]);

  useEffect(() => {
    const unsubscribe = watch((event, domain) => {
      if (event === "revoked" && domain === "conversation") {
        const current = store.getSnapshot();
        if (current?.kind === "companion") {
          notifyCompanionRevoked({
            skillSlotId: current.skillSlotId,
            sessionId: current.sessionId,
            reason: "revoked",
          });
        }
        store.clear();
      }
    });
    return () => {
      unsubscribe();
      store.clear();
    };
  }, [store]);

  return (
    <WorkbenchDocPaneActionsContext.Provider value={actions}>
      {children}
    </WorkbenchDocPaneActionsContext.Provider>
  );
}

export function useWorkbenchDocPane(): WorkbenchDocPaneActions | null {
  return useContext(WorkbenchDocPaneActionsContext);
}

const noopSubscribe = () => () => {};
const getNullSnapshot = () => null;

export function useSplitDocState(): SplitDocState {
  const actions = useContext(WorkbenchDocPaneActionsContext);
  const store = actions?.store;
  return useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : getNullSnapshot,
    getNullSnapshot,
  );
}

function useSplitDocDesktop(): boolean {
  const [desktop, setDesktop] = useState(() => viewportWidth() >= SPLIT_DOC_MIN_WIDTH);
  useEventListener(typeof window === "undefined" ? null : window, "resize", () => {
    setDesktop(window.innerWidth >= SPLIT_DOC_MIN_WIDTH);
  });
  return desktop;
}

function CompanionRendererView({
  state,
  surface,
  onClose,
}: {
  state: CompanionSplitState;
  surface: SplitDocMode;
  onClose: () => void;
}) {
  const loader = getCompanionRenderer(state.skillSlotId);
  const Lazy = useMemo(() => (loader ? lazy(loader) : null), [loader]);
  const props: CompanionRendererProps = {
    skillSlotId: state.skillSlotId,
    sessionId: state.sessionId,
    scopeType: state.scopeType,
    scopeId: state.scopeId,
    spaceId: state.spaceId,
    orgId: state.orgId,
    surface,
    onClose,
  };
  if (!Lazy) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <span role="status">正在打开视觉工作台…</span>
      </div>
    );
  }
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center p-4">
          <span role="status">正在打开视觉工作台…</span>
        </div>
      }
    >
      <LazyRenderer Lazy={Lazy} props={props} />
    </Suspense>
  );
}

function LazyRenderer({
  Lazy,
  props,
}: {
  Lazy: ComponentType<CompanionRendererProps>;
  props: CompanionRendererProps;
}) {
  return <Lazy {...props} />;
}

export function WorkbenchRightPaneHost({ children }: { children: ReactNode }) {
  const splitDoc = useSplitDocState();
  const actions = useWorkbenchDocPane();
  const isDesktop = useSplitDocDesktop();
  const showSplitPane = Boolean(splitDoc && splitDoc.mode === "pane" && isDesktop);
  const companionOpen = splitDoc?.kind === "companion";

  useColumnRightMode(showSplitPane ? (companionOpen ? "companion" : "doc") : "detail");

  if (splitDoc && showSplitPane) {
    if (splitDoc.kind === "companion") {
      return (
        <>
          <Divider side="right" />
          <aside
            aria-label="视觉工作台分屏"
            data-testid="workbench-split-companion-pane"
            className={companionPaneStyle}
          >
            <CompanionRendererView
              state={splitDoc}
              surface="pane"
              onClose={() => actions?.closeCompanion()}
            />
          </aside>
        </>
      );
    }
    const isCanvas = splitDoc.kind === "canvas";
    return (
      <>
        <Divider side="right" />
        <aside
          aria-label={isCanvas ? "画布分屏" : "文档分屏"}
          data-testid={isCanvas ? "workbench-split-canvas-pane" : "workbench-split-doc-pane"}
          className={docPaneStyle}
        >
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center p-4">
                <span role="status">{isCanvas ? "正在打开画布…" : "正在打开文档…"}</span>
              </div>
            }
          >
            {splitDoc.kind === "canvas" ? (
              <LazyCanvasScopedWindowHost
                handoff={splitDoc.handoff}
                canvasUrl={splitDoc.canvasUrl}
                exchangeCode={splitDoc.exchangeCode}
                exchangeCodeIssuedAtMs={splitDoc.exchangeCodeIssuedAtMs}
                exchangeCodeTtlSec={splitDoc.exchangeCodeTtlSec}
                sessionTtlSec={splitDoc.sessionTtlSec}
                threadId={splitDoc.threadId}
                surface="pane"
                onClose={() => actions?.closeDoc()}
                onExpandModal={() => actions?.expandToModal()}
                onBackToDetails={() => actions?.closeDoc()}
                onHandoffUpdate={(next) => actions?.updateCanvasHandoff(next)}
              />
            ) : (
              <LazyDocumentHostModal
                file={splitDoc.file}
                surface="pane"
                close={() => actions?.closeDoc()}
                onExpandModal={() => actions?.expandToModal()}
                onBackToDetails={() => actions?.closeDoc()}
              />
            )}
          </Suspense>
        </aside>
      </>
    );
  }

  return (
    <>
      {children}
      {splitDoc?.kind === "companion" ? (
        <Sheet
          open
          onOpenChange={(open) => {
            if (!open) actions?.closeCompanion();
          }}
        >
          <SheetContent
            side="right"
            data-testid="workbench-companion-modal"
            className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-none"
            showCloseButton={false}
          >
            <SheetTitle className="sr-only">视觉工作台</SheetTitle>
            <CompanionRendererView
              state={splitDoc}
              surface="modal"
              onClose={() => actions?.closeCompanion()}
            />
          </SheetContent>
        </Sheet>
      ) : null}
      {splitDoc && splitDoc.kind !== "companion" ? (
        <Suspense
          fallback={
            <span role="status">
              {splitDoc.kind === "canvas" ? "正在打开画布…" : "正在打开文档…"}
            </span>
          }
        >
          {splitDoc.kind === "canvas" ? (
            <LazyCanvasScopedWindowHost
              handoff={splitDoc.handoff}
              canvasUrl={splitDoc.canvasUrl}
              exchangeCode={splitDoc.exchangeCode}
              exchangeCodeIssuedAtMs={splitDoc.exchangeCodeIssuedAtMs}
              exchangeCodeTtlSec={splitDoc.exchangeCodeTtlSec}
              sessionTtlSec={splitDoc.sessionTtlSec}
              threadId={splitDoc.threadId}
              surface="modal"
              onClose={() => actions?.closeDoc()}
              onHandoffUpdate={(next) => actions?.updateCanvasHandoff(next)}
            />
          ) : (
            <LazyDocumentHostModal
              file={splitDoc.file}
              surface="modal"
              close={() => actions?.closeDoc()}
            />
          )}
        </Suspense>
      ) : null}
    </>
  );
}
