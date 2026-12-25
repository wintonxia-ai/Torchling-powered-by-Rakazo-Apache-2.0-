import type { CanvasHandoffBlock } from "@rakazo/contracts";
import type { ReactNode } from "react";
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
import { watch } from "../../stage-a/live/transport";
import { Divider, docPaneStyle, useColumnRightMode } from "./columns";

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
  | null;

export interface WorkbenchDocPaneStore {
  getSnapshot(): SplitDocState;
  subscribe(listener: () => void): () => void;
  openDoc(file: FileReference): boolean;
  openCanvas(input: CanvasPaneOpenInput): boolean;
  updateCanvasHandoff(handoff: CanvasHandoffBlock): void;
  expandToModal(): void;
  closeDoc(): void;
  clear(): void;
}

export type WorkbenchDocPaneActions = {
  openDoc: (file: FileReference) => boolean;
  openCanvas: (input: CanvasPaneOpenInput) => boolean;
  updateCanvasHandoff: (handoff: CanvasHandoffBlock) => void;
  expandToModal: () => void;
  closeDoc: () => void;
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
      updateCanvasHandoff: (handoff) => store.updateCanvasHandoff(handoff),
      expandToModal: () => store.expandToModal(),
      closeDoc: () => store.closeDoc(),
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
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setDesktop(window.innerWidth >= SPLIT_DOC_MIN_WIDTH);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);
  return desktop;
}

export function WorkbenchRightPaneHost({ children }: { children: ReactNode }) {
  const splitDoc = useSplitDocState();
  const actions = useWorkbenchDocPane();
  const isDesktop = useSplitDocDesktop();
  const showSplitPane = Boolean(splitDoc && splitDoc.mode === "pane" && isDesktop);

  useColumnRightMode(showSplitPane ? "doc" : "detail");

  if (splitDoc && showSplitPane) {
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
      {splitDoc ? (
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
