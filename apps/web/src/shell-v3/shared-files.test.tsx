// @vitest-environment jsdom

import { deferred, flush } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../lib/query/space-rpc";
import { BotSharedFiles } from "../pages/shell/chat/BotSharedFiles";

const api = "/api/v1/torchling/company-bots/all/private-chat/files";
const request = vi.fn();
let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;
const recheck = vi.fn();

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  request.mockReset();
  recheck.mockReset();
  request.mockResolvedValueOnce(
    Response.json({
      files: [{ id: "f/a", name: "目录.pdf", bytes: 123, createdAt: "2026-01-01" }],
    }),
  );
  vi.stubGlobal("fetch", request);
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <SpaceRpcProvider spaceId="home">
          <BotSharedFiles url={api} canEdit={false} onDenied={recheck} />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain("目录.pdf");
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  root.queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps publish permission separate from listing permission", async () => {
  request.mockResolvedValueOnce(
    new Response(null, { status: 403, headers: { "X-Torchling-Can-Publish": "1" } }),
  );
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <SpaceRpcProvider spaceId="home">
          <BotSharedFiles url={api} canEdit sharedSpace />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain("暂无该岗位共享文件查看权限");
  });
  expect(host.textContent).not.toMatch(/暂无共享文件|重试|目录\.pdf/);
  expect(
    [...host.querySelectorAll("button")].find((b) => b.textContent === "发布文件")?.disabled,
  ).toBe(false);
});

it.each([
  ["focus", 401],
  ["download", 401],
  ["focus", 403],
  ["download", 403],
  ["focus", 404],
  ["download", 404],
] as const)(
  "drops the file list on %s refusal %i without conflating access",
  async (action, status) => {
    request.mockResolvedValueOnce(new Response(null, { status }));
    const open = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    expect(host.textContent).not.toContain("发布文件");
    expect(host.textContent).not.toContain("撤下");
    await act(async () => {
      if (action === "focus") window.dispatchEvent(new Event("focus"));
      else host.querySelector<HTMLButtonElement>('button[aria-label="下载 目录.pdf"]')?.click();
      await flush();
    });
    await vi.waitFor(async () => {
      await act(flush);
      const cached = root.queryClient
        .getQueryCache()
        .findAll({ queryKey: ["torchling", "bot-files"] });
      expect(recheck).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
      expect(host.textContent).toContain(
        status === 403
          ? "暂无该岗位共享文件查看权限"
          : status === 401
            ? "登录状态已失效"
            : "该共享文件或岗位已不可用",
      );
      expect(host.textContent).not.toContain("重试");
      expect(host.textContent).not.toContain("目录.pdf");
      expect(host.querySelector('[aria-label="下载 目录.pdf"]')).toBeNull();
      expect(cached).toHaveLength(1);
      expect(cached[0]?.state.data).toBeNull();
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]?.[0]).toBe(action === "focus" ? api : api + "/f%2Fa");
    expect(open).not.toHaveBeenCalled();
    await act(async () => root.render(null));
    await vi.waitFor(() => {
      expect(
        root.queryClient.getQueryCache().findAll({ queryKey: ["torchling", "bot-files"] }),
      ).toHaveLength(0);
    });
  },
);

it("lists a permitted file with its download action and no publisher actions for a reader", () => {
  const table = host.querySelector('table[aria-label="岗位共享文件"]');
  expect(table?.querySelector("tbody td")?.textContent).toContain("目录.pdf");
  expect(table?.querySelector("tbody tr")?.textContent).toContain("123 B");
  expect(table?.querySelector('[aria-label="下载 目录.pdf"]')).toBeTruthy();
  expect(host.textContent).not.toContain("发布文件");
  expect(host.textContent).not.toContain("撤下");
});

it("uses the shared view only for listing and disables publishing on file refusal", async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <SpaceRpcProvider spaceId="home">
          <BotSharedFiles url={api} canEdit sharedSpace />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain("暂无该岗位共享文件查看权限");
  });
  expect(request.mock.calls.at(-1)?.[0]).toBe(api + "?view=shared");
  expect(host.querySelector("tbody")).toBeNull();
  expect(
    [...host.querySelectorAll("button")].find((b) => b.textContent === "发布文件")?.disabled,
  ).toBe(true);
});

it("revokes the per-download object URL immediately after the authorized click", async () => {
  request.mockResolvedValueOnce(new Response("document"));
  const open = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = () => "blob:one-use";
      static override revokeObjectURL = revokeObjectURL;
    },
  );
  await act(async () => {
    host.querySelector<HTMLButtonElement>('button[aria-label="下载 目录.pdf"]')?.click();
    await flush();
  });
  expect(open).toHaveBeenCalledTimes(1);
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:one-use");
});

it("cancels an older download when a focus check revokes access", async () => {
  const pending = deferred<Response>();
  request
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const open = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await act(async () => {
    host.querySelector<HTMLButtonElement>('button[aria-label="下载 目录.pdf"]')?.click();
    await flush();
  });
  const signal = request.mock.calls[1]?.[1]?.signal;
  expect(signal.aborted).toBe(false);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain("暂无该岗位共享文件查看权限");
  });
  expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve(new Response("stale")));
  expect(open).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("目录.pdf");
});

it("keeps shared private disk links on the private file space UUID", async () => {
  const { orgModuleLink, sharedPrivateOrgFilesLink } = await import("./file-spaces/client");
  const files = sharedPrivateOrgFilesLink("priv-disk", "org-space");
  expect(files).toBe("/w/space/private?disk=priv-disk&orgSpaceId=org-space");
  expect(orgModuleLink("board", "org-space")).toBe("/w/space/board?spaceId=org-space");
  expect(orgModuleLink("knowledge", "org-space")).toContain("spaceId=org-space");
  expect(orgModuleLink("usage", "org-space")).not.toContain("priv-disk");
  expect(files).not.toContain("spaceId=org-space");
});

it("detects leftover org disk files from flags or entries rather than used bytes", async () => {
  const { catalogHasLegacyFiles, pageHasEntries } = await import("./file-spaces/client");
  const space = {
    id: "legacy-disk",
    name: "旧组织盘",
    kind: "ai-org",
    permission: "manage" as const,
    authority: true,
    owner_access: true,
    native: "org-space",
    used: 4096,
    quota: 8192,
  };
  expect(catalogHasLegacyFiles(space)).toBe(false);
  expect(catalogHasLegacyFiles({ ...space, hasFiles: true })).toBe(true);
  expect(catalogHasLegacyFiles({ ...space, entryCount: 2 })).toBe(true);
  expect(pageHasEntries({ rows: [], folders: [] })).toBe(false);
  expect(
    pageHasEntries({
      rows: [
        {
          id: "old",
          name: "历史.txt",
          parent: null,
          folder: false,
          size: 1,
          media: "text/plain",
          modified: "",
        },
      ],
      folders: [],
    }),
  ).toBe(true);
});
