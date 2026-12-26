import type { VisualRoundSummary } from "@rakazo/contracts/visual-studio";
import { Button } from "@rakazo/ui-web";
import { useEffect, useRef, useState } from "react";
import { useEventListener } from "../../lib/use-event-listener";
import type { VisualColorSlot } from "./palette";
import { drawSketchStroke, drawStartMark, resolveVisualPalette } from "./palette";
import { VisualPreview } from "./VisualPreview";
import type { DraftPoint, VisualDraftScope } from "./visual-draft-store";
import { useVisualDraft, visualDraftStore } from "./visual-draft-store";

export type VisualCanvasStageProps = {
  scope: VisualDraftScope;
  previewUrl?: string;
  versions: VisualRoundSummary[];
  currentRoundNo: number;
  canIterate: boolean;
  compact?: boolean;
  onContinueFromVersion?: (roundNo: number) => void;
  onApproveVersion?: (roundNo: number) => void;
};

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  if (target.getAttribute("contenteditable") === "true") return true;
  return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

function shouldIgnoreCanvasHotkey(event: KeyboardEvent): boolean {
  return (
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    isEditableTarget(event.target)
  );
}

export function VisualCanvasStage({
  scope,
  previewUrl,
  versions,
  currentRoundNo,
  canIterate,
  compact = false,
  onContinueFromVersion,
  onApproveVersion,
}: VisualCanvasStageProps) {
  const draft = useVisualDraft(scope);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<DraftPoint[] | null>(null);
  const panStart = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [holdingPrevious, setHoldingPrevious] = useState(false);
  const [canvasSize, setCanvasSize] = useState({ width: 640, height: 360 });
  const selected = draft.selectedRoundNo || currentRoundNo;
  const selectedVersion = versions.find((item) => item.roundNo === selected);
  const previousVersion = versions.find((item) => item.roundNo === selected - 1);
  const shownUrl =
    holdingPrevious && previousVersion
      ? previousVersion.previewUrl
      : (selectedVersion?.previewUrl ?? previewUrl);

  useEventListener(window, "keydown", (event) => {
    if (shouldIgnoreCanvasHotkey(event)) return;
    if (event.code === "Space") {
      event.preventDefault();
      setSpaceHeld(true);
    }
    if (!canIterate || compact) return;
    if (event.key >= "1" && event.key <= "5") {
      visualDraftStore.startGroup(scope, Number(event.key) as VisualColorSlot);
    }
    if (event.key === "n" || event.key === "N") {
      const next = ((draft.sketchGroups.length % 5) + 1) as VisualColorSlot;
      visualDraftStore.startGroup(scope, next);
    }
  });
  useEventListener(window, "keyup", (event) => {
    if (event.code === "Space") setSpaceHeld(false);
  });
  useEventListener(window, "blur", () => {
    setSpaceHeld(false);
  });
  useEventListener(window, "resize", () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setCanvasSize({
      width: canvas.clientWidth || 640,
      height: canvas.clientHeight || 360,
    });
  });

  const paintRef = useRef<() => void>(() => undefined);
  const paint = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const width = canvas.clientWidth || canvasSize.width;
    const height = canvas.clientHeight || canvasSize.height;
    canvas.width = width;
    canvas.height = height;
    ctx.clearRect(0, 0, width, height);
    const palette = resolveVisualPalette(canvas);
    draft.sketchGroups.forEach((group, index) => {
      const color = palette.strokes[group.colorSlot];
      const highlight = draft.hoverGroupId === group.id;
      for (const stroke of group.strokes) {
        drawSketchStroke(
          ctx,
          stroke,
          highlight ? palette.markFill : color,
          palette.halo,
          width,
          height,
        );
      }
      const start = group.strokes[0]?.[0];
      if (start) drawStartMark(ctx, start, index, palette, width, height);
    });
    const live = drawing.current;
    if (live && live.length > 0) {
      const active = draft.sketchGroups.find((group) => group.id === draft.activeGroupId);
      const slot = active?.colorSlot ?? 1;
      drawSketchStroke(ctx, live, palette.strokes[slot], palette.halo, width, height);
    }
  };
  paintRef.current = paint;

  useEffect(() => {
    paintRef.current();
  }, [
    draft.sketchGroups,
    draft.hoverGroupId,
    draft.activeGroupId,
    shownUrl,
    canvasSize,
    scale,
    pan,
  ]);

  const pointFromEvent = (event: React.PointerEvent<HTMLCanvasElement>): DraftPoint => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp01((event.clientX - rect.left) / Math.max(rect.width, 1)),
      y: clamp01((event.clientY - rect.top) / Math.max(rect.height, 1)),
    };
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2" data-testid="visual-canvas-stage">
      <div className="flex flex-wrap items-center gap-1">
        {versions.map((version) => (
          <Button
            key={version.roundNo}
            type="button"
            variant={version.roundNo === selected ? "secondary" : "ghost"}
            size="sm"
            data-testid={`visual-version-${version.roundNo}`}
            onClick={() => visualDraftStore.setSelectedRound(scope, version.roundNo)}
          >
            {`v${version.roundNo}`}
          </Button>
        ))}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setScale((value) => Math.max(0.5, value - 0.1))}
        >
          -
        </Button>
        <span className="px-1 text-label text-muted-foreground">{`${Math.round(scale * 100)}%`}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setScale((value) => Math.min(3, value + 0.1))}
        >
          +
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setScale(1);
            setPan({ x: 0, y: 0 });
          }}
        >
          适应窗口
        </Button>
        {previousVersion ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="visual-hold-previous"
            onPointerDown={() => setHoldingPrevious(true)}
            onPointerUp={() => setHoldingPrevious(false)}
            onPointerLeave={() => setHoldingPrevious(false)}
          >
            按住看上一版
          </Button>
        ) : null}
      </div>
      {!compact && canIterate ? (
        <div className="flex flex-wrap gap-1" data-testid="visual-freehand-toolbar">
          {([1, 2, 3, 4, 5] as const).map((slot) => (
            <Button
              key={slot}
              type="button"
              variant="outline"
              size="sm"
              data-testid={`visual-color-${slot}`}
              onClick={() => visualDraftStore.startGroup(scope, slot)}
            >
              {`画笔 ${slot}`}
            </Button>
          ))}
        </div>
      ) : (
        <p className="text-body-sm text-muted-foreground" data-testid="visual-mobile-brush-hint">
          精细圈改请在桌面端打开，手机端可直接挑元素并用语音或文字说修改
        </p>
      )}
      <div
        className="relative min-h-64 flex-1 overflow-hidden rounded-lg border border-border bg-muted"
        data-testid="visual-canvas-frame"
      >
        <div
          className="absolute inset-0 origin-center"
          data-testid="visual-canvas-transform"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})` }}
        >
          {shownUrl ? (
            <VisualPreview
              src={shownUrl}
              alt=""
              className="pointer-events-none absolute inset-0 h-full w-full object-contain"
            />
          ) : null}
          <canvas
            ref={canvasRef}
            data-testid="visual-canvas"
            className="absolute inset-0 z-10 h-full w-full touch-none"
            onPointerDown={(event) => {
              try {
                event.currentTarget.setPointerCapture(event.pointerId);
              } catch {
                /* jsdom may not implement pointer capture */
              }
              if (spaceHeld) {
                panStart.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
                return;
              }
              if (!canIterate || compact) return;
              drawing.current = [pointFromEvent(event)];
              paintRef.current();
            }}
            onPointerMove={(event) => {
              if (spaceHeld && panStart.current) {
                setPan({
                  x: panStart.current.panX + (event.clientX - panStart.current.x),
                  y: panStart.current.panY + (event.clientY - panStart.current.y),
                });
                return;
              }
              if (!drawing.current) return;
              drawing.current.push(pointFromEvent(event));
              paintRef.current();
            }}
            onPointerUp={() => {
              if (spaceHeld) {
                panStart.current = null;
                return;
              }
              if (drawing.current && drawing.current.length > 0) {
                visualDraftStore.addStroke(scope, drawing.current);
              }
              drawing.current = null;
              paintRef.current();
            }}
            onWheel={(event) => {
              event.preventDefault();
              setScale((value) =>
                Math.min(3, Math.max(0.5, value + (event.deltaY > 0 ? -0.1 : 0.1))),
              );
            }}
          />
        </div>
      </div>
      {selected > 0 && selected !== currentRoundNo ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onContinueFromVersion?.(selected)}
          >
            基于此版继续改
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="visual-approve-from-version"
            onClick={() => onApproveVersion?.(selected)}
          >
            以此版通过终版
          </Button>
        </div>
      ) : null}
    </section>
  );
}
