import type { PreviewResult } from "@rakazo/contracts";
import type { SandboxTools } from "@rakazo/contracts/cad-preview";
import { Button } from "@rakazo/ui-web/components/ui/button";
import { useEffect, useRef, useState } from "react";
import type { DxfDrawing } from "./dxf.worker";
import type { FontSession } from "./dxf-fonts";
import { loadByof, loadCadFonts, releaseFonts, textMissing } from "./dxf-fonts";
import type { Viewport } from "./dxf-scene";
import { drawDrawing, drawingBounds, fitViewport, panBy, zoomAt } from "./dxf-scene";

const MAX_PNG = 8 * 1024 * 1024;
const MAX_PIXELS = 4_194_304;
const MAX_SIDE = 4096;

type Props = {
  drawing: DxfDrawing;
  tools?: SandboxTools;
  signal: AbortSignal;
  emit: (result: PreviewResult) => void;
};

async function encodePng(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<PreviewResult> {
  signal.throwIfAborted();
  const scale = Math.min(
    1,
    MAX_SIDE / Math.max(canvas.width, canvas.height),
    Math.sqrt(MAX_PIXELS / (canvas.width * canvas.height)),
  );
  const target = document.createElement("canvas");
  target.width = Math.max(1, Math.floor(canvas.width * scale));
  target.height = Math.max(1, Math.floor(canvas.height * scale));
  try {
    const ctx = target.getContext("2d");
    if (!ctx) throw Error("无法生成截图");
    ctx.drawImage(canvas, 0, 0, target.width, target.height);
    const blob = await new Promise<Blob | null>((resolve) => target.toBlob(resolve, "image/png"));
    signal.throwIfAborted();
    if (blob?.type !== "image/png" || blob.size > MAX_PNG) throw Error("截图超过上限");
    const bytes = await blob.arrayBuffer();
    return { kind: "png", bytes, width: target.width, height: target.height };
  } finally {
    target.width = target.height = 0;
  }
}

export function DxfViewer({ drawing, tools, signal, emit }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [visible, setVisible] = useState(() => new Set(drawing.layers));
  const [view, setView] = useState<Viewport>({ scale: 1, ox: 0, oy: 0, width: 800, height: 560 });
  const [fonts, setFonts] = useState<FontSession>({
    family: "sans-serif",
    loaded: [],
    missingAsset: true,
    faces: [],
  });
  const [error, setError] = useState("");
  const facesRef = useRef<FontFace[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    const active = AbortSignal.any([signal, controller.signal]);
    void loadCadFonts(tools, active)
      .then((session) => {
        if (active.aborted) {
          releaseFonts(session);
          return;
        }
        facesRef.current = session.faces;
        setFonts(session);
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, [signal, tools]);

  useEffect(() => {
    const release = () => {
      for (const face of facesRef.current) {
        try {
          document.fonts.delete(face);
        } catch {
          /* session fonts are best-effort */
        }
      }
      facesRef.current = [];
    };
    if (signal.aborted) release();
    signal.addEventListener("abort", release, { once: true });
    return () => {
      signal.removeEventListener("abort", release);
      release();
    };
  }, [signal]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = Math.max(320, canvas.clientWidth || 800);
    const height = Math.max(240, canvas.clientHeight || 560);
    canvas.width = width;
    canvas.height = height;
    const bounds = drawingBounds(drawing, visible);
    setView((current) =>
      current.scale === 1 && current.ox === 0
        ? fitViewport(bounds, width, height)
        : { ...current, width, height },
    );
  }, [drawing, visible]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    drawDrawing(ctx, drawing, view, visible, fonts.family, (text) =>
      textMissing(text, fonts.family),
    );
  }, [drawing, view, visible, fonts]);

  function toggle(layer: string) {
    setVisible((current) => {
      const next = new Set(current);
      if (next.has(layer)) next.delete(layer);
      else next.add(layer);
      return next;
    });
  }

  return (
    <section className="flex h-full flex-col gap-2 bg-background text-foreground">
      {drawing.warnings.length ? (
        <p role="status" className="text-body-sm text-muted-foreground">
          部分图元可能缺失，请对照原图
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            setView(fitViewport(drawingBounds(drawing, visible), canvas.width, canvas.height));
          }}
        >
          适配视口
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            void encodePng(canvas, signal)
              .then((png) => emit(png))
              .catch((err: unknown) => setError(err instanceof Error ? err.message : "截图失败"));
          }}
        >
          截图
        </Button>
        <label className="text-body-sm text-muted-foreground">
          本会话字体
          <input
            className="ml-2"
            type="file"
            accept=".woff,.woff2,.ttf,.otf"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              void loadByof(file, fonts, signal)
                .then(() => {
                  if (signal.aborted) {
                    releaseFonts(fonts);
                    return;
                  }
                  facesRef.current = fonts.faces;
                  setFonts({ ...fonts });
                })
                .catch((err: unknown) =>
                  setError(err instanceof Error ? err.message : "字体无法加载"),
                );
            }}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-2 text-body-sm">
        {drawing.layers.map((layer) => (
          <label key={layer} className="inline-flex items-center gap-1">
            <input type="checkbox" checked={visible.has(layer)} onChange={() => toggle(layer)} />
            {layer}
          </label>
        ))}
      </div>
      <canvas
        ref={canvasRef}
        className="w-full flex-1 bg-muted"
        onWheel={(event) => {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          setView((current) =>
            zoomAt(
              current,
              event.clientX - rect.left,
              event.clientY - rect.top,
              event.deltaY < 0 ? 1.1 : 0.9,
            ),
          );
        }}
        onPointerDown={(event) => {
          drag.current = { x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          const dx = event.clientX - drag.current.x;
          const dy = event.clientY - drag.current.y;
          drag.current = { x: event.clientX, y: event.clientY };
          setView((current) => panBy(current, dx, dy));
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      />
      {fonts.missingAsset ? (
        <p className="text-caption text-muted-foreground">缺字将显示占位框。</p>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
