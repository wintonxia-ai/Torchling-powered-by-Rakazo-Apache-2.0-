import { Button } from "@rakazo/ui-web";
import { ArrowDownToLine, Box, Boxes, Grid3X3, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { downloadBlob } from "../../components/doc-host/api";
import { visibleLabel } from "../../components/doc-host/types";
import { TorchlingModal } from "../../components/TorchlingModal";
import { useEventListener } from "../../lib/use-event-listener";
import type { Space } from "./client";
import { client, failure, fileParams } from "./client";
import type { GlbModel } from "./glb-parser";
import { MAX_GLB_BYTES, parseGlb } from "./glb-parser";
import { createGlbRenderer, initialCamera } from "./glb-renderer";

type Props = {
  id: string;
  name: string;
  size: number;
  space: Space;
  close: () => void;
  download: () => void;
};
type Preview = { model: GlbModel; blob: Blob };
function dimensions([x, y, z]: GlbModel["size"]) {
  const mm = Math.max(x, y, z) < 1;
  return (
    [x, z, y].map((n) => Number((n * (mm ? 1000 : 1)).toPrecision(6))).join(" × ") +
    (mm ? " mm" : " m")
  );
}

function Statistics({ model, card = false }: { model: GlbModel; card?: boolean }) {
  const items = [
    ["节点", model.nodes.toLocaleString()],
    ["三角面", model.triangles.toLocaleString()],
    ...(card ? [["材质", model.materials.toLocaleString()]] : []),
    ["长 × 宽 × 高", dimensions(model.size)],
  ];
  return (
    <dl
      className={
        card
          ? "grid gap-3 text-body-sm"
          : "flex shrink-0 flex-wrap items-center justify-center gap-x-6 gap-y-1 border-t px-4 py-3 text-label"
      }
    >
      {items.map(([label, value]) => (
        <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-2">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Orbit({
  model,
  wire,
  reset,
  unavailable,
}: {
  model: GlbModel;
  wire: boolean;
  reset: number;
  unavailable: () => void;
}) {
  const [canvas, target] = useState<HTMLCanvasElement | null>(null);
  const renderer = useRef<ReturnType<typeof createGlbRenderer>>(null);
  const camera = useRef({ ...initialCamera });
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  useEffect(() => {
    if (!canvas) return;
    try {
      const view = createGlbRenderer(canvas, model);
      if (!view) {
        unavailable();
        return;
      }
      renderer.current = view;
      const redraw = () => view.draw(camera.current);
      const resize = new ResizeObserver(redraw);
      resize.observe(canvas);
      const theme = new MutationObserver(() => {
        view.theme();
        redraw();
      });
      theme.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-theme", "style"],
      });
      redraw();
      return () => {
        theme.disconnect();
        resize.disconnect();
        view.dispose();
        renderer.current = null;
      };
    } catch {
      unavailable();
    }
  }, [canvas, model, unavailable]);

  useEffect(() => {
    camera.current.wire = wire;
    renderer.current?.draw(camera.current);
  }, [wire]);

  useEffect(() => {
    if (reset > 0) {
      camera.current = { ...initialCamera, wire: camera.current.wire };
      renderer.current?.draw(camera.current);
    }
  }, [reset]);

  const move = (dx: number, dy: number, scroll = 0) => {
    const state = camera.current;
    state.yaw -= dx * 0.008;
    state.pitch = Math.max(-1.56, Math.min(1.56, state.pitch + dy * 0.008));
    state.zoom = Math.max(0.2, Math.min(12, state.zoom * Math.exp(-scroll * 0.0015)));
    renderer.current?.draw(state);
  };
  useEventListener(
    canvas,
    "wheel",
    (e) => {
      e.preventDefault();
      move(0, 0, e.deltaY * (e.deltaMode === 0 ? 1 : 16));
    },
    { passive: false },
  );
  useEventListener<EventTarget, "webglcontextlost">(canvas, "webglcontextlost", unavailable);
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden border-t bg-linear-to-b from-background to-muted">
      <canvas
        ref={target}
        aria-label="3D 模型，拖动或按方向键旋转，滚轮或加减键缩放"
        tabIndex={0}
        className="absolute inset-0 size-full cursor-grab touch-none text-foreground active:cursor-grabbing"
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => {
          const from = drag.current;
          if (from?.id !== e.pointerId) return;
          move(e.clientX - from.x, e.clientY - from.y);
          from.x = e.clientX;
          from.y = e.clientY;
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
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
          const delta = keys[e.key];
          if (delta) {
            e.preventDefault();
            move(...delta);
          }
        }}
      />
    </div>
  );
}

