import { Button, OptionSelect } from "@rakazo/ui-web";
import {
  ArrowRight,
  Blocks,
  CheckCheck,
  CircleDot,
  Focus,
  GitBranch,
  GitMerge,
  List,
  Maximize2,
  Minus,
  Network,
  Plus,
  Route,
  UserRound,
  Workflow,
} from "lucide-react";
import type { CSSProperties, PointerEvent } from "react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { labels } from "../Builder";
import type { Point } from "./layout";
import {
  bezier,
  canConnect,
  cardHeight,
  cardWidth,
  fitZoom,
  geometry,
  manualZoom,
  topology,
} from "./layout";
import type { DisplayGraph, DisplayNode, Graph } from "./schemas";
import { label, nodeLabel, spaceLabel } from "./schemas";

export type Inspect =
  | { kind: "node" | "edge"; id: string }
  | { kind: "connect"; source?: string; target?: string }
  | { kind: "new" | "details" };
type Props = {
  graph: DisplayGraph;
  editable?: Graph;
  paused: boolean;
  active: boolean;
  inspect: (choice: Inspect) => void;
  move: (nodeId: string, point: Point) => void;
  organize: () => void;
};
export const ink = "var(--text-primary, var(--foreground))";
export const paper = "var(--bg-elevated, var(--card))";
export const surface = "var(--bg-surface, var(--muted))";
const accent = "var(--primary)";
const subtle = "var(--border-subtle, var(--border))";
const shadow = "0 5px 18px color-mix(in srgb, var(--foreground) 5%, transparent)";
const leftButton = "rounded-full";
const smallControl = "rounded-full max-sm:px-2";
type Drag = { start: Point; origin: Point; id: string; link: boolean; pointer: number };
export function FlowCanvas({ graph, editable, paused, active, inspect, move, organize }: Props) {
  const [list, setList] = useState(false);
  const [bounds, resize] = useState({ width: 1024, height: 550 });
  const [zoom, setZoom] = useState<number | null>(null);
  const [focus, select] = useState("");
  const [source, link] = useState("");
  const [draw, preview] = useState<Point>();
  const view = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const blockClick = useRef(false);
  const marker = useId();
  const compact = bounds.width < 610;
  const { before, after } = topology(graph);
  const scene = geometry(graph, compact);
  const scale = zoom ?? fitZoom(bounds.width, bounds.height, scene);
  const lineColor = paused
    ? "var(--muted-foreground)"
    : active
      ? "var(--success)"
      : "var(--tone-jade, var(--foreground))";
  useLayoutEffect(() => {
    const element = view.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width && height) resize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [list, graph.nodes.length]);
  useLayoutEffect(() => {
    const el = view.current,
      point = scene.points.get(focus);
    if (!el) return;
    el.scrollLeft =
      point && zoom !== null ? (point.x + cardWidth / 2) * scale - bounds.width / 2 + 12 : 0;
    el.scrollTop =
      point && zoom !== null ? (point.y + cardHeight / 2) * scale - bounds.height / 2 + 12 : 0;
  }, [zoom, focus, bounds, scale, scene.points.get(focus)?.x, scene.points.get(focus)?.y]);
  function locate(id: string) {
    setList(false);
    select(id);
    setZoom(1);
  }
  function pick(n: DisplayNode) {
    if (source) {
      const from = editable?.nodes.find((x) => x.nodeId === source),
        to = editable?.nodes.find((x) => x.nodeId === n.nodeId);
      if (editable && from && to && canConnect(editable, from, to)) {
        inspect({ kind: "connect", source, target: n.nodeId });
        link("");
      }
      return;
    }
    if (scale < 1) locate(n.nodeId);
    inspect({ kind: "node", id: n.nodeId });
  }
  function begin(e: PointerEvent<HTMLButtonElement>, n: DisplayNode, connecting = false) {
    blockClick.current = false;
    if (!editable || e.button !== 0 || (!connecting && (compact || source))) return;
    drag.current = {
      start: { x: e.clientX, y: e.clientY },
      origin: { x: n.x, y: n.y },
      id: n.nodeId,
      link: connecting,
      pointer: e.pointerId,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function dragging(e: PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    const dx = (e.clientX - d.start.x) / scale,
      dy = (e.clientY - d.start.y) / scale;
    if (!blockClick.current && Math.hypot(dx, dy) < 5) return;
    blockClick.current = true;
    if (d.link) {
      link(d.id);
      const origin = scene.points.get(d.id);
      if (origin) preview({ x: origin.x + cardWidth + dx, y: origin.y + cardHeight / 2 + dy });
    } else
      move(d.id, {
        x: Math.max(0, Math.round(d.origin.x + dx)),
        y: Math.max(0, Math.round(d.origin.y + dy)),
      });
  }
  function finish(e: PointerEvent) {
    const d = drag.current;
    drag.current = null;
    preview(undefined);
    if (d?.link && blockClick.current) {
      const button = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-point]");
      const n = button && graph.nodes[Number(button.getAttribute("data-point"))];
      const from = editable?.nodes.find((x) => x.nodeId === d.id),
        to = editable?.nodes.find((x) => x.nodeId === n?.nodeId);
      if (editable && from && to && canConnect(editable, from, to))
        inspect({ kind: "connect", source: d.id, target: to.nodeId });
      link("");
    }
  }
  function card(n: DisplayNode, i: number) {
    const pos = scene.points.get(n.nodeId);
    if (!pos) return null;
    const first = !before.get(n.nodeId)?.length,
      last = !after.get(n.nodeId)?.length;
    const merge = (before.get(n.nodeId)?.length ?? 0) > 1;
    const Icon = first ? CircleDot : merge ? GitMerge : last ? CheckCheck : Blocks;
    const from = editable?.nodes.find((x) => x.nodeId === source),
      to = editable?.nodes.find((x) => x.nodeId === n.nodeId);
    const blocked = !!(editable && from && to && !canConnect(editable, from, to));
    const style: CSSProperties = { width: cardWidth, height: cardHeight, left: pos.x, top: pos.y };
    return (
      <div key={n.nodeId} data-point={i} style={style} className="absolute">
        <button
          type="button"
          aria-label={label(n.title)}
          disabled={blocked}
          className="flex size-full flex-col justify-between rounded-2xl px-4 py-3 text-left outline-offset-4 transition-shadow hover:shadow-lg focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
          style={{
            background: paper,
            color: ink,
            boxShadow: shadow,
            touchAction: editable && !compact ? "none" : "auto",
            outline: focus === n.nodeId ? "2px solid var(--ring)" : undefined,
          }}
          onPointerDown={(e) => begin(e, n)}
          onClick={(e) => {
            if (!blockClick.current || !e.detail) pick(n);
            blockClick.current = false;
          }}
        >
          <span className="flex w-full items-center gap-2 text-body-sm font-medium">
            <Icon size={16} style={{ color: paused ? ink : accent }} />
            <span className="truncate">{spaceLabel(n)}</span>
            {(first || last || merge) && (
              <span className="ms-auto shrink-0 text-caption text-muted-foreground">
                {first
                  ? "起点"
                  : merge
                    ? "joinMode" in n && n.joinMode === "any"
                      ? "任一到达"
                      : "全部到齐"
                    : "终点"}
              </span>
            )}
          </span>
          <strong className="block max-w-full truncate text-heading3 font-semibold">
            {label(n.title)}
          </strong>
          <span className="line-clamp-2 min-h-9 text-balance text-body-sm leading-4.5 text-muted-foreground">
            {label(n.duty, "待填写职责")}
          </span>
          <span className="flex max-w-full items-center gap-1.5 text-body-sm">
            <UserRound size={14} />
            <span className="truncate">{label(n.assigneeLabel, "待指派")}</span>
          </span>
        </button>
        {editable && !compact && (!source || (draw && source === n.nodeId)) && (
          <button
            type="button"
            className="group absolute -right-4 top-1/2 grid size-9 -translate-y-1/2 touch-none place-items-center rounded-full"
            aria-label={`从${label(n.title)}连线`}
            title="拖动或点击后选择目标"
            onPointerDown={(e) => begin(e, n, true)}
            onClick={(e) => {
              if (!blockClick.current || !e.detail) link(n.nodeId);
              blockClick.current = false;
            }}
          >
            <span
              className="grid size-6 scale-50 place-items-center rounded-full motion-safe:transition-transform group-hover:scale-100 group-focus-visible:scale-100"
              style={{ background: paper, boxShadow: `inset 0 0 0 2px ${lineColor}` }}
            >
              <Plus
                size={14}
                className="invisible group-hover:visible group-focus-visible:visible"
              />
            </span>
          </button>
        )}
      </div>
    );
  }
  const curves = graph.edges.flatMap((e) => {
    const a = scene.points.get(e.fromNodeId),
      b = scene.points.get(e.toNodeId);
    if (!a || !b) return [];
    return [
      {
        edge: e,
        ...bezier(a, b, compact),
        name: `${nodeLabel(graph, e.fromNodeId)} → ${nodeLabel(graph, e.toNodeId)}`,
      },
    ];
  });
  const previewFrom = scene.points.get(source);
  return (
    <section
      aria-label="流程画布"
      className={
        list
          ? "relative min-w-0 shrink-0 rounded-2xl"
          : "relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl"
      }
      style={{ background: surface, color: ink }}
    >
      <div className="flex flex-wrap items-center justify-between gap-1 px-2 py-2 sm:px-4 sm:py-3">
        <div className="flex items-center gap-1">
          <Button
            size="lg"
            variant="ghost"
            className={smallControl}
            aria-pressed={!list}
            style={{ background: list ? undefined : paper }}
            onClick={() => setList(false)}
          >
            <Network />
            流程图
          </Button>
          <Button
            size="lg"
            variant="ghost"
            className={smallControl}
            aria-pressed={list}
            style={{ background: list ? paper : undefined }}
            onClick={() => {
              setList(true);
              link("");
            }}
          >
            <List />
            结构清单
          </Button>
        </div>
        <div className="flex min-w-0 items-center gap-1">
          {editable && (
            <>
              <Button
                size="lg"
                variant="ghost"
                className={smallControl}
                aria-label="添加节点"
                title="添加节点"
                disabled={graph.nodes.length >= 24}
                onClick={() => inspect({ kind: "new" })}
              >
                <Plus />
                <span className="max-md:hidden">添加节点</span>
              </Button>
              <Button
                size="lg"
                variant="ghost"
                className={smallControl}
                aria-label="添加连线"
                title="添加连线"
                disabled={graph.nodes.length < 2 || graph.edges.length >= 48}
                onClick={() => inspect({ kind: "connect" })}
              >
                <Route />
                <span className="max-md:hidden">添加连线</span>
              </Button>
              {!list && (
                <Button
                  size="icon-lg"
                  variant="ghost"
                  className={leftButton}
                  aria-label="自动布局"
                  title="自动布局"
                  disabled={!graph.nodes.length}
                  onClick={() => {
                    organize();
                    setZoom(null);
                    select("");
                  }}
                >
                  <Workflow />
                </Button>
              )}
            </>
          )}
        </div>
      </div>
      {source && (
        <div className="flex items-center justify-center gap-2" role="status">
          选择其他空间的下游节点
          <Button size="lg" variant="outline" onClick={() => link("")}>
            取消连线
          </Button>
        </div>
      )}
      {!graph.nodes.length ? (
        <div className="grid flex-1 place-content-center justify-items-center gap-3 py-20">
          <GitBranch size={32} />
          {editable ? (
            <Button size="lg" onClick={() => inspect({ kind: "new" })}>
              添加第一个节点
            </Button>
          ) : (
            "暂无可见节点"
          )}
        </div>
      ) : list ? (
        <div className="divide-y px-4 pb-4">
          {graph.nodes.map((n) => (
            <div
              key={n.nodeId}
              style={{ borderColor: subtle }}
              className="flex flex-col items-start gap-2 py-3"
            >
              <Button
                size="lg"
                className="max-w-full"
                variant="ghost"
                onClick={() => inspect({ kind: "node", id: n.nodeId })}
              >
                <CircleDot />
                <span className="truncate">
                  {label(n.title)} · {spaceLabel(n)}
                </span>
              </Button>
              <p className="px-3 text-body-sm">
                {label(n.assigneeLabel)} · {label(n.duty)}
              </p>
              {curves
                .filter(({ edge }) => edge.fromNodeId === n.nodeId)
                .map(({ edge }) => (
                  <Button
                    size="lg"
                    variant="ghost"
                    key={edge.edgeId}
                    className="max-w-full"
                    onClick={() => inspect({ kind: "edge", id: edge.edgeId })}
                  >
                    <ArrowRight />
                    <span className="truncate">
                      {nodeLabel(graph, edge.toNodeId)} ·{" "}
                      {edge.allowedFields.map((f) => labels[f]).join("、")} ·{" "}
                      {edge.requireReview ? "需审批" : "直接交接"}
                    </span>
                  </Button>
                ))}
            </div>
          ))}
        </div>
      ) : (
        <>
          <div
            ref={view}
            data-canvas=""
            data-zoom={scale}
            className="relative min-h-[300px] flex-1 overflow-auto overscroll-contain sm:min-h-[360px]"
            style={{
              backgroundImage: `radial-gradient(circle, color-mix(in srgb, ${ink} 11%, transparent) 0.9px, transparent 1px)`,
              backgroundSize: "20px 20px",
            }}
            onPointerMove={dragging}
            onPointerUp={finish}
            onPointerCancel={() => {
              drag.current = null;
              preview(undefined);
              link("");
            }}
          >
            <div
              className="absolute inset-0 grid place-items-center overflow-clip p-3"
              style={{ minWidth: scene.width * scale + 24, minHeight: scene.height * scale + 24 }}
            >
              <div
                className="relative"
                style={{ width: scene.width * scale, height: scene.height * scale }}
              >
                <div
                  className="absolute left-0 top-0 origin-top-left"
                  style={{ width: scene.width, height: scene.height, transform: `scale(${scale})` }}
                >
                  <svg
                    width={scene.width}
                    height={scene.height}
                    aria-hidden="true"
                    className="absolute inset-0 overflow-visible"
                  >
                    <defs>
                      <marker
                        id={marker}
                        viewBox="0 0 10 10"
                        refX="10"
                        refY="5"
                        markerWidth="6"
                        markerHeight="6"
                        orient="auto"
                      >
                        <path d="M 0 0 L 10 5 L 0 10 Z" fill={lineColor} />
                      </marker>
                    </defs>
                    {curves.map(({ edge, path }) => (
                      <g key={edge.edgeId}>
                        <path
                          d={path}
                          data-link=""
                          stroke={lineColor}
                          strokeWidth={2}
                          fill="none"
                          strokeDasharray={paused || !edge.grantActive ? "6 5" : undefined}
                          markerEnd={`url(#${marker})`}
                        />
                        <path
                          d={path}
                          stroke="transparent"
                          strokeWidth={20}
                          fill="none"
                          className="cursor-pointer"
                          onPointerUp={() => {
                            if (!drag.current) inspect({ kind: "edge", id: edge.edgeId });
                          }}
                        />
                      </g>
                    ))}
                    {draw && previewFrom && (
                      <path
                        d={`M${previewFrom.x + cardWidth},${previewFrom.y + cardHeight / 2} L${draw.x},${draw.y}`}
                        stroke={accent}
                        strokeDasharray="5 3"
                        pointerEvents="none"
                      />
                    )}
                  </svg>
                  {graph.nodes.map(card)}
                  {curves.map(({ edge, x, y, name }) => (
                    <button
                      type="button"
                      key={edge.edgeId}
                      aria-label={`连线 ${name}`}
                      title={label(edge.conditionLabel || edge.contract)}
                      className="absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-ring"
                      style={{
                        left: x,
                        top: y,
                        height: Math.max(36, 36 / scale),
                        minWidth: Math.max(40, 36 / scale),
                      }}
                      onClick={() => inspect({ kind: "edge", id: edge.edgeId })}
                    >
                      <span
                        className="whitespace-nowrap rounded-full px-2 py-1 text-label font-medium"
                        style={{
                          background: paper,
                          color: paused ? ink : edge.requireReview ? accent : ink,
                          boxShadow: shadow,
                        }}
                      >
                        {edge.requireReview
                          ? "需审批"
                          : edge.conditionLabel
                            ? label(edge.conditionLabel)
                                .replace(/(.+)分支$/, "$1")
                                .replace(/^(.{4}).{2,}$/, "$1…")
                            : "交接"}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-1 px-2 py-2 sm:px-4 sm:py-3">
            <div className="flex min-w-0 items-center gap-1">
              <Focus className="hidden sm:block" size={16} />
              <OptionSelect
                size="lg"
                aria-label="快速定位节点"
                className="min-w-0 max-w-44 border-transparent bg-transparent shadow-none max-sm:max-w-32"
                placeholder="定位节点"
                value={null}
                onValueChange={locate}
                options={graph.nodes.map((n) => ({ value: n.nodeId, label: label(n.title) }))}
              />
            </div>
            <div className="flex shrink-0 items-center">
              <Button
                aria-label="缩小"
                size="icon-lg"
                variant="ghost"
                onClick={() => setZoom(manualZoom(scale - 0.1))}
                disabled={scale <= 0.5}
              >
                <Minus />
              </Button>
              <span className="min-w-10 text-center text-body-sm tabular-nums">
                {Math.round(scale * 100)}%
              </span>
              <Button
                aria-label="放大"
                size="icon-lg"
                variant="ghost"
                onClick={() => setZoom(manualZoom(scale + 0.1))}
                disabled={scale >= 1.5}
              >
                <Plus />
              </Button>
              <Button
                aria-label="全景居中"
                size="lg"
                variant="ghost"
                className={smallControl}
                onClick={() => {
                  setZoom(null);
                  select("");
                  if (view.current) {
                    view.current.scrollTop = 0;
                    view.current.scrollLeft = 0;
                  }
                }}
              >
                <Maximize2 />
                全景
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
