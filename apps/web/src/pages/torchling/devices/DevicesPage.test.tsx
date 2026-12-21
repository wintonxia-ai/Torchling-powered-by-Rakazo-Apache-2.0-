// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { DevicesPage, SingleBotHarnessBindingCard } from "./DevicesPage";

const request = vi.fn<typeof fetch>();
const endpoint = "/api/v1/torchling/stage-a/runtime";
const directory = { uid: "member", spaces: [{ id: "home", kind: "private" }] };
let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", request.mockReset().mockRejectedValue(Error("unexpected")));
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  const old = document.body.textContent?.match(/Orca|OpenHands|终端 Harness/);
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
  expect(old).toBeNull();
  for (const [url, init] of request.mock.calls) {
    if (url === "/api/v1/torchling/workspaces") continue;
    expect(String(url).startsWith(endpoint)).toBe(true);
    expect(new Headers(init?.headers).get("x-rakazo-space-id")).toBe("home");
    expect(init?.cache).toBe("no-store");
    expect(init?.signal).toBeTruthy();
  }
});
function respond(value: unknown, status = 200) {
  request.mockResolvedValueOnce(Response.json(value, { status }));
}
async function settle() {
  await act(flush);
  await act(flush);
}
async function show(list: unknown = data, workspaces = directory, single = false, status = 200) {
  respond(workspaces);
  respond(list, status);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <QueryUserProvider value="member">
          {single ? <SingleBotHarnessBindingCard botId="test" /> : <DevicesPage uid="member" />}
        </QueryUserProvider>
      </MemoryRouter>,
    ),
  );
  await settle();
}
function button(name: string) {
  const b = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.textContent?.trim() === name,
  );
  if (!b) throw Error(name + " missing: " + document.body.textContent);
  return b;
}
async function click(name: string) {
  await act(async () => button(name).click());
  await settle();
}
function body(index: number, path: string) {
  const [url, init] = request.mock.calls[index]!;
  expect(url).toBe(endpoint + path);
  return JSON.parse(String(init?.body));
}