export default function GlbPreviewViewer({ id, name, size, space, close, download }: Props) {
  const [preview, ready] = useState<Preview>();
  const [error, fail] = useState("");
  const [fallback, setFallback] = useState(false);
  const [wire, toggle] = useState(false);
  const [reset, restore] = useState(0);
  const unavailable = useCallback(() => setFallback(true), []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const read = async () => {
      const tooLarge = "模型超过 32 MiB 预览上限，请下载原文件查看。";
      if (size > MAX_GLB_BYTES) throw Error(tooLarge);
      const blob = await client(signal, space.native ?? undefined)<Blob>(
        "read",
        { ...fileParams(space), id },
        space.kind === "drive",
      );
      if (blob.size > MAX_GLB_BYTES) throw Error(tooLarge);
      const buffer = await blob.arrayBuffer();
      signal.throwIfAborted();
      try {
        ready({ model: parseGlb(buffer), blob });
      } catch {
        fail("无法预览此模型。请确认文件是完整的 GLB 2.0 静态三角网格。");
      }
    };
    void read().catch((e) => {
      if (!signal.aborted) fail(failure(e));
    });
    return () => controller.abort();
  }, [id, size, space]);
  const save = () => (preview ? downloadBlob(preview.blob, name) : download());
  return (
    <TorchlingModal
      size="xl"
      layout="reader"
      title={visibleLabel(name)}
      icon={<Box />}
      onClose={close}
      actions={
        preview && !fallback ? (
          <>
            <Button
              size="sm"
              variant={wire ? "outline" : "ghost"}
              onClick={() => toggle((v) => !v)}
              aria-label="线框"
              title="切换线框"
              aria-pressed={wire}
            >
              <Grid3X3 />
              <span className="hidden sm:inline">线框</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => restore((n) => n + 1)}
              aria-label="重置视角"
              title="重置视角"
            >
              <RotateCcw />
              <span className="hidden sm:inline">重置视角</span>
            </Button>
            <Button size="sm" variant="ghost" onClick={save} aria-label="下载原件" title="下载原件">
              <ArrowDownToLine />
            </Button>
          </>
        ) : null
      }
    >
      {preview && !fallback ? (
        <>
          <Orbit model={preview.model} wire={wire} reset={reset} unavailable={unavailable} />
          <Statistics model={preview.model} />
        </>
      ) : (
        <div className="flex flex-1 items-center justify-center bg-muted/40 p-4">
          {preview ? (
            <section className="grid w-full max-w-sm gap-5 rounded-xl border bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 font-semibold">
                <Boxes />
                3D 模型体检
              </div>
              <Statistics model={preview.model} card />
              <p className="text-body-sm text-muted-foreground">
                当前设备的 WebGL2 不可用，可下载原件查看。
              </p>
              <Button onClick={save}>
                <ArrowDownToLine />
                下载原件
              </Button>
            </section>
          ) : error ? (
            <div className="grid justify-items-center gap-4">
              <p role="alert">{error}</p>
              <Button onClick={save}>下载原件</Button>
            </div>
          ) : (
            <span role="status">正在读取模型…</span>
          )}
        </div>
      )}
    </TorchlingModal>
  );
}
