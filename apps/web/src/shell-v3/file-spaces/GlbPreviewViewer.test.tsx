// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Space } from "./client";
import GlbPreviewViewer from "./GlbPreviewViewer";
import { fixture } from "./glb-fixture.test-support";
import { MAX_GLB_BYTES } from "./glb-parser";

const { read, save } = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn() }));
vi.mock("../../components/doc-host/api", () => ({ downloadBlob: save }));
vi.mock("../../components/TorchlingModal", () => ({
  TorchlingModal: ({ actions, children }: { actions: ReactNode; children: ReactNode }) => (
    <div>
      {actions}
      {children}
    </div>
  ),
}));
vi.mock("./client", () => ({
  client: () => read,
  fileParams: (space: Space) => ({ space: space.id }),
  failure: (e: Error) => e.message,
}));
const space: Space = {
  id: "sample",
  name: "工作空间",
  kind: "project",
  permission: "access",
  authority: false,
  owner_access: false,
  native: null,
  used: 0,
  quota: 0,
};
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
async function render(size = 100) {
  const download = vi.fn();
  await act(async () =>
    root.render(
      <GlbPreviewViewer
        id="asset"
        name="part.glb"
        space={space}
        size={size}
        close={vi.fn()}
        download={download}
      />,
    ),
  );
  return download;
}
it("keeps dimensions, metadata and original download without a WebGL2 context", async () => {
  const blob = { size: 100, arrayBuffer: async () => fixture().encode() };
  read.mockResolvedValue(blob);
  await render();
  expect(read).toHaveBeenCalledWith("read", { space: "sample", id: "asset" }, false);
  expect(host.querySelector("canvas")).toBeNull();
  for (const token of ["3D 模型体检", "节点2", "三角面1", "材质1", "4 × 0 × 3 m", "下载原件"])
    expect(host.textContent).toContain(token);
  host.querySelector("button")?.click();
  expect(save).toHaveBeenCalledWith(blob, "part.glb");
});
it("skips oversized requests before fetching and preserves manual download", async () => {
  const download = await render(MAX_GLB_BYTES + 1);
  expect(read).not.toHaveBeenCalled();
  expect(host.textContent).toContain("32 MiB");
  host.querySelector("button")?.click();
  expect(download).toHaveBeenCalledOnce();
});
it("checks the actual blob size before allocating an ArrayBuffer", async () => {
  const arrayBuffer = vi.fn();
  read.mockResolvedValue({ size: MAX_GLB_BYTES + 1, arrayBuffer });
  await render();
  expect(arrayBuffer).not.toHaveBeenCalled();
  expect(host.textContent).toContain("32 MiB");
});
it("reports corrupt data without starting the renderer", async () => {
  read.mockResolvedValue({ size: 10, arrayBuffer: async () => new ArrayBuffer(10) });
  await render();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("GLB 2.0");
  expect(HTMLCanvasElement.prototype.getContext).not.toHaveBeenCalled();
});
it("reports a rejected read", async () => {
  read.mockRejectedValue(Error("访问权限已失效"));
  await render();
  expect(host.textContent).toContain("访问权限已失效");
});
