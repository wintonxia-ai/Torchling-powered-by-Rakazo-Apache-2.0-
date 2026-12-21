import { expect, it, vi } from "vitest";
import type { Space } from "./client";
import { ancestors, client, failure, spaceLink } from "./client";

vi.mock("../../lib/query/rpc", () => ({ withSpaceHeaders: () => new Headers() }));
it("explains catalog revocation without displaying an internal code", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ error: "DOC_ACCESS_REVOKED" }, { status: 403 }),
  );
  try {
    const request = client(new AbortController().signal);
    expect(await request("catalog").catch(failure)).toBe("访问权限已失效，请重新加载。");
  } finally {
    vi.unstubAllGlobals();
  }
});
it("keeps actionable messages and hides unknown server diagnostics", () => {
  expect(failure(Error("SOURCE_FENCE_STALE"))).toContain("权限");
  expect(failure(Error("DOC_ENGINE_UNAVAILABLE"))).toContain("文件服务");
  expect(failure(Error("读取失败 DOC_UNKNOWN_CODE"))).toBe("操作失败，请重试。");
  expect(failure(Error("Internal Server Error"))).toBe("操作失败，请重试。");
  expect(failure(Error("请输入文件名"))).toBe("请输入文件名");
  expect(failure(TypeError("Failed to fetch"))).toContain("网络连接异常");
});
it("expands a deep link in root order without recursion and terminates on invalid input", () => {
  const rows = Array.from({ length: 1200 }, (_, i) => ({
    id: String(i),
    parent: i ? String(i - 1) : null,
    name: String(i),
    folder: true,
  }));
  expect(ancestors(rows, "1199")).toEqual(rows);
  rows[0]!.parent = "1199";
  expect(ancestors(rows, "1199")).toHaveLength(1200);
  expect(ancestors(rows, "unknown")).toEqual([]);
});
it("retains the correct binding for a nested cloud recycle bin", () => {
  const drive: Space = {
    id: "rev",
    kind: "drive",
    name: "Drive",
    permission: "manage",
    native: null,
    authority: false,
    owner_access: false,
    used: 0,
    quota: 0,
  };
  expect(spaceLink(drive, "folder", "trash")).toBe("/w/space/trash?disk=rev&folder=folder");
  expect(spaceLink({ ...drive, kind: "company" }, "d", undefined, "A & B")).toBe(
    "/w/space/company?disk=rev&folder=d&q=A+%26+B",
  );
});
