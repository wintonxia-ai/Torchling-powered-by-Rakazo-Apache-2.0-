import type { CSSProperties, ReactNode } from "react";
import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";

type Widths = { left: number; right: number };
type Side = keyof Widths;
const minimum = { left: 240, right: 280 };
const maximum = { left: 460, right: 540 };
const defaults = { left: 300, right: 336 };
const pref = "torchling.workspace.columns.v1";
export function resetColumn(wanted: Widths, side: Side) {
  return { ...wanted, [side]: defaults[side] };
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
export function fitColumns(value: Widths, width: number, rightVisible: boolean) {
  const left = Math.max(
    240,
    Math.min(maximum.left, value.left, width - 420 - (rightVisible ? minimum.right : 0)),
  );
  const right = Math.max(280, Math.min(maximum.right, value.right, width - left - 420));
  return { left, right };
}
const Columns = createContext<{
  widths: Widths;
  limits: Widths;
  set: (side: Side, value: number, save?: boolean) => void;
  reset: (side: Side) => void;
} | null>(null);
export function PaneLayout({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [wanted, change] = useState<Widths>(stored);
  const [width, measure] = useState(() => window.innerWidth);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure(root.clientWidth));
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const rightVisible = window.innerWidth >= 1280;
  const widths = fitColumns(wanted, width, rightVisible);
  const limits = {
    left: Math.max(240, Math.min(maximum.left, width - 420 - (rightVisible ? widths.right : 0))),
    right: Math.max(280, Math.min(maximum.right, width - widths.left - 420)),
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
        set: (side, value, save = true) =>
          update(
            {
              ...wanted,
              [side]: Math.round(Math.max(minimum[side], Math.min(limits[side], value))),
            },
            save,
          ),
        reset: (side) => update(resetColumn(wanted, side), true),
      }}
    >
      <div
        ref={ref}
        className="relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden"
        style={
          {
            "--desk-left": widths.left + "px",
            "--desk-right": widths.right + "px",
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
  "hidden min-h-0 w-(--desk-right) shrink-0 overflow-y-auto overscroll-contain border-s bg-dialog p-4 xl:block";
export function Divider({ side }: { side: Side }) {
  const layout = useContext(Columns);
  const [drag, setDrag] = useState<{ id: number; x: number; size: number } | null>(null);
  if (!layout) return null;
  const left = side === "left";
  const direction = left ? 1 : -1;
  const current = layout.widths[side];
  const label = left ? "调整左栏宽度" : "调整右栏宽度";
  return (
    <hr
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={minimum[side]}
      aria-valuemax={layout.limits[side]}
      aria-valuenow={current}
      tabIndex={0}
      title={label + "，双击恢复默认宽度"}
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
