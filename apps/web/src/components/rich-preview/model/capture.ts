import { check } from "./scene";

export type Rect = { x: number; y: number; width: number; height: number };
export type Png = { kind: "png"; bytes: ArrayBuffer; width: number; height: number };
export const MAX_PIXELS = 1_000_000;

// Coordinates come only from the WebGL canvas, never the surrounding page.
export function region(w: number, h: number, crop?: Rect) {
  const { x = 0, y = 0, width = w, height = h } = crop ?? {};
  const left = Math.max(0, Math.floor(Math.min(x, x + width)));
  const top = Math.max(0, Math.floor(Math.min(y, y + height)));
  const sw = Math.min(w, Math.ceil(Math.max(x, x + width))) - left;
  const sh = Math.min(h, Math.ceil(Math.max(y, y + height))) - top;
  check(sw > 0 && sh > 0 && Number.isFinite(sw * sh), "请在模型内框选区域");
  const scale = Math.min(1, 1536 / Math.max(sw, sh), Math.sqrt(MAX_PIXELS / (sw * sh)));
  return {
    left,
    top,
    sw,
    sh,
    width: Math.max(1, Math.floor(sw * scale)),
    height: Math.max(1, Math.floor(sh * scale)),
  };
}

export async function capture(
  canvas: HTMLCanvasElement,
  redraw: () => void,
  signal: AbortSignal,
  crop?: Rect,
): Promise<Png> {
  signal.throwIfAborted();
  redraw();
  const { left, top, sw, sh, width, height } = region(canvas.width, canvas.height, crop);
  const target = canvas.ownerDocument.createElement("canvas");
  target.width = width;
  target.height = height;
  try {
    const ctx = target.getContext("2d");
    check(ctx, "无法生成截图");
    // Copy in the same frame. WebGL's default drawing buffer is transient.
    ctx.drawImage(canvas, left, top, sw, sh, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => target.toBlob(resolve, "image/png"));
    signal.throwIfAborted();
    check(blob && blob.type === "image/png" && blob.size <= 4 * 1024 * 1024);
    const bytes = await blob.arrayBuffer();
    signal.throwIfAborted();
    const data = new DataView(bytes);
    check(
      data.byteLength >= 33 &&
        data.getUint32(0) === 0x89504e47 &&
        data.getUint32(4) === 0x0d0a1a0a &&
        data.getUint32(12) === 0x49484452 &&
        data.getUint32(16) === width &&
        data.getUint32(20) === height,
    );
    return { kind: "png", bytes, width, height };
  } finally {
    target.width = target.height = 0;
  }
}