const data = {
  uid: "member",
  homeSpaceId: "home",
  runtimeAvailable: true,
  canMutate: true,
  readOnlyReason: null,
  limits: {
    pairedLimit: 10,
    pairedCount: 2,
    onlineLimit: 8,
    onlineCount: 1,
    onlineLimitReached: false,
  },
  partialErrors: [
    {
      scope: "node_probe",
      targetId: "dev_win_remote_02",
      code: "NODE_OFFLINE",
      message: "机房构建机-Win02 当前离线，展示上次发现结果",
    },
  ],
  nodes: [
    {
      deviceId: "dev_win_local_01",
      name: "样机",
      nodeKind: "local",
      platform: "win32",
      osVersion: "Windows 11 Pro 24H2 (x64)",
      runtimeVersion: "3.0.1-stage-a",
      online: true,
      enabled: true,
      isolationVerified: true,
      capabilitiesFresh: true,
      lastHeartbeatAt: "2026-12-18T04:00:00.000Z",
      lastCapabilitiesAt: "2026-12-18T03:59:55.000Z",
      boundBotCount: 1,
      agents: [
        {
          agentId: "codex",
          displayName: "Codex",
          milestone: "m1_ready",
          status: "available",
          dispatchable: true,
          binaryVersion: "0.177.4",
          protocolVersion: "app-server/stdio",
          providerLabel: "OpenAI Codex 本机执行",
          dataScopeNote: "仅发送本次授权工作区文件，不含企业规范全文与个人凭据",
          reason: null,
          models: [
            {
              modelId: "gpt-5.3-codex",
              label: "GPT-5.3 Codex",
              supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
              defaultReasoningEffort: "medium",
            },
          ],
          supportedPermissionModes: ["read_only", "approve_writes", "workspace_write_approved"],
          defaultPermissionMode: "approve_writes",
        },
        {
          agentId: "cursor",
          displayName: "Cursor",
          milestone: "m2_pending",
          status: "not_installed",
          dispatchable: false,
          binaryVersion: null,
          protocolVersion: null,
          providerLabel: "Cursor CLI ACP",
          dataScopeNote: "M2 适配完成后开放",
          reason: "未检测到经核验的 Cursor CLI ACP 入口（M2 适配中）",
          models: [],
          supportedPermissionModes: [],
          defaultPermissionMode: null,
        },
        {
          agentId: "dsh",
          displayName: "DeepSeek Harness",
          milestone: "m2_pending",
          status: "experimental_blocked",
          dispatchable: false,
          binaryVersion: "0.2.2-rc.5",
          protocolVersion: "acp",
          providerLabel: "DeepSeek Harness ACP",
          dataScopeNote: "M2 适配完成后开放",
          reason: "已检出本机入口，当前处于 M2 适配阶段，暂不可派发",
          models: [],
          supportedPermissionModes: [],
          defaultPermissionMode: null,
        },
      ],
    },
    {
      deviceId: "dev_win_remote_02",
      name: "机房构建机-Win02",
      nodeKind: "remote",
      platform: "win32",
      osVersion: "Windows Server 2022 (x64)",
      runtimeVersion: "3.0.1-stage-a",
      online: false,
      enabled: true,
      isolationVerified: false,
      capabilitiesFresh: false,
      lastHeartbeatAt: "2026-12-18T02:10:00.000Z",
      lastCapabilitiesAt: null,
      boundBotCount: 1,
      agents: [],
    },
  ],
  bots: [
    {
      botId: "test",
      name: "研发主助手",
      spaceId: "home",
      spaceKind: "private",
      groupTitle: "我的私人 Bot",
      job: "研发与排障",
      color: "sky",
      avatar: "organic",
      revision: 2,
      binding: {
        bindingId: "01941234-5678-7000-8000-000000000001",
        deviceId: "dev_win_local_01",
        deviceName: "样机",
        nodeKind: "local",
        agentId: "codex",
        agentName: "Codex",
        modelId: "gpt-5.3-codex",
        reasoningEffort: "medium",
        permissionMode: "approve_writes",
        revision: 2,
        health: "ready",
        healthMessage: null,
      },
    },
    {
      botId: "bot_org_02",
      name: "进化组织架构师",
      spaceId: "space_aiorg_01",
      spaceKind: "ai-organization",
      groupTitle: "进化组织",
      job: "技术架构",
      color: "violet",
      avatar: "organic",
      revision: 1,
      binding: {
        bindingId: "01941234-5678-7000-8000-000000000002",
        deviceId: "dev_win_remote_02",
        deviceName: "机房构建机-Win02",
        nodeKind: "remote",
        agentId: "codex",
        agentName: "Codex",
        modelId: "gpt-5.3-codex",
        reasoningEffort: "medium",
        permissionMode: "read_only",
        revision: 1,
        health: "node_offline",
        healthMessage: "目标电脑离线，已暂停新任务派发",
      },
    },
  ],
  retiredBots: [
    {
      botId: "bot_retired_09",
      name: "旧版测试专员",
      spaceId: "space_aiorg_01",
      groupTitle: "进化组织",
      status: "已卸任",
      lastBoundDeviceName: null,
    },
  ],
};

