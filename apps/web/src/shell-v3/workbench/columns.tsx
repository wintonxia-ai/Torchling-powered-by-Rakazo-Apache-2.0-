import type { CSSProperties, ReactNode } from "react";
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";

type Widths = { left: number; right: number };
type Side = keyof Widths;
export type RightColumnMode = "detail" | "doc" | "companion";
const minimum = { left: 240, right: 280 };
const maximum = { left: 460, right: 540 };
const defaults = { left: 300, right: 336 };
export const DOC_PANE_MIN_CENTER = 380;
export const DOC_PANE_DEFAULT_MAX = 560;
export const TORCH_NAV_WIDTH = 68;
export const COMPANION_CENTER_MIN = 360;
const pref = "torchling.workspace.columns.v1";
export function resetColumn(wanted: Widths, side: Side) {
  return { ...wanted, [side]: defaults[side] };
}
export function defaultDocRightWidth(width: number, left: number) {
  return Math.max(minimum.right, Math.min(DOC_PANE_DEFAULT_MAX, Math.floor((width - left) * 0.5)));
}
function stored() {
  try {
    const q = JSON.parse(localStorage.getItem(pref) ?? "null");
    if (Number.isFinite(q?.left) && Number.isFinite(q?.right))
      return { left: q.left, right: q.right };
  } catch {
    /* Storage can be unavailable in restricted windows. */
  }
  return defaults;
}

export type CompanionColumnFit = {
  left: number;
  center: number;
  right: number;
  net: number;
};

export function companionNetWidth(viewport: number) {
  return Math.max(0, viewport - TORCH_NAV_WIDTH);
}

export function companionCenterLimits(viewport: number) {
  if (viewport >= 2560) return { min: COMPANION_CENTER_MIN, max: 600, fallback: 600 };
  if (viewport >= 1920) return { min: COMPANION_CENTER_MIN, max: 520, fallback: 520 };
  if (viewport >= 1440) return { min: COMPANION_CENTER_MIN, max: 520, fallback: 460 };
  return { min: COMPANION_CENTER_MIN, max: 490, fallback: 420 };
}

export function companionDefaultLeft(viewport: number, leftCollapsed: boolean) {
  if (leftCollapsed || viewport < 1920) return 0;
  if (viewport >= 2560) return 300;
  return 260;
}

export function companionRightMinimum(viewport: number) {
  if (viewport >= 1920) return 960;
  if (viewport >= 1440) return 800;
  return 720;
}

export function clampCompanionCenter(viewport: number, center: number) {
  const limits = companionCenterLimits(viewport);
  return Math.max(limits.min, Math.min(limits.max, Math.round(center)));
}

export function fitCompanionColumns(
  viewport: number,
  leftCollapsed: boolean,
  centerWanted?: number | null,
): CompanionColumnFit {
  const net = companionNetWidth(viewport);
  const collapsed = leftCollapsed || viewport < 1920;
  const left = companionDefaultLeft(viewport, collapsed);
  const center = clampCompanionCenter(
    viewport,
    centerWanted ?? companionCenterLimits(viewport).fallback,
  );
  const right = Math.max(0, net - left - center);
  return { left, center, right, net };
}

export function fitColumns(
  value: Widths,
  width: number,
  rightVisible: boolean,
  rightMode: RightColumnMode = "detail",
  companion?: { leftCollapsed: boolean; viewport: number; center?: number | null },
) {
  if (rightMode === "companion") {
    const fitted = fitCompanionColumns(
      companion?.viewport ?? width + TORCH_NAV_WIDTH,
      companion?.leftCollapsed ?? true,
      companion?.center,
    );
    return { left: fitted.left, right: fitted.right };
  }
  if (rightMode === "doc") {
    const left = Math.max(
      minimum.left,
      Math.min(
        maximum.left,
        value.left,
        width - DOC_PANE_MIN_CENTER - (rightVisible ? minimum.right : 0),
      ),
    );
    const maxRight = Math.max(minimum.right, width - left - DOC_PANE_MIN_CENTER);
    const right = Math.max(minimum.right, Math.min(maxRight, value.right));
    return { left, right };
  }
  const left = Math.max(
    240,
    Math.min(maximum.left, value.left, width - 420 - (rightVisible ? minimum.right : 0)),
  );
  const right = Math.max(280, Math.min(maximum.right, value.right, width - left - 420));
  return { left, right };
}

