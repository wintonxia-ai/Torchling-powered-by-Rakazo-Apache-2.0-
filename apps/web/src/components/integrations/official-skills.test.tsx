// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { OfficialSkills } from "./official-skills";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@rakazo/ui-web", async (original) => ({
  ...(await original<typeof import("@rakazo/ui-web")>()),
  OptionSelect: () => null,
  toast,
}));
vi.mock("../../lib/query/rpc", () => {
  const rpc = { agentSkills: async () => ({}) };
  return { rpc, createSpaceRpc: () => rpc, rpcForSpace: () => rpc, selectedSpaceId: () => "space" };
});
vi.mock("../../pages/space/KnowledgeSection", () => ({ AgentSkills: () => null }));

const item = {
  id: "SK-1",
  version: "1",
  name: "示例技能",
  description: "测试",
  category: "common",
  digest: "digest",
  manifest: {
    metadata: { status: "draft" },
    activation: { triggers: [] },
    applicability: { roles: [] },
    execution: { inputs: { required: [] }, outputs: [] },
    tool_requirements: { required: [], suggested: [] },
  },
  findings: [],
  cases: [{ id: "case", input: "输入", title: "示例", expected: [] }],
  files: {},
};
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
let posts: { action: string; revision: number }[];
let reloads: string[];
let fail: string;
let queued: boolean;
let waits: Record<string, ReturnType<typeof deferred<void>>>;
const dialog = () => document.querySelector('[role="dialog"]')!;
const button = (label: string) =>
  Array.from(dialog().querySelectorAll("button")).find((b) => b.textContent === label)!;
const submit = () => button("用企业模型运行此用例");
async function click(target: HTMLButtonElement) {
  await act(async () => target.click());
  await act(flush);
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  queued = false;
  posts = [];
  reloads = [];
  waits = {};
  fail = "";
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      await waits.POST?.promise;
      return fail === "POST"
        ? new Response("unavailable", { status: 502 })
        : Response.json({ ok: true });
    }
    const kind = url.includes("?") ? "详情" : "目录";
    if (posts.length) {
      reloads.push(kind);
      await waits[kind]?.promise;
      if (fail === kind) return Response.json({ error: `${kind}服务不可用` }, { status: 503 });
    }
    return Response.json(
      kind === "目录"
        ? { items: [item] }
        : {
            item,
            privateSpace: true,
            history: [],
            trials: queued ? [{ id: "job", caseId: "case", state: "queued", model: "model" }] : [],
            loads: [],
            revision: posts.length ? 4 : 3,
          },
    );
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="user">
          <OfficialSkills />
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await act(flush);
  await click(
    host.querySelector<HTMLButtonElement>('[data-testid="torchling-official-list"] button')!,
  );
  expect(dialog().textContent).toContain("官方技能详情");
  expect(dialog().textContent).toContain("示例输入");
  expect(dialog().textContent).toContain("预期输出");
  expect(dialog().querySelector("details[open]")).toBeNull();
  await click(button("测试与审核"));
  expect(submit().disabled).toBe(false);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.unstubAllGlobals();
});

it.each(["详情", "目录"])("keeps the save pending until the slow %s GET settles", async (slow) => {
  const wait = deferred();
  waits[slow] = wait;
  await click(submit());
  expect(reloads.sort()).toEqual(["目录", "详情"]);
  await click(submit());
  expect(posts).toEqual([expect.objectContaining({ action: "run_case", revision: 3 })]);
  expect(submit().disabled).toBe(true);
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => wait.resolve());
  await act(flush);
  expect(toast.success).toHaveBeenCalledTimes(1);
  expect(submit().disabled).toBe(false);
  await click(submit());
  expect(posts[1]?.revision).toBe(4);
});

it.each(["详情", "目录"])(
  "shows a successful submission and failed %s GET in detail and retries reads only",
  async (kind) => {
    fail = kind;
    await click(submit());
    const alert = dialog().querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("用例已提交");
    expect(alert?.textContent).toContain(`${kind}刷新失败`);
    expect(alert?.textContent).toContain(`${kind}服务不可用`);
    expect(toast.error).not.toHaveBeenCalled();
    expect(submit().disabled).toBe(true);
    await click(submit());
    fail = "";
    await click(button("重试刷新"));
    expect(reloads.sort()).toEqual(["目录", "目录", "详情", "详情"]);
    expect(posts).toHaveLength(1);
    expect(dialog().querySelector('[role="alert"]')).toBeNull();
    expect(submit().disabled).toBe(false);
  },
);

it("reports a non-JSON write failure without claiming submission and refreshes the records", async () => {
  fail = "POST";
  await click(submit());
  expect(toast.error).toHaveBeenCalledWith("技能中心暂时无法连接");
  expect(toast.success).not.toHaveBeenCalled();
  expect(dialog().textContent).not.toContain("用例已提交");
  expect(reloads.sort()).toEqual(["目录", "详情"]);
});

it("uses the refreshed queue status and allows a manual read without rerunning the case", async () => {
  queued = true;
  await click(submit());
  expect(dialog().textContent).toContain("排队中");
  expect(submit().disabled).toBe(true);
  await click(submit());
  queued = false;
  await click(button("刷新结果"));
  expect(posts).toHaveLength(1);
  expect(reloads.sort()).toEqual(["目录", "目录", "详情", "详情"]);
  expect(submit().disabled).toBe(false);
});

it("holds the same save through tab changes, the write and both reads", async () => {
  const post = deferred();
  const detail = deferred();
  waits.POST = post;
  waits.详情 = detail;
  fail = "目录";
  await click(submit());
  await click(button("介绍"));
  await click(button("测试与审核"));
  expect(submit().disabled).toBe(true);
  await click(submit());
  expect(reloads).toHaveLength(0);
  await act(async () => post.resolve());
  await act(flush);
  expect(submit().disabled).toBe(true);
  expect(button("重试刷新").disabled).toBe(true);
  await click(submit());
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => detail.resolve());
  await act(flush);
  expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("用例已提交");
  expect(button("重试刷新").disabled).toBe(false);
  expect(posts).toHaveLength(1);
});
