// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import { afterEach, expect, it, vi } from "vitest";
import { cad3d } from "./index";
import { parseStepJob } from "./step.worker";

const bytes = (s: string) => new TextEncoder().encode(s).buffer;
const file = bytes(
  "ISO-10303-21;HEADER;FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));ENDSEC;DATA;ENDSEC;END-ISO-10303-21;",
);
const wasm = new ArrayBuffer(8);

afterEach(() => {
  vi.unstubAllGlobals();
});

it("starts one classic worker with the verified OCCT prefix, transferring only STEP and WASM", async () => {
  const createObjectURL = vi.fn((_blob: NodeBlob) => "blob:step");
  const revokeObjectURL = vi.fn(),
    started = vi.fn(),
    terminated = vi.fn(),
    posted = vi.fn();
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal(
    "Worker",
    class {
      constructor(...args: unknown[]) {
        started(...args);
      }
      onmessage?: (event: unknown) => void;
      terminate = terminated;
      postMessage(job: unknown, transfer: unknown[]) {
        posted(job, transfer);
        this.onmessage?.({ data: { degrade: true, reason: "fixture" } });
      }
    },
  );
  const root = document.createElement("div");
  const controller = new AbortController();
  const dispose = await cad3d.mount(
    root,
    { label: "x.step", ext: "step", mime: "application/step", size: file.byteLength },
    { read: async () => file },
    controller.signal,
    vi.fn(),
    {
      summary: { route: "local", parts: [], warnings: [] },
      part: vi.fn(),
      asset: async (key) => (key === "occt-wasm" ? wasm : bytes(key)),
    },
  );
  expect(createObjectURL).toHaveBeenCalledOnce();
  expect(await createObjectURL.mock.calls[0]?.[0].text()).toBe("occt-js\n;step-worker");
  expect(started).toHaveBeenCalledWith("blob:step");
  expect(posted).toHaveBeenCalledWith({ kind: "step", file, occtWasm: wasm }, [file, wasm]);
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:step");
  controller.abort();
  expect(terminated).toHaveBeenCalledOnce();
  dispose();
});

it("uses only a preloaded factory and supplies wasmBinary without a loader URL", async () => {
  const job = { kind: "step" as const, file, occtWasm: wasm };
  expect(await parseStepJob(job)).toMatchObject({ degrade: true });
  const factory = vi.fn(async () => ({
    ReadStepFile: () => ({
      success: true,
      meshes: [
        {
          attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } },
          index: { array: [0, 1, 2] },
        },
      ],
    }),
  }));
  vi.stubGlobal("occtimportjs", factory);
  expect(await parseStepJob(job)).toMatchObject({ scene: { triangles: 1 } });
  expect(factory).toHaveBeenCalledWith({ wasmBinary: wasm });
});