type ColumnsValue = {
  widths: Widths;
  limits: Widths;
  minimumRight: number;
  set: (side: Side, value: number, save?: boolean) => void;
  reset: (side: Side) => void;
  setRightMode: (mode: RightColumnMode) => void;
  rightMode: RightColumnMode;
  leftCollapsed: boolean;
  setLeftCollapsed: (collapsed: boolean) => void;
  autoCollapsedForCompanion: boolean;
};

const Columns = createContext<ColumnsValue | null>(null);

export function useColumns() {
  return useContext(Columns);
}

export function useColumnRightMode(mode: RightColumnMode) {
  const layout = useContext(Columns);
  const setRightMode = layout?.setRightMode;
  useLayoutEffect(() => {
    if (!setRightMode || mode === "detail") return;
    setRightMode(mode);
    return () => setRightMode("detail");
  }, [setRightMode, mode]);
}

export function PaneLayout({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [wanted, change] = useState<Widths>(stored);
  const [rightMode, setRightModeState] = useState<RightColumnMode>("detail");
  const [docRight, setDocRight] = useState<number | null>(null);
  const [companionCenter, setCompanionCenter] = useState<number | null>(null);
  const [width, measure] = useState(() => window.innerWidth);
  const [leftCollapsed, setLeftCollapsedState] = useState(false);
  const [autoCollapsedForCompanion, setAutoCollapsedForCompanion] = useState(false);
  const rememberedLeftCollapsed = useRef(false);
  const setRightMode = useCallback((mode: RightColumnMode) => {
    setRightModeState((prev) => (prev === mode ? prev : mode));
  }, []);
  const setLeftCollapsed = useCallback((collapsed: boolean) => {
    setLeftCollapsedState(collapsed);
  }, []);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure(root.clientWidth));
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const viewport = typeof window === "undefined" ? width : window.innerWidth;
  useLayoutEffect(() => {
    if (rightMode === "companion" && viewport >= 1280 && viewport < 1920) {
      if (!autoCollapsedForCompanion) {
        rememberedLeftCollapsed.current = leftCollapsed;
        setLeftCollapsedState(true);
        setAutoCollapsedForCompanion(true);
      }
      return;
    }
    if (autoCollapsedForCompanion) {
      setLeftCollapsedState(rememberedLeftCollapsed.current);
      setAutoCollapsedForCompanion(false);
    }
  }, [rightMode, viewport, autoCollapsedForCompanion, leftCollapsed]);
  const rightVisible = window.innerWidth >= 1280;
  const collapsed = leftCollapsed || (rightMode === "companion" && viewport < 1920);
  const effectiveWanted =
    rightMode === "doc"
      ? {
          left: wanted.left,
          right: docRight ?? defaultDocRightWidth(width, Math.min(maximum.left, wanted.left)),
        }
      : wanted;
  const companionFit =
    rightMode === "companion" ? fitCompanionColumns(viewport, collapsed, companionCenter) : null;
  const widths = companionFit
    ? { left: companionFit.left, right: companionFit.right }
    : fitColumns(effectiveWanted, width, rightVisible, rightMode);
  const minCenter =
    rightMode === "doc"
      ? DOC_PANE_MIN_CENTER
      : rightMode === "companion"
        ? COMPANION_CENTER_MIN
        : 420;
  const companionLimits = companionCenterLimits(viewport);
  const limits = companionFit
    ? {
        left: collapsed ? 0 : maximum.left,
        right: Math.max(
          companionRightMinimum(viewport),
          companionFit.net - companionFit.left - companionLimits.min,
        ),
      }
    : {
        left: Math.max(
          minimum.left,
          Math.min(maximum.left, width - minCenter - (rightVisible ? widths.right : 0)),
        ),
        right:
          rightMode === "doc"
            ? Math.max(minimum.right, width - widths.left - DOC_PANE_MIN_CENTER)
            : Math.max(minimum.right, Math.min(maximum.right, width - widths.left - 420)),
      };
  const update = (next: Widths, save: boolean) => {
    change(next);
    if (save)
      try {
        localStorage.setItem(pref, JSON.stringify(next));
      } catch {
        /* Keep this tab usable. */
      }
  };
  return (
    <Columns.Provider
      value={{
        widths,
        limits,
        minimumRight: companionFit
          ? companionFit.net - companionFit.left - companionLimits.max
          : minimum.right,
        set: (side, value, save = true) => {
          if (rightMode === "companion" && side === "right") {
            const net = companionNetWidth(viewport);
            const left = widths.left;
            const nextRight = Math.round(value);
            const nextCenter = clampCompanionCenter(viewport, net - left - nextRight);
            setCompanionCenter(nextCenter);
            return;
          }
          const clamped = Math.round(Math.max(minimum[side], Math.min(limits[side], value)));
          if (rightMode === "doc" && side === "right") {
            setDocRight(clamped);
            return;
          }
          update({ ...wanted, [side]: clamped }, save);
        },
        reset: (side) => {
          if (rightMode === "companion" && side === "right") {
            setCompanionCenter(null);
            return;
          }
          if (rightMode === "doc" && side === "right") {
            setDocRight(null);
            return;
          }
          update(resetColumn(wanted, side), true);
        },
        setRightMode,
        rightMode,
        leftCollapsed: collapsed,
        setLeftCollapsed,
        autoCollapsedForCompanion,
      }}
    >
      <div
        ref={ref}
        data-companion-collapsed={(rightMode === "companion" && collapsed) || undefined}
        className="relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden data-[companion-collapsed=true]:[&>[data-testid=shell-root]]:pt-12 data-[companion-collapsed=true]:[&>section>header]:pt-12"
        style={
          {
            "--desk-left": `${widths.left}px`,
            "--desk-right": `${widths.right}px`,
          } as CSSProperties
        }
      >
        {children}
      </div>
    </Columns.Provider>
  );
}
export const directoryStyle = "w-full shrink-0 flex-col border-e md:w-(--desk-left)";
export const drawerDirectoryStyle =
  "w-[min(calc(100%-48px),20rem)] shrink-0 flex-col border-e md:w-(--desk-left)";
