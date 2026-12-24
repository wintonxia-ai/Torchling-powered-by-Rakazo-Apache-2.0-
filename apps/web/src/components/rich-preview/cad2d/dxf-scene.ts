import type { DxfDrawing, DxfPoint, DxfShape } from "./dxf.worker";

export type Viewport = {
  scale: number;
  ox: number;
  oy: number;
  width: number;
  height: number;
};

export type SceneBounds = { minX: number; minY: number; maxX: number; maxY: number };

function visit(shape: DxfShape, fn: (p: DxfPoint) => void) {
  if (shape.kind === "line") {
    fn(shape.a);
    fn(shape.b);
  } else if (shape.kind === "poly") for (const p of shape.points) fn(p);
  else if (shape.kind === "circle" || shape.kind === "arc") {
    fn({ x: shape.c.x - shape.r, y: shape.c.y - shape.r });
    fn({ x: shape.c.x + shape.r, y: shape.c.y + shape.r });
  } else fn(shape.p);
}

export function drawingBounds(drawing: DxfDrawing, visible?: Set<string>): SceneBounds {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const shape of drawing.shapes) {
    if (visible && !visible.has(shape.layer)) continue;
    visit(shape, (p) => {
      box.minX = Math.min(box.minX, p.x);
      box.minY = Math.min(box.minY, p.y);
      box.maxX = Math.max(box.maxX, p.x);
      box.maxY = Math.max(box.maxY, p.y);
    });
  }
  if (!Number.isFinite(box.minX)) return { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  if (box.maxX - box.minX < 1e-9) {
    box.minX -= 1;
    box.maxX += 1;
  }
  if (box.maxY - box.minY < 1e-9) {
    box.minY -= 1;
    box.maxY += 1;
  }
  return box;
}

export function fitViewport(
  bounds: SceneBounds,
  width: number,
  height: number,
  pad = 24,
): Viewport {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const sx = (w - pad * 2) / (bounds.maxX - bounds.minX);
  const sy = (h - pad * 2) / (bounds.maxY - bounds.minY);
  const scale = Math.max(1e-9, Math.min(sx, sy));
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  return { scale, ox: w / 2 - cx * scale, oy: h / 2 + cy * scale, width: w, height: h };
}

export function worldToScreen(view: Viewport, p: DxfPoint): DxfPoint {
  return { x: view.ox + p.x * view.scale, y: view.oy - p.y * view.scale };
}

export function drawDrawing(
  ctx: CanvasRenderingContext2D,
  drawing: DxfDrawing,
  view: Viewport,
  visible: Set<string>,
  fontFamily: string,
  missing: (text: string) => boolean,
) {
  ctx.save();
  ctx.clearRect(0, 0, view.width, view.height);
  ctx.lineWidth = 1;
  ctx.lineJoin = "round";
  ctx.strokeStyle = "CanvasText";
  ctx.fillStyle = "CanvasText";
  for (const shape of drawing.shapes) {
    if (!visible.has(shape.layer)) continue;
    if (shape.kind === "line") {
      const a = worldToScreen(view, shape.a);
      const b = worldToScreen(view, shape.b);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    } else if (shape.kind === "poly") {
      if (!shape.points.length) continue;
      ctx.beginPath();
      const first = worldToScreen(view, shape.points[0]!);
      ctx.moveTo(first.x, first.y);
      for (const p of shape.points.slice(1)) {
        const s = worldToScreen(view, p);
        ctx.lineTo(s.x, s.y);
      }
      if (shape.closed) ctx.closePath();
      ctx.stroke();
    } else if (shape.kind === "circle") {
      const c = worldToScreen(view, shape.c);
      ctx.beginPath();
      ctx.arc(c.x, c.y, Math.max(0.5, shape.r * view.scale), 0, Math.PI * 2);
      ctx.stroke();
    } else if (shape.kind === "arc") {
      const c = worldToScreen(view, shape.c);
      ctx.beginPath();
      ctx.arc(c.x, c.y, Math.max(0.5, shape.r * view.scale), -shape.end, -shape.start);
      ctx.stroke();
    } else {
      const p = worldToScreen(view, shape.p);
      const size = Math.max(8, shape.height * view.scale);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(-shape.rotation);
      ctx.font = `${size}px ${fontFamily}`;
      if (missing(shape.text)) {
        ctx.strokeRect(0, -size, Math.max(size, shape.text.length * size * 0.6), size);
        ctx.fillText("□", 0, 0);
      } else ctx.fillText(shape.text, 0, 0);
      ctx.restore();
    }
  }
  ctx.restore();
}

export function zoomAt(view: Viewport, x: number, y: number, factor: number): Viewport {
  const next = Math.min(1e6, Math.max(1e-6, view.scale * factor));
  const wx = (x - view.ox) / view.scale;
  const wy = (view.oy - y) / view.scale;
  return { ...view, scale: next, ox: x - wx * next, oy: y + wy * next };
}

export function panBy(view: Viewport, dx: number, dy: number): Viewport {
  return { ...view, ox: view.ox + dx, oy: view.oy + dy };
}
