// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { EnterpriseProfile } from "./enterprise-profile";

vi.mock("../../shell-v3/workspace-context", () => ({
  useWorkspace: () => ({
    data: {
      uid: "admin",
      admin: true,
      publicBots: [{ id: "helper", name: "公共助手" }],
      spaces: [{ id: "catalog", kind: "shared", manager: true }],
    },
    refreshDirectory: vi.fn(),
  }),
}));

let root: ReturnType<typeof createQueryRoot>, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function failRead(status: number) {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ error: "读取失败" }, { status }));
  vi.stubGlobal("fetch", request);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <EnterpriseProfile botId="helper" />
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.querySelector('[role="alert"]')).toBeTruthy();
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(host.querySelector("nav")).toBeNull();
  return request;
}

it("allows a manual retry of a conflicting read on the same Bot without replaying writes", async () => {
  const request = await failRead(409);
  expect(host.textContent).toContain("并发冲突");
  expect(host.textContent).not.toContain("权限");
  request.mockResolvedValueOnce(
    Response.json({
      name: "公共助手",
      description: "服务咨询",
      baseline: "fresh",
      instructions: "",
      history: [],
    }),
  );
  const retry = host.querySelector("button");
  expect(retry?.textContent).toBe("重新读取");
  await act(async () => retry?.click());
  await vi.waitFor(async () => {
    await act(flush);
    expect(
      host.querySelectorAll('nav[aria-label="岗位工作台导航"] button'),
      host.textContent ?? "",
    ).toHaveLength(8);
  });
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
  for (const [url, options] of request.mock.calls) {
    expect(url).toBe("/api/v1/torchling/positions/enterprise?bot=helper");
    expect(options.method).toBe("GET");
  }
});

it("denies a forbidden read without offering a retry or editor", async () => {
  await failRead(403);
  expect(host.textContent).toContain("当前账号无权管理");
  expect(host.querySelector("button")).toBeNull();
});

it("does not present a server failure as a permission denial or conflict", async () => {
  await failRead(500);
  expect(host.textContent).toContain("企业档案读取失败");
  expect(host.querySelector("button")?.textContent).toBe("重新读取");
});