const initial = { ...data.bots[0]!, binding: null, revision: 0 };
const bound = data.bots[0]!;
const unbound = { ...data, bots: [initial] };
const target = {
  deviceId: "dev_win_local_01",
  agentId: "codex",
  modelId: "gpt-5.3-codex",
  reasoningEffort: "medium",
  permissionMode: "approve_writes",
};
const preview = {
  confirmationId: crypto.randomUUID(),
  expiresAt: new Date(Date.now() + 240000).toISOString(),
  action: "bind",
  before: null,
  after: { ...target, deviceName: "样机" },
  activeWorkCount: 0,
  blockingRuns: [],
};
it("renders all independent bots without a space filter", async () => {
  await show();
  expect(host.querySelector('[aria-label="所在空间"]')).toBeNull();
  expect(host.querySelectorAll("[data-harness-bot]")).toHaveLength(2);
  expect(host.textContent).toContain("进化组织");
  expect(host.querySelector("details")?.open).toBe(false);
  expect(host.querySelector("details [data-harness-bot]")).toBeNull();
});
it.each([true, false])(
  "uses the same preview and confirmation from either entry %s",
  async (single) => {
    await show(unbound, directory, single);
    if (single) await click("选择电脑");
    respond(preview);
    await click("绑定");
    const input = body(2, "/bindings/preview");
    expect(input).toEqual({
      expectedRevision: 0,
      botId: "test",
      target,
      requestId: expect.any(String),
    });
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(single ? 0 : 1);
    respond({
      revision: 1,
      result: "bound",
      bindingId: crypto.randomUUID(),
      replayed: false,
      botId: "test",
    });
    respond(data);
    await click("确认绑定");
    expect(body(3, "/bindings/commit")).toEqual({
      ...input,
      confirmationId: preview.confirmationId,
    });
    expect(host.textContent).toContain("已就绪");
    expect(request).toHaveBeenCalledTimes(5);
  },
);
it("preserves the old binding when replacement is cancelled", async () => {
  await show();
  await click("高");
  respond({
    ...preview,
    action: "replace",
    before: preview.after,
    after: { ...preview.after, reasoningEffort: "high" },
  });
  await click("换绑");
  expect(document.body.textContent).toContain("原目录授权");
  await click("取消");
  expect(request).toHaveBeenCalledTimes(3);
  expect(host.querySelector("[data-harness-bot]")?.textContent).toContain("已就绪");
});
it("rejects stale confirmations when another view changed the revision", async () => {
  await show(unbound);
  respond(preview);
  await click("绑定");
  expect(button("确认绑定")).toBeTruthy();
  await act(async () => {
    root.queryClient.setQueryData(["torchling", "harness", "member", "home"], { data });
    await flush();
  });
  await settle();
  expect(document.body.textContent).not.toContain("确认绑定");
});
it("excludes occupied or paused targets", async () => {
  await show({ ...unbound, nodes: data.nodes.map((n) => ({ ...n, enabled: false })) });
  expect(button("绑定").disabled).toBe(true);
  expect(host.textContent).toContain("电脑已停用");
});
it("does not invent a Bot for a legacy device", async () => {
  await show({
    ...data,
    bots: [{ ...bound, binding: { ...bound.binding, health: "legacy_binding" } }],
  });
  expect(host.textContent).toContain("旧版绑定不可用");
  expect(host.querySelectorAll("[data-harness-bot] button")).toHaveLength(1);
  expect(button("解绑")).toBeTruthy();
});
it("supports unbinding after host loss", async () => {
  await show({ ...data, nodes: [], bots: [bound] });
  respond({ ...preview, before: preview.after, after: null, action: "unbind" });
  await click("解绑");
  expect(body(2, "/bindings/preview").target).toBeNull();
  respond({ revision: 3, result: "unbound", bindingId: null, replayed: false, botId: "test" });
  respond(unbound);
  await click("确认解绑");
  expect(body(3, "/bindings/unbind")).not.toHaveProperty("target");
  expect(host.textContent).toContain("尚未绑定");
});
it("presents conflicts without an automatic second write", async () => {
  await show(unbound);
  respond({ code: "VERSION_CONFLICT" }, 409);
  await click("绑定");
  expect(host.textContent).toContain("绑定状态已更新");
  expect(request).toHaveBeenCalledTimes(3);
});
it("reuses the original request when uncertain", async () => {
  await show(unbound);
  respond(preview);
  await click("绑定");
  request.mockRejectedValueOnce(Error("offline"));
  await click("确认绑定");
  respond({
    botId: "test",
    bindingId: crypto.randomUUID(),
    result: "bound",
    replayed: true,
    revision: 1,
  });
  respond(data);
  await click("重试原请求");
  expect(body(3, "/bindings/commit")).toEqual(body(4, "/bindings/commit"));
});
it("does not open the catalog from a project", async () => {
  await show(data, { ...directory, spaces: [{ kind: "project", id: "project" }] });
  expect(request).toHaveBeenCalledTimes(1);
});
it("does not show another account's bindings", async () => {
  await show({ ...data, uid: "other" });
  expect(host.textContent).not.toContain(bound.name);
  expect(host.textContent).toContain("无法核实");
});
it.each([true, false])("fails closed on refused reads in either entry %s", async (single) => {
  await show({}, directory, single, 403);
  expect(host.textContent).toContain("当前账号无权");
  expect(request).toHaveBeenCalledTimes(2);
  respond(data);
  await click("刷新目录");
  expect(host.textContent).toContain("已就绪");
});
const receipt = {
  botId: initial.botId,
  bindingId: crypto.randomUUID(),
  revision: 1,
  result: "bound",
  replayed: false,
};
it.each([false, true])(
  "locks the profile draft during delayed commit, replay %s",
  async (retry) => {
    await show(unbound, directory, true);
    await click("选择电脑");
    respond(preview);
    await click("绑定");
    const pending = deferred<Response>();
    request.mockReturnValueOnce(pending.promise);
    await click("确认绑定");
    const original = body(3, "/bindings/commit");
    expect(original.requestId).toBe(body(2, "/bindings/preview").requestId);
    for (const label of ["收起配置", "高", "只读分析", "机房构建机-Win02　已离线"]) {
      await click(label);
      expect(button(label).matches(":disabled")).toBe(true);
    }
    expect(request.mock.calls[3]![1]?.signal?.aborted).toBe(false);
    expect(button("中").getAttribute("aria-pressed")).toBe("true");
    expect(button("确认绑定").disabled).toBe(true);
    expect(request).toHaveBeenCalledTimes(4);
    if (retry) {
      pending.reject(Error("lost receipt"));
      await settle();
      respond({ ...receipt, replayed: true });
      respond(data);
      await click("重试原请求");
      expect(body(4, "/bindings/commit")).toEqual(original);
    } else {
      respond(data);
      pending.resolve(Response.json(receipt));
      await settle();
    }
    expect(request).toHaveBeenCalledTimes(retry ? 6 : 5);
    expect(request.mock.calls.at(-1)?.[0]).toBe(request.mock.calls[1]?.[0]);
    expect(host.textContent).toContain("已就绪");
    expect(button("收起配置").disabled).toBe(false);
    await click("收起配置");
    expect(button("选择电脑")).toBeTruthy();
  },
);
it.each(["取消", "确认绑定"])(
  "pins a filtered bot across delayed preview until %s",
  async (exit) => {
    const bots = [
      initial,
      ...Array.from({ length: 10 }, (_, i) => ({ ...initial, botId: "b" + i, name: "助手" + i })),
    ];
    await show({ ...data, bots });
    const pending = deferred<Response>();
    request.mockReturnValueOnce(pending.promise);
    await click("绑定");
    expect(body(2, "/bindings/preview").botId).toBe(initial.botId);
    const input = host.querySelector<HTMLInputElement>('[aria-label="筛选 Bot 名称"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        input,
        "助手9",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const visible = () =>
      Array.from(host.querySelectorAll("[data-harness-bot]"), (row) =>
        row.getAttribute("data-harness-bot"),
      );
    expect(visible()).toEqual(["b9", "test"]);
    pending.resolve(Response.json(preview));
    await settle();
    expect(visible()).toEqual(["b9", "test"]);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(initial.name);
    expect(button("确认绑定").disabled).toBe(false);
    if (exit === "确认绑定") {
      const commit = deferred<Response>();
      request.mockReturnValueOnce(commit.promise);
      await click(exit);
      expect(visible()).toEqual(["b9", "test"]);
      expect(body(3, "/bindings/commit").botId).toBe(initial.botId);
      respond({ ...data, bots: [bound, ...bots.slice(1)] });
      commit.resolve(Response.json(receipt));
      await settle();
    } else {
      await click(exit);
      expect(request).toHaveBeenCalledTimes(3);
    }
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(visible()).toEqual(["b9"]);
    expect(input.value).toBe("助手9");
  },
);
