export type VisualColorSlot = 1 | 2 | 3 | 4 | 5;

export const VISUAL_COLOR_SLOTS: readonly VisualColorSlot[] = [1, 2, 3, 4, 5];

export const VISUAL_START_MARKS = ["①", "②", "③", "④", "⑤"] as const;

const STROKE_VARS: Record<VisualColorSlot, string> = {
  1: "--primary",
  2: "--success",
  3: "--warning",
  4: "--destructive",
  5: "--link",
};

const CHIP_CLASS: Record<VisualColorSlot, string> = {
  1: "bg-primary",
  2: "bg-success",
  3: "bg-warning",
  4: "bg-destructive",
  5: "bg-link",
};

export type ResolvedVisualPalette = {
  strokes: Record<VisualColorSlot, string>;
  halo: string;
  markFill: string;
  markText: string;
};

function readCssVar(root: Element, name: string): string {
  const value = getComputedStyle(root).getPropertyValue(name).trim();
  if (value) return value;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function resolveVisualPalette(
  root: Element = document.documentElement,
): ResolvedVisualPalette {
  const strokes = {} as Record<VisualColorSlot, string>;
  for (const slot of VISUAL_COLOR_SLOTS) {
    strokes[slot] = readCssVar(root, STROKE_VARS[slot]);
  }
  return {
    strokes,
    halo: readCssVar(root, "--chat-user-foreground"),
    markFill: readCssVar(root, "--foreground"),
    markText: readCssVar(root, "--background"),
  };
}

export function chipToneClass(slot: VisualColorSlot): string {
  return CHIP_CLASS[slot];
}

export function startMark(index: number): string {
  return VISUAL_START_MARKS[index] ?? VISUAL_START_MARKS[0];
}

export type StrokePoint = { x: number; y: number };

export function drawSketchStroke(
  ctx: CanvasRenderingContext2D,
  points: readonly StrokePoint[],
  color: string,
  halo: string,
  width: number,
  height: number,
): void {
  if (points.length === 0) return;
  const map = (point: StrokePoint) => ({ x: point.x * width, y: point.y * height });
  const first = map(points[0]!);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < points.length; i += 1) {
    const next = map(points[i]!);
    ctx.lineTo(next.x, next.y);
  }
  ctx.strokeStyle = halo;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.stroke();
}

export function drawStartMark(
  ctx: CanvasRenderingContext2D,
  point: StrokePoint,
  index: number,
  palette: ResolvedVisualPalette,
  width: number,
  height: number,
): void {
  const x = point.x * width;
  const y = point.y * height;
  ctx.beginPath();
  ctx.arc(x, y, 11, 0, Math.PI * 2);
  ctx.fillStyle = palette.markFill;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = palette.halo;
  ctx.stroke();
  ctx.fillStyle = palette.markText;
  ctx.font = "12px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(startMark(index), x, y + 0.5);
}
