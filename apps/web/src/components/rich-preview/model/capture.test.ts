// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { capture, MAX_PIXELS, region } from "./capture";

afterEach(() => vi.restoreAllMocks());
it("clips reversed crops and downsamples oversized viewports before allocation", () => {
  expect(region(500, 300, { x: 400, y: 320, width: -500, height: -280 })).toMatchObject({
    left: 0,
    top: 40,
    width: 400,
    height: 260,
  });
  const { width, height } = region(3072, 2400);
  expect(width * height).toBeLessThanOrEqual(MAX_PIXELS);
  expect(width / height).toBeCloseTo(3072 / 2400, 2);
  expect(() => region(640, 480, { x: 700, y: 0, width: 20, height: 20 })).toThrow();
});
const tiny = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  ),
  (c) => c.charCodeAt(0),
);
function encoder(callback: () => void) {
  const canvas = document.createElement("canvas");
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb, type) => {
    expect(type).toBe("image/png");
    callback();
    cb({ size: tiny.length, type, arrayBuffer: async () => tiny.buffer } as Blob);
  });
  return { canvas, drawImage };
}
it("redraws and copies only the selected WebGL pixels into a PNG result", async () => {
  const { canvas, drawImage } = encoder(() => {});
  const redraw = vi.fn();
  const png = await capture(canvas, redraw, new AbortController().signal, {
    x: 20,
    y: 11,
    width: 1,
    height: 1,
  });
  expect(redraw).toHaveBeenCalledBefore(drawImage);
  expect(drawImage).toHaveBeenCalledWith(canvas, 20, 11, 1, 1, 0, 0, 1, 1);
  expect(png).toEqual({ kind: "png", width: 1, height: 1, bytes: tiny.buffer });
});
it("drops a pending result if the host revokes while encoding", async () => {
  const controller = new AbortController();
  const { canvas } = encoder(() => controller.abort());
  await expect(capture(canvas, vi.fn(), controller.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
});
it("refuses incorrectly dimensioned PNG output", async () => {
  const { canvas } = encoder(() => {});
  await expect(capture(canvas, vi.fn(), new AbortController().signal)).rejects.toThrow();
});
