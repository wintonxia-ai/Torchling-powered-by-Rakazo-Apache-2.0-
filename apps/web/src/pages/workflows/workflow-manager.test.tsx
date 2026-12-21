// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { act } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { readConfirmation, WorkflowConfirmation } from "./workflow-confirmation";
import { WorkflowManager } from "./workflow-manager";

const list = vi.hoisted(() => vi.fn());
vi.mock("../../lib/query/follow-stream", () => ({ followStream: () => () => {} }));
vi.mock("../../lib/query/rpc", async (original) => ({
  ...(await original<typeof import("../../lib/query/rpc")>()),
  rpcForSpace: () => ({ spaces: { list } }),
}));
const id = "40000000-0000-4000-8000-000000000001";
const nonce = "40000000-0000-4000-8000-000000000002";
const definition = { schemaVersion: 1, name: "周会", category: "", nodes: [], edges: [] };
const version = { id, name: "周会", revision: 4 };
const dashboard = {
  runs: [],
  routines: [],
  triggers: [],
  businessTasks: [],
  coordinator: true,
  revision: 2,
};
const pending = (action: "发布" | "启动") => ({
  leader: "组长",
  summary: `${action}「周会」修订 4`,
  command: `确认${action}工作流 ${nonce}`,
});
const post = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
let host: HTMLDivElement,
  root: ReturnType<typeof createQueryRoot>,
  router: ReturnType<typeof createMemoryRouter>;
let authorized: boolean;
let reads: string[];
const button = (text: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === text);
const ready = async (text: string) =>
  vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain(text);
  });
