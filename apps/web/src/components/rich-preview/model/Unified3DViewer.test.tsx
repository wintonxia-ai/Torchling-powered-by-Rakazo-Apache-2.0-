// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fixture } from "../../../shell-v3/file-spaces/glb-fixture.test-support";
import { parseGlb } from "./gltf";
import { model } from "./index";
import { MAX_BYTES } from "./scene";

const { stop } = vi.hoisted(() => ({ stop: vi.fn() }));
vi.mock("./model.worker?worker&inline", () => ({
  default: class {
    onmessage?: (e: unknown) => void;
    terminate = stop;
    postMessage({ buffer }: { buffer: ArrayBuffer }) {
      this.onmessage?.({ data: { scene: parseGlb(buffer) } });
    }
  },
}));

const meta = {
  ext: ".glb",
  mime: "model/gltf-binary",
  size: fixture().encode().byteLength,
  label: "part.glb",
};
const host = document.createElement("div");
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(host);
});
afterEach(() => {
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("mounts a read-only model summary without WebGL2 and clears immediately on abort", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const source = { read: vi.fn(async () => fixture().encode()) };
  const controller = new AbortController(),
    emit = vi.fn();
  expect(model.id).toBe("model");
  let dispose: (() => void) | undefined;
  await act(async () => {
    dispose = await model.mount(host, meta, source, controller.signal, emit);
  });
  expect(stop).toHaveBeenCalledOnce();
  expect(source.read).toHaveBeenCalledExactlyOnceWith(0, meta.size, controller.signal);
  expect(host.querySelector("canvas")).toBeNull();
  expect(host.querySelector("button")).toBeNull();
  expect(host.textContent).toContain("WebGL2 不可用");
  expect(host.textContent).toContain("4 × 3 × 0 m");
  expect(emit).not.toHaveBeenCalled();
  await act(async () => controller.abort());
  expect(host.childNodes.length).toBe(0);
  dispose?.();
});
it("rejects an over-limit model before requesting bytes", async () => {
  const source = { read: vi.fn() };
  await expect(
    model.mount(
      host,
      { ...meta, size: MAX_BYTES + 1 },
      source,
      new AbortController().signal,
      vi.fn(),
    ),
  ).rejects.toThrow("32 MiB");
  expect(source.read).not.toHaveBeenCalled();
});
it("stops on short reads before mounting or starting a worker", async () => {
  const src = { read: vi.fn(async () => new ArrayBuffer(1)) };
  await expect(model.mount(host, meta, src, new AbortController().signal, vi.fn())).rejects.toThrow(
    "不完整",
  );
  expect(stop).not.toHaveBeenCalled();
  expect(host.childNodes).toHaveLength(0);
});
it("stops range assembly on revocation", async () => {
  const controller = new AbortController();
  const read = vi.fn(async (_offset: number, length: number) => {
    controller.abort();
    return new ArrayBuffer(length);
  });
  await expect(
    model.mount(host, { ...meta, size: MAX_BYTES }, { read }, controller.signal, vi.fn()),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(read).toHaveBeenCalledExactlyOnceWith(0, 1024 * 1024, controller.signal);
});
