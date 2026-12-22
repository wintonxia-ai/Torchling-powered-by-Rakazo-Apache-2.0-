import { useLayoutEffect, useRef, useState } from "react";

type Preference = { height: number; collapsed: boolean };
const bar = 44;
const minOpen = 198;
const initial = { height: 238, collapsed: false };
function load(key: string): Preference {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      Number.isFinite(saved?.height) &&
      saved.height >= minOpen &&
      typeof saved.collapsed === "boolean"
    )
      return saved;
  } catch {
    /* Restricted browser storage. */
  }
  return initial;
}

export function fitTaskHeight(height: number, limit: number) {
  return height <= (bar + minOpen) / 2 || limit < minOpen
    ? bar
    : Math.min(limit, Math.max(minOpen, Math.round(height)));
}

export function useTaskSplit(uid: string, empty: boolean) {
  const key = "torchling.workbench.tasks.v1." + uid;
  const [pref, setPref] = useState(() => load(key));
  const [emptyExpanded, setEmptyExpanded] = useState(false);
  useLayoutEffect(() => {
    if (!empty) setEmptyExpanded(false);
  }, [empty]);
  const [limit, setLimit] = useState(480);
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const ref = useRef<HTMLHRElement>(null);
  const drag = useRef<{ id: number; y: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const pane = ref.current?.parentElement;
    if (!pane || typeof ResizeObserver === "undefined") return;
    const resize = () => setLimit(Math.max(bar, pane.clientHeight - 160));
    const observer = new ResizeObserver(resize);
    observer.observe(pane);
    resize();
    return () => observer.disconnect();
  }, []);
  const minimized = empty ? !emptyExpanded : pref.collapsed;
  const height = fitTaskHeight(dragHeight ?? (minimized ? bar : pref.height), limit);
  const collapsed = height === bar;
  function save(value: number) {
    const fitted = fitTaskHeight(value, limit);
    const next = { height: fitted === bar ? pref.height : fitted, collapsed: fitted === bar };
    setDragHeight(null);
    // Opening an empty list is temporary and must not change populated lists.
    if (empty) {
      setEmptyExpanded(!next.collapsed);
      setPref({ ...pref, height: next.height });
      return;
    }
    setPref(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* Keep this tab usable. */
    }
  }
  function toggle() {
    save(collapsed ? pref.height : bar);
  }
  const divider = (
    <hr
      ref={ref}
      tabIndex={0}
      aria-label="调整空间任务高度"
      aria-orientation="horizontal"
      aria-valuemin={bar}
      aria-valuemax={limit}
      aria-valuenow={height}
      aria-valuetext={collapsed ? "已收起" : height + " 像素"}
      title="上下拖动调整任务区，双击或按 Enter 收起与恢复"
      className="relative flex h-3 w-full shrink-0 cursor-row-resize touch-none select-none items-center justify-center border-0 bg-dialog/65 outline-none before:absolute before:inset-x-0 before:h-px before:bg-border after:relative after:h-1 after:w-12 after:rounded-full after:bg-muted-foreground/55 hover:bg-tone-jade/10 hover:after:bg-tone-jade focus-visible:after:bg-tone-jade active:after:bg-tone-jade"
      onDoubleClick={toggle}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.currentTarget.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, y: e.clientY, height };
      }}
      onPointerMove={(e) => {
        const start = drag.current;
        if (start?.id === e.pointerId) setDragHeight(start.height + start.y - e.clientY);
      }}
      onPointerUp={(e) => {
        const start = drag.current;
        if (start?.id !== e.pointerId) return;
        drag.current = null;
        save(start.height + start.y - e.clientY);
      }}
      onLostPointerCapture={(e) => {
        if (drag.current?.id === e.pointerId) {
          drag.current = null;
          setDragHeight(null);
        }
      }}
      onKeyDown={(e) => {
        switch (e.key) {
          case "Home":
            save(limit);
            break;
          case "End":
            save(bar);
            break;
          case "Enter":
          case " ":
            toggle();
            break;
          case "ArrowUp":
            save(collapsed ? minOpen : height + 24);
            break;
          case "ArrowDown":
            save(height <= minOpen ? bar : Math.max(minOpen, height - 24));
            break;
          default:
            return;
        }
        e.preventDefault();
      }}
    />
  );
  return { divider, height, collapsed, toggle };
}
