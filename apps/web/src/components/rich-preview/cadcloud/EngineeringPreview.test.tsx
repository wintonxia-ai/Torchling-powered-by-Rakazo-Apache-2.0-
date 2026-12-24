// @vitest-environment jsdom

import type { CadBom, SandboxTools } from "@rakazo/contracts/cad-preview";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BomPanel, parseBom } from "./BomPanel";
import { EngineeringPreview } from "./EngineeringPreview";
import { OrthographicViews } from "./OrthographicViews";

const mountModel = vi.hoisted(() => vi.fn());
vi.mock("../model", () => ({
  model: { mount: mountModel },
}));

const meta = { ext: "glb", mime: "model/gltf-binary", size: 64, label: "预览.glb" };
const src = { read: vi.fn() };
const bom: CadBom = {
  schemaVersion: 1,
  sourceRevisionId: "10000000-0000-4000-8000-000000000003",
  unit: "mm",
  rows: [
    {
      schemaVersion: 1,
      partId: "plate",
      parentId: null,
      instanceId: "p1",
      sourceId: null,
      name: null,
      category: null,
      quantity: null,
      material: null,
      basis: "geometry",
      warnings: ["geometry_only"],
    },
  ],
};

const host = document.createElement("div");
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(host);
});
afterEach(() => {
  host.remove();
  vi.unstubAllGlobals();
});

it("shows unlabeled BOM cells and emits only after an explicit click", () => {
  const emit = vi.fn();
  const root = createRoot(host);
  act(() => {
    root.render(<BomPanel bom={parseBom(bom)} emit={emit} />);
  });
  expect(host.textContent).toContain("未标注");
  expect(emit).not.toHaveBeenCalled();
  const box = host.querySelector("input[type=checkbox]") as HTMLInputElement;
  act(() => box.click());
  const button = [...host.querySelectorAll("button")].find((el) =>
    el.textContent?.includes("草稿"),
  );
  act(() => button?.click());
  expect(emit).toHaveBeenCalledTimes(1);
  expect(emit.mock.calls[0]?.[0]).toMatchObject({ kind: "text" });
  act(() => root.unmount());
});

it("keeps six-view mode free of WebGL and shows the diagnostic banner", () => {
  const tools: SandboxTools = {
    summary: {
      route: "cloud",
      warnings: ["tianzheng"],
      parts: [
        { kind: "glb", mime: "model/gltf-binary", size: 512 },
        { kind: "bom", mime: "application/json", size: 32 },
        { kind: "front", mime: "image/png", size: 16 },
        { kind: "back", mime: "image/png", size: 16 },
        { kind: "left", mime: "image/png", size: 16 },
        { kind: "right", mime: "image/png", size: 16 },
        { kind: "top", mime: "image/png", size: 16 },
        { kind: "bottom", mime: "image/png", size: 16 },
      ],
    },
    asset: vi.fn(),
    part: vi.fn(),
  };
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
  const root = createRoot(host);
  act(() => {
    root.render(
      <EngineeringPreview
        meta={meta}
        src={src}
        tools={tools}
        summary={tools.summary}
        signal={new AbortController().signal}
        emit={vi.fn()}
      />,
    );
  });
  expect(host.textContent).toContain("部分图元可能缺失，请对照原图");
  expect(getContext).not.toHaveBeenCalled();
  expect(tools.part).not.toHaveBeenCalled();
  act(() => root.unmount());
});

function glbTools(part: { mime: "model/gltf-binary" | "image/png"; size: number }): SandboxTools {
  return {
    summary: {
      route: "cloud",
      warnings: [],
      parts: [{ kind: "glb", mime: "model/gltf-binary", size: part.size }],
    },
    asset: vi.fn(),
    part: vi.fn(async () => ({
      mime: part.mime,
      size: part.size,
      source: { read: async () => new ArrayBuffer(part.size) },
    })),
  };
}