export const detailStyle =
  "hidden min-h-0 min-w-0 w-(--desk-right) max-w-full shrink-0 box-border overflow-x-hidden overflow-y-auto overscroll-contain border-s bg-dialog p-4 xl:block";
export const docPaneStyle =
  "hidden h-full min-h-0 w-(--desk-right) shrink-0 flex-col overflow-hidden border-s bg-dialog xl:flex";
export const companionPaneStyle =
  "hidden h-full min-h-0 w-(--desk-right) shrink-0 flex-col overflow-hidden border-s bg-dialog xl:flex";
export function Divider({ side }: { side: Side }) {
  const layout = useContext(Columns);
  const [drag, setDrag] = useState<{ id: number; x: number; size: number } | null>(null);
  if (!layout) return null;
  if (side === "left" && layout.leftCollapsed) return null;
  const left = side === "left";
  const direction = left ? 1 : -1;
  const current = layout.widths[side];
  const label = left ? "调整左栏宽度" : "调整右栏宽度";
  const minValue = left ? minimum.left : layout.minimumRight;
  return (
    <hr
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={minValue}
      aria-valuemax={layout.limits[side]}
      aria-valuenow={current}
      tabIndex={0}
      title={`${label}，双击恢复默认宽度`}
      className={`relative z-20 -mx-1 h-full self-stretch border-0 hidden w-2 shrink-0 cursor-col-resize touch-none select-none items-center justify-center outline-none before:h-full before:w-0.5 hover:before:bg-tone-jade/50 focus-visible:before:bg-tone-jade ${left ? "md:flex" : "xl:flex"} ${drag ? "before:bg-tone-jade" : ""}`}
      onDoubleClick={() => layout.reset(side)}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ id: e.pointerId, x: e.clientX, size: current });
      }}
      onPointerMove={(e) => {
        if (drag?.id === e.pointerId)
          layout.set(side, drag.size + direction * (e.clientX - drag.x), false);
      }}
      onPointerUp={(e) => {
        if (drag?.id === e.pointerId)
          layout.set(side, drag.size + direction * (e.clientX - drag.x));
        setDrag(null);
      }}
      onLostPointerCapture={() => setDrag(null)}
      onKeyDown={(e) => {
        if (e.key === "Home" || e.key === "Enter") {
          e.preventDefault();
          layout.reset(side);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          layout.set(side, current + (e.key === "ArrowRight" ? 12 : -12) * direction);
        }
      }}
    />
  );
}
