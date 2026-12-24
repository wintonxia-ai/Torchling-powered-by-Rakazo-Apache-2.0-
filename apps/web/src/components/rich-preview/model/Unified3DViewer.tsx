import { Button } from "@rakazo/ui-web/components/ui/button";
import { Camera as CameraIcon, RotateCcw, Scan } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEventListener } from "../../../lib/use-event-listener";
import { createGlbRenderer } from "../../../shell-v3/file-spaces/glb-renderer";
import { Notice } from "../../Notice";
import type { Png, Rect } from "./capture";
import { capture } from "./capture";
import type { Camera, Hit } from "./interaction";
import { distance, initialCamera, pick, project } from "./interaction";
import type { ModelScene } from "./scene";

type Props = { scene: ModelScene; signal: AbortSignal; emit: (result: Png) => void };
type Mode = "orbit" | "measure" | "crop";
type Drag = { id: number; x: number; y: number; mode: Mode };
const format = (value: number) => Number(value.toPrecision(7)).toString();
const axes = ["X", "Y", "Z"] as const;

function rectangle(canvas: HTMLCanvasElement, start: Drag, x: number, y: number): Rect {
  const bounds = canvas.getBoundingClientRect();
  const sx = canvas.width / bounds.width,
    sy = canvas.height / bounds.height;
  return {
    x: (Math.min(start.x, x) - bounds.left) * sx,
    y: (Math.min(start.y, y) - bounds.top) * sy,
    width: Math.abs(start.x - x) * sx,
    height: Math.abs(start.y - y) * sy,
  };
}
export function Unified3DViewer({ scene, signal, emit }: Props) {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [unavailable, fallback] = useState(false);
  const [camera, setCamera] = useState<Camera>(initialCamera);
  const [expanded, expand] = useState(false);
  const [mode, setMode] = useState<Mode>("orbit");
  const [hits, mark] = useState<Hit[]>([]);
  const [crop, select] = useState<Rect>();
  const [error, fail] = useState("");
  const [busy, saving] = useState(false);
  const [size, resize] = useState([1, 1] as [number, number]);
  const drag = useRef<Drag | null>(null);
  const renderer = useRef<ReturnType<typeof createGlbRenderer>>(null);
  const latest = useRef(initialCamera);
  useLayoutEffect(() => {
    latest.current = camera;
    renderer.current?.draw(camera);
  }, [camera]);

  useEffect(() => {
    if (!canvas) return;
    let observer: ResizeObserver | undefined;
    let theme: MutationObserver | undefined;
    try {
      const view = createGlbRenderer(canvas, scene);
      if (!view) {
        fallback(true);
        return;
      }
      renderer.current = view;
      const draw = () => {
        view.draw(latest.current);
        resize([canvas.width, canvas.height]);
      };
      observer = new ResizeObserver(draw);
      observer.observe(canvas);
      theme = new MutationObserver(() => {
        view.theme();
        draw();
      });
      theme.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "style", "data-theme"],
      });
      draw();
    } catch {
      fallback(true);
    }
    return () => {
      theme?.disconnect();
      observer?.disconnect();
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [canvas, scene]);

  useEffect(() => {
    const target = expanded ? 1 : 0;
    const from = latest.current.explode;
    if (target === from) return;
    const start = performance.now();
    const instant = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let frame: number;
    function animate(time: number) {
      const t = instant ? 1 : Math.max(0, Math.min(1, (time - start) / 320));
      const explode = t === 1 ? target : from + (target - from) * t * t * (3 - 2 * t);
      setCamera((c) => ({ ...c, explode }));
      if (t < 1) frame = requestAnimationFrame(animate);
    }
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [expanded]);

  function move(dx: number, dy: number, scroll = 0) {
    setCamera((c) => ({
      ...c,
      yaw: c.yaw - dx * 0.008,
      pitch: Math.max(-1.56, Math.min(1.56, c.pitch + dy * 0.008)),
      zoom: Math.max(0.2, Math.min(12, c.zoom * Math.exp(-scroll * 0.0015))),
    }));
  }
  useEventListener(
    canvas,
    "wheel",
    (e) => {
      e.preventDefault();
      if (!drag.current) move(0, 0, e.deltaY * (e.deltaMode === 0 ? 1 : 16));
    },
    { passive: false },
  );
  useEventListener<EventTarget, "webglcontextlost">(canvas, "webglcontextlost", () =>
    fallback(true),
  );

  function switchMode(next: Mode) {
    setMode(next);
    mark([]);
    fail("");
    select(undefined);
    drag.current = null;
  }
  async function snapshot(area?: Rect) {
    const view = renderer.current;
    if (!view || !canvas || busy || signal.aborted) return;
    saving(true);
    fail("");
    try {
      const png = await capture(canvas, () => view.draw(camera), signal, area);
      if (!signal.aborted && renderer.current === view) emit(png);
    } catch {
      if (!signal.aborted) fail("截图失败，请缩小选区后重试");
    } finally {
      if (!signal.aborted) saving(false);
    }
  }
  const markers = hits.map((hit) => project(scene, camera, ...size, hit));
  const [first, second] = hits;
  const clip = camera.clip;
  return (
    <section
      aria-label="3D 模型"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground"
    >
      {unavailable ? (
        <div className="grid flex-1 place-items-center p-4">
          <p role="status">WebGL2 不可用，当前设备只能查看模型信息。</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1 border-b p-2">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="重置视角"
              title="重置视角"
              onClick={() => {
                switchMode("orbit");
                expand(false);
                setCamera(initialCamera);
              }}
            >
              <RotateCcw />
            </Button>
            <Button
              size="sm"
              variant={camera.wire ? "secondary" : "ghost"}
              aria-pressed={camera.wire}
              onClick={() => setCamera({ ...camera, wire: !camera.wire })}
            >
              线框
            </Button>
            <Button
              size="sm"
              variant={clip ? "secondary" : "ghost"}
              aria-pressed={!!clip}
              onClick={() => {
                mark([]);
                setCamera({ ...camera, clip: clip ? undefined : { axis: 0, fraction: 0.5 } });
              }}
            >
              剖切
            </Button>
            {scene.parts.length > 1 && (
              <Button
                size="sm"
                variant={expanded ? "secondary" : "ghost"}
                aria-pressed={expanded}
                onClick={() => expand(!expanded)}
              >
                {expanded ? "还原部件" : "爆炸"}
              </Button>
            )}
            <Button
              size="sm"
              variant={mode === "measure" ? "secondary" : "ghost"}
              aria-pressed={mode === "measure"}
              onClick={() => switchMode(mode === "measure" ? "orbit" : "measure")}
            >
              测距
            </Button>
            <Button
              className="ml-auto"
              size="sm"
              variant={mode === "crop" ? "secondary" : "ghost"}
              disabled={busy}
              aria-pressed={mode === "crop"}
              onClick={() => switchMode(mode === "crop" ? "orbit" : "crop")}
            >
              <Scan />
              框选发 AI
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void snapshot()}>
              <CameraIcon />
              全图发 AI
            </Button>
          </div>
          {clip && (
            <div className="flex flex-wrap items-center justify-center gap-2 border-b p-1">
              {([0, 1, 2] as const).map((axis) => (
                <Button
                  key={axis}
                  size="xs"
                  aria-label={`沿 ${axes[axis]} 轴剖切`}
                  variant={clip.axis === axis ? "secondary" : "ghost"}
                  aria-pressed={clip.axis === axis}
                  onClick={() => {
                    mark([]);
                    setCamera({ ...camera, clip: { ...clip, axis } });
                  }}
                >
                  {axes[axis]}
                </Button>
              ))}
              <input
                className="w-36 accent-primary"
                type="range"
                aria-label="剖切位置"
                min="0"
                max="100"
                value={Math.round(clip.fraction * 100)}
                onChange={(e) => {
                  mark([]);
                  setCamera({
                    ...camera,
                    clip: { ...clip, fraction: e.currentTarget.valueAsNumber / 100 },
                  });
                }}
              />
              <span className="w-10 text-label tabular-nums">
                {Math.round(clip.fraction * 100)}%
              </span>
            </div>
          )}
          <div className="relative min-h-0 flex-1 overflow-hidden bg-linear-to-b from-background to-muted">
            <canvas
              ref={setCanvas}
              tabIndex={0}
              aria-label="3D 模型，拖动或按方向键旋转，滚轮或加减键缩放"
              className={`absolute inset-0 size-full touch-none text-foreground ${mode === "orbit" ? "cursor-grab active:cursor-grabbing" : "cursor-crosshair"}`}
              onKeyDown={(e) => {
                const keys: Record<string, [number, number, number]> = {
                  ArrowLeft: [-20, 0, 0],
                  ArrowRight: [20, 0, 0],
                  ArrowDown: [0, -20, 0],
                  ArrowUp: [0, 20, 0],
                  "+": [0, 0, -100],
                  "=": [0, 0, -100],
                  "-": [0, 0, 100],
                };
                const change = keys[e.key];
                if (e.key === "Escape") switchMode("orbit");
                if (change) {
                  e.preventDefault();
                  move(...change);
                }
              }}
              onPointerDown={(e) => {
                if (!e.isPrimary || e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, mode };
              }}
              onPointerMove={(e) => {
                const from = drag.current;
                if (from?.id !== e.pointerId) return;
                if (from.mode === "orbit") {
                  move(e.clientX - from.x, e.clientY - from.y);
                  from.x = e.clientX;
                  from.y = e.clientY;
                } else if (from.mode === "crop")
                  select(rectangle(e.currentTarget, from, e.clientX, e.clientY));
              }}
              onPointerUp={(e) => {
                const from = drag.current;
                if (from?.id !== e.pointerId) return;
                drag.current = null;
                const surface = e.currentTarget;
                if (from.mode === "crop") {
                  const area = rectangle(surface, from, e.clientX, e.clientY);
                  select(undefined);
                  if (area.width < 2 || area.height < 2) {
                    fail("请拖动框选截图区域");
                    return;
                  }
                  switchMode("orbit");
                  void snapshot(area);
                } else if (from.mode === "measure") {
                  const b = surface.getBoundingClientRect();
                  const hit = pick(
                    scene,
                    camera,
                    surface.width,
                    surface.height,
                    ((e.clientX - b.left) * surface.width) / b.width,
                    ((e.clientY - b.top) * surface.height) / b.height,
                  );
                  fail(hit ? "" : "请点击可见的模型表面");
                  if (hit) mark(first && !second ? [first, hit] : [hit]);
                }
              }}
              onLostPointerCapture={() => {
                drag.current = null;
                select(undefined);
              }}
            />
            {(markers.length > 0 || crop) && (
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 size-full text-primary"
                viewBox={`0 0 ${size[0]} ${size[1]}`}
              >
                {crop && (
                  <rect
                    {...crop}
                    fill="currentColor"
                    fillOpacity=".12"
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                )}
                {markers[0] && markers[1] && (
                  <line
                    x1={markers[0][0]}
                    y1={markers[0][1]}
                    x2={markers[1][0]}
                    y2={markers[1][1]}
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                )}
                {markers.map(([x, y], i) => (
                  <circle
                    key={i === 0 ? "start" : "end"}
                    cx={x}
                    cy={y}
                    r="6"
                    fill="currentColor"
                    className="stroke-background"
                    strokeWidth="2"
                  />
                ))}
              </svg>
            )}
            {mode !== "orbit" && (
              <output className="pointer-events-none absolute inset-x-0 bottom-3 mx-auto w-fit rounded-lg border bg-card px-3 py-1 text-body-sm tabular-nums shadow-sm">
                {mode === "crop"
                  ? "拖动框选区域，松开后交给 AI 草稿确认"
                  : first && second
                    ? `原始距离 ${format(distance(first, second))} ${scene.unit}`
                    : first
                      ? "点击第二点"
                      : "点击第一点"}
              </output>
            )}
          </div>
        </>
      )}
      {error && <Notice tone="warning">{error}</Notice>}
      {scene.warnings.map((warning) => (
        <p className="px-3 text-center text-label text-muted-foreground" key={warning}>
          {warning}
        </p>
      ))}
      <div className="flex flex-wrap justify-center gap-x-5 gap-y-1 border-t p-2 text-label text-muted-foreground tabular-nums">
        <span>节点 {scene.nodes}</span>
        <span>三角面 {scene.triangles.toLocaleString()}</span>
        <span>材质 {scene.materials}</span>
        <span>
          <span className="sr-only">XYZ 尺寸</span>
          {scene.size.map(format).join(" × ")} {scene.unit}
        </span>
      </div>
    </section>
  );
}