it("mounts the GLB once, skips remount on rerender, and disposes on leave", async () => {
  const dispose = vi.fn();
  mountModel.mockReset();
  mountModel.mockResolvedValue(dispose);
  const tools = glbTools({ mime: "model/gltf-binary", size: 64 });
  const signal = new AbortController().signal;
  const emit = vi.fn();
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <EngineeringPreview
        meta={meta}
        src={src}
        tools={tools}
        summary={tools.summary}
        signal={signal}
        emit={emit}
      />,
    );
  });
  const open = [...host.querySelectorAll("button")].find((el) => el.textContent === "三维模型");
  await act(async () => open?.click());
  await vi.waitFor(() => expect(mountModel).toHaveBeenCalledTimes(1));
  expect(mountModel.mock.calls[0]?.[1]).toBe(meta);
  expect(mountModel.mock.calls[0]?.[2]).toBe(src);
  expect(tools.part).not.toHaveBeenCalled();
  await act(async () => {
    root.render(
      <EngineeringPreview
        meta={meta}
        src={src}
        tools={tools}
        summary={tools.summary}
        signal={signal}
        emit={emit}
      />,
    );
  });
  expect(mountModel).toHaveBeenCalledTimes(1);
  const views = [...host.querySelectorAll("button")].find((el) => el.textContent === "六视图");
  await act(async () => views?.click());
  expect(dispose).toHaveBeenCalled();
  act(() => root.unmount());
});

it("disposes WebGL on unmount and rejects non-GLB parts before mount", async () => {
  const dispose = vi.fn();
  mountModel.mockReset();
  mountModel.mockResolvedValue(dispose);
  const tools = glbTools({ mime: "model/gltf-binary", size: 64 });
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <EngineeringPreview
        meta={meta}
        src={src}
        tools={tools}
        summary={tools.summary}
        signal={new AbortController().signal}
        emit={vi.fn()}
      />,
    );
  });
  await act(async () => {
    [...host.querySelectorAll("button")].find((el) => el.textContent === "三维模型")?.click();
  });
  await vi.waitFor(() => expect(mountModel).toHaveBeenCalledTimes(1));
  act(() => root.unmount());
  expect(dispose).toHaveBeenCalled();

  mountModel.mockReset();
  const bad = glbTools({ mime: "image/png", size: 64 });
  const badRoot = createRoot(host);
  await act(async () => {
    badRoot.render(
      <EngineeringPreview
        meta={{ ...meta, mime: "image/png" }}
        src={src}
        tools={bad}
        summary={bad.summary}
        signal={new AbortController().signal}
        emit={vi.fn()}
      />,
    );
  });
  await act(async () => {
    [...host.querySelectorAll("button")].find((el) => el.textContent === "三维模型")?.click();
  });
  await vi.waitFor(() => expect(host.textContent).toMatch(/三维模型无效/));
  expect(mountModel).not.toHaveBeenCalled();
  act(() => badRoot.unmount());
});

it("keeps earlier orthographic blob URLs until the views unmount", async () => {
  const created: string[] = [];
  const revoked: string[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    const url = `blob:view-${created.length}`;
    created.push(url);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
    revoked.push(String(url));
  });
  const png = new Uint8Array(16);
  const tools: SandboxTools = {
    summary: {
      route: "cloud",
      warnings: [],
      parts: [
        { kind: "front", mime: "image/png", size: png.length },
        { kind: "back", mime: "image/png", size: png.length },
      ],
    },
    asset: vi.fn(),
    part: vi.fn(async () => ({
      mime: "image/png" as const,
      size: png.length,
      source: { read: async () => png.buffer.slice(0) },
    })),
  };
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <OrthographicViews tools={tools} signal={new AbortController().signal} emit={vi.fn()} />,
    );
  });
  await act(async () => {
    [...host.querySelectorAll("button")].find((el) => el.textContent?.includes("前视"))?.click();
  });
  await vi.waitFor(() => expect(created).toHaveLength(1));
  await act(async () => {
    [...host.querySelectorAll("button")].find((el) => el.textContent?.includes("后视"))?.click();
  });
  await vi.waitFor(() => expect(created).toHaveLength(2));
  expect(revoked).not.toContain(created[0]);
  act(() => root.unmount());
  expect(revoked).toEqual(expect.arrayContaining(created));
});