const click = async (text: string) => {
  await ready(text);
  expect(button(text)?.disabled).toBe(false);
  await act(async () => button(text)!.click());
  if (text === "发布此版本" || text === "启动") {
    const action = document.querySelector<HTMLButtonElement>(
      '[data-torchling-modal="sm"] footer button:last-child',
    );
    expect(action?.textContent).toBe("确认");
    await act(async () => action?.click());
  }
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );

  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
  authorized = true;
  reads = [];
  list.mockReset();
  post.mockReset();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") return post(url, init);
    reads.push(url);
    if (url.endsWith("?published=1")) return Response.json({ versions: [version] });
    if (url.endsWith("/workflow-runs"))
      return Response.json({ ...dashboard, coordinator: authorized });
    if (url.includes("/workflow-runs?id="))
      return Response.json({ state: "running", definition, nodes: [], deliveries: [] });
    if (url.endsWith("?id=" + id)) return Response.json({ revision: 4, definition });
    if (url.endsWith("/workflow-drafts")) return Response.json({ items: [] });
    throw Error("unexpected read");
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  host.remove();
  root.queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function render(draftId?: string) {
  router = createMemoryRouter([
    { path: "/", element: <WorkflowManager surface="embedded" draftId={draftId} bots={[]} /> },
    { path: "/app/:bot", element: <p>会话</p> },
  ]);
  await act(async () =>
    root.render(
      <QueryUserProvider value="employee">
        <SpaceRpcProvider spaceId="team">
          <RouterProvider router={router} />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
  await ready(draftId ? "发布此版本" : "还没有草稿");
}
it("publishes only a saved head, pins the space and rejects edits during submission", async () => {
  const wait = deferred<Response>();
  post.mockReturnValue(wait.promise);
  await render(id);
  await click("发布此版本");
  expect(button("发布此版本")!.disabled).toBe(true);
  expect(post).toHaveBeenCalledTimes(1);
  const [url, init] = post.mock.calls[0]!;
  expect(url).toBe("/api/v1/torchling/workflow-drafts?publish=1");
  expect(new Headers(init.headers).get("x-rakazo-space-id")).toBe("team");
  expect(JSON.parse(String(init.body))).toEqual({ id, revision: 4, definition });
  await act(async () => wait.resolve(Response.json({ published: true, revision: 4 })));
  await ready("已发布，修订 4");
});
it("hides an unconfirmed publication when the draft changes", async () => {
  post.mockResolvedValue(Response.json({ confirmation: pending("发布") }, { status: 409 }));
  await render(id);
  await click("发布此版本");
  await ready(pending("发布").command);
  expect(host.textContent).not.toContain("已发布，");
  const input = host.querySelector<HTMLInputElement>("#wf-name")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      "下一版",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.querySelector("code")).toBeNull();
  expect(button("发布此版本")!.disabled).toBe(true);
});
it("shows publish validation issues instead of a confirmation from a failed response", async () => {
  post.mockResolvedValue(
    Response.json({ issues: ["缺少开始节点"], confirmation: pending("发布") }, { status: 422 }),
  );
  await render(id);
  await click("发布此版本");
  await ready("缺少开始节点");
  expect(host.querySelector("code")).toBeNull();
});
it("distinguishes a stale revision from an approval", async () => {
  post.mockResolvedValue(Response.json({ error: "changed" }, { status: 409 }));
  await render(id);
  await click("发布此版本");
  await ready("读取最新版");
  expect(button("发布此版本")!.disabled).toBe(true);
  expect(host.querySelector("code")).toBeNull();
});
it("keeps an unauthorized release disabled", async () => {
  authorized = false;
  await render();
  await click("版本与运行");
  await ready("未授权");
  expect(button("启动")!.disabled).toBe(true);
  expect(post).not.toHaveBeenCalled();
});
it("requires owner action in the verified leader chat without sending a message or starting twice", async () => {
  post.mockResolvedValue(Response.json({ confirmation: pending("启动") }, { status: 409 }));
  await render();
  await click("版本与运行");
  await click("启动");
  await ready(pending("启动").command);
  expect(button("启动")!.disabled).toBe(true);
  expect(reads.some((s) => s.includes("/workflow-runs?id="))).toBe(false);
  const [url, init] = post.mock.calls[0]!;
  expect(url).toBe("/api/v1/torchling/workflow-runs");
  expect(JSON.parse(String(init.body))).toEqual({
    action: "start",
    draft: id,
    revision: 4,
    id: expect.any(String),
  });
  const current = { id: "team", bots: [{ id: "lead", spaceId: "team", name: "组长" }] };
  list.mockResolvedValueOnce({ current, spaces: [{ id: "another", aiLeaderBotId: "lead" }] });
  await click("进入负责人会话");
  await ready("无法核实当前负责人");
  expect(router.state.location.pathname).toBe("/");
  list.mockResolvedValueOnce({ current, spaces: [{ id: "team", aiLeaderBotId: "lead" }] });
  await click("进入负责人会话");
  expect(router.state.location.pathname + router.state.location.search).toBe(
    "/app/lead?spaceId=team",
  );
  expect(post).toHaveBeenCalledTimes(1);
});
it("reuses the private start id after a lost reply and opens the acknowledged run", async () => {
  post
    .mockRejectedValueOnce(Error("offline"))
    .mockImplementationOnce(async (_, init) =>
      Response.json({ id: JSON.parse(String(init.body)).id }),
    );
  await render();
  await click("版本与运行");
  await click("启动");
  await ready("未能确认操作结果");
  await click("启动");
  await ready("运行中");
  expect(post.mock.calls[0]![1].body).toBe(post.mock.calls[1]![1].body);
  expect(reads).toContain(
    "/api/v1/torchling/workflow-runs?id=" + JSON.parse(String(post.mock.calls[0]![1].body)).id,
  );
});
it("does not treat a refusal as an invitation to confirm", async () => {
  post.mockResolvedValue(Response.json({ confirmation: pending("启动") }, { status: 403 }));
  await render();
  await click("版本与运行");
  await click("启动");
  await ready("协调授权已失效");
  expect(host.querySelector("code")).toBeNull();
  expect(button("启动")!.disabled).toBe(true);
});
it("rejects a mismatched operation and trailing content on confirmation commands", () => {
  expect(readConfirmation(409, pending("发布"), "start")).toBeNull();
  expect(
    readConfirmation(
      409,
      { ...pending("启动"), command: pending("启动").command + " extra" },
      "start",
    ),
  ).toBeNull();
});

it("does not promise a new lifetime when the server omitted a deadline", async () => {
  post.mockImplementation(async () =>
    Response.json({ confirmation: pending("发布") }, { status: 409 }),
  );
  await render(id);
  for (let attempt = 0; attempt < 2; attempt++) {
    await click("发布此版本");
    await ready("有效期由服务端校验");
    expect(host.textContent).not.toContain("15 分钟");
    expect(host.textContent).not.toContain("截止时间");
    expect(button("复制确认指令")?.disabled).toBe(false);
    await click("收起指令");
  }
});
it("expires at the same absolute instant after remount, even with an offset", async () => {
  const start = Date.parse("2026-12-14T10:00:00Z");
  const expiresAt = "2026-12-14T18:00:05+08:00";
  const authorization = readConfirmation(409, { ...pending("启动"), expiresAt }, "start")!;
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: start });
  try {
    router = createMemoryRouter([
      { path: "/", element: <WorkflowConfirmation pending={authorization} dismiss={() => {}} /> },
    ]);
    async function mount(key: string) {
      await act(async () =>
        root.render(
          <QueryUserProvider value="employee">
            <SpaceRpcProvider spaceId="team">
              <RouterProvider key={key} router={router} />
            </SpaceRpcProvider>
          </QueryUserProvider>,
        ),
      );
    }
    await mount("first");
    expect(host.textContent).toContain("截止时间");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    await mount("reopened");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    expect(button("复制确认指令")).toBeDefined();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(host.textContent).toContain("确认已过期");
    expect(button("进入负责人会话")).toBeUndefined();
    await mount("after-expiry");
    expect(host.querySelector("code")).toBeNull();
    expect(button("复制确认指令")).toBeUndefined();
    expect(host.textContent).toContain("重新申请");
    expect(button("收起指令")?.disabled).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
it("does not navigate if the deadline passes while verifying the leader", async () => {
  const until = Date.now() + 60000;
  const wait = deferred<unknown>();
  list.mockReturnValueOnce(wait.promise);
  const confirmation = { ...pending("启动"), expiresAt: new Date(until).toISOString() };
  post.mockResolvedValue(Response.json({ confirmation }, { status: 409 }));
  await render();
  await click("版本与运行");
  await click("启动");
  await click("进入负责人会话");
  vi.spyOn(Date, "now").mockReturnValue(until);
  const current = { id: "team", bots: [{ id: "lead", spaceId: "team", name: "组长" }] };
  await act(async () => wait.resolve({ current, spaces: [{ id: "team", aiLeaderBotId: "lead" }] }));
  await ready("确认已过期");
  expect(router.state.location.pathname).toBe("/");
  expect(host.querySelector("code")).toBeNull();
});
it("blocks a copy after suspension before the expiry timer runs", async () => {
  const until = Date.now() + 60000;
  const confirmation = { ...pending("发布"), expiresAt: new Date(until).toISOString() };
  post.mockResolvedValue(Response.json({ confirmation }, { status: 409 }));
  await render(id);
  await click("发布此版本");
  await ready("复制确认指令");
  vi.spyOn(Date, "now").mockReturnValue(until);
  const copy = vi.fn();
  vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
  await act(async () => button("复制确认指令")!.click());
  expect(copy).not.toHaveBeenCalled();
  expect(host.textContent).toContain("确认已过期");
});
it("rejects invalid or offset-free deadline values", () => {
  for (const expiresAt of ["bad", "2026-12-14T12:00:00", 0])
    expect(readConfirmation(409, { ...pending("启动"), expiresAt }, "start")).toBeNull();
});
