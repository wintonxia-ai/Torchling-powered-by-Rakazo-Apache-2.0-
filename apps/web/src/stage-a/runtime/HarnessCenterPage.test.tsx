// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import {
  DevicesPage,
  SingleBotHarnessBindingCard,
} from "../../pages/torchling/devices/DevicesPage";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
const managed = vi.hoisted(() => ({ status: vi.fn(), setComputer: vi.fn() }));
vi.mock("../../lib/query/rpc", async (original) => ({
  ...(await original<typeof import("../../lib/query/rpc")>()),
  rpcForSpace: () => ({
    computer: { status: managed.status },
    bots: { setComputer: managed.setComputer },
  }),
}));
const request = vi.fn<typeof fetch>();
const endpoint = "/api/v1/torchling/stage-a/runtime";
const localBrowserStatusPath = "/api/v1/torchling/local-browser/status";
const directory = { uid: "member", spaces: [{ id: "home", kind: "private" }] };
let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;
beforeEach(() => {
  managed.status.mockReset().mockResolvedValue({ botId: "test", state: "stopped" });
  managed.setComputer.mockReset().mockResolvedValue({});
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
  request.mockReset().mockRejectedValue(Error("unexpected"));
  vi.stubGlobal("fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url === localBrowserStatusPath && (!init?.method || init.method === "GET")) {
      expect(new Headers(init?.headers).get("x-rakazo-space-id")).toBe("home");
      expect(init?.cache).toBe("no-store");
      expect(init?.signal).toBeTruthy();
      return Promise.resolve(Response.json({ connected: false, allowedOrigins: [] }));
    }
    return request(input, init);
  });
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
    if (url === "/api/v1/torchling/workspaces" || url === localBrowserStatusPath) continue;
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

import { announce } from "../live/transport";
import { resolveTarget } from "./AgentConfigPanel";
import { computerState } from "./ComputerResourceSection";
import {
  catalogSchema,
  pairSchema,
  previewSchema,
  probeSchema,
  receiptSchema,
  revokeSchema,
  toggleSchema,
} from "./harness-schemas";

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
const [node, remote] = data.nodes;
const live = node!;
const agent = live.agents[0]!;
it("parses the frozen directory, node, pairing, preview, commit and replay responses", () => {
  const fixtures = [
    {
      deviceId: "dev_win_local_01",
      probeRequestId: "7a4b5c60-2222-4000-8000-000000000003",
      unchanged: true,
      lastCapabilitiesAt: "2026-12-18T04:06:00.000Z",
      capabilitiesFresh: true,
      node: {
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
        lastHeartbeatAt: "2026-12-18T04:06:00.000Z",
        lastCapabilitiesAt: "2026-12-18T04:06:00.000Z",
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
    },
    {
      pairCode: "TLP-ABCDEFG-HJKMNPQ-RSTVWX-YZ0123",
      expiresAt: "2026-12-18T04:07:00.000Z",
      command: "torchling-runtime pair --server https://torchling.example.com",
    },
    { deviceId: "dev_win_local_01", enabled: false, updatedAt: "2026-12-18T04:08:00.000Z" },
    { deviceId: "dev_win_remote_02", revoked: true, disconnected: true },
    {
      confirmationId: "4a1c3d10-5c2f-4e6b-8c3f-000000000002",
      expiresAt: "2026-12-18T04:05:00.000Z",
      action: "bind",
      before: null,
      after: {
        deviceId: "dev_win_local_01",
        deviceName: "样机",
        agentId: "codex",
        modelId: "gpt-5.3-codex",
        reasoningEffort: "medium",
        permissionMode: "approve_writes",
      },
      activeWorkCount: 0,
      blockingRuns: [],
    },
    {
      botId: "bot_new_03",
      bindingId: "01941234-5678-7000-8000-000000000010",
      revision: 1,
      result: "bound",
      replayed: false,
    },
    {
      confirmationId: "4a1c3d10-5c2f-4e6b-8c3f-000000000004",
      expiresAt: "2026-12-18T04:05:00.000Z",
      action: "replace",
      before: {
        deviceId: "dev_win_local_01",
        deviceName: "样机",
        agentId: "codex",
        modelId: "gpt-5.3-codex",
        reasoningEffort: "medium",
        permissionMode: "approve_writes",
      },
      after: {
        deviceId: "dev_win_remote_03",
        deviceName: "机房构建机-Win03",
        agentId: "codex",
        modelId: "gpt-5.3-codex",
        reasoningEffort: "medium",
        permissionMode: "approve_writes",
      },
      activeWorkCount: 0,
      blockingRuns: [],
    },
    {
      botId: "bot_dev_01",
      bindingId: "01941234-5678-7000-8000-000000000011",
      revision: 3,
      result: "replaced",
      replayed: false,
    },
    {
      confirmationId: "5b2d4e20-5c2f-4e6b-8c3f-222222222222",
      expiresAt: "2026-12-18T04:05:00.000Z",
      action: "replace",
      before: {
        deviceId: "dev_win_local_01",
        deviceName: "样机",
        agentId: "codex",
        modelId: "gpt-5.3-codex",
        reasoningEffort: "medium",
        permissionMode: "approve_writes",
      },
      after: {
        deviceId: "dev_win_local_01",
        deviceName: "样机",
        agentId: "codex",
        modelId: "gpt-5.3-codex",
        reasoningEffort: "high",
        permissionMode: "approve_writes",
      },
      activeWorkCount: 0,
      blockingRuns: [],
    },
    {
      botId: "bot_dev_01",
      bindingId: "01941234-5678-7000-8000-000000000003",
      revision: 3,
      result: "replaced",
      replayed: false,
    },
    {
      botId: "bot_dev_01",
      bindingId: "01941234-5678-7000-8000-000000000003",
      revision: 3,
      result: "replaced",
      replayed: true,
    },
    {
      confirmationId: "6c3e5f30-5c2f-4e6b-8c3f-444444444444",
      expiresAt: "2026-12-18T04:10:00.000Z",
      action: "unbind",
      before: {
        deviceId: "dev_win_local_01",
        deviceName: "样机",
        agentId: "codex",
        modelId: "gpt-5.3-codex",
        reasoningEffort: "high",
        permissionMode: "approve_writes",
      },
      after: null,
      activeWorkCount: 0,
      blockingRuns: [],
    },
    { botId: "bot_dev_01", bindingId: null, revision: 4, result: "unbound", replayed: false },
  ];
  expect(catalogSchema.safeParse(data).success).toBe(true);
  for (const [index, x] of fixtures.entries()) {
    const schema =
      [probeSchema, pairSchema, toggleSchema, revokeSchema][index] ??
      ("action" in x ? previewSchema : receiptSchema);
    expect(schema.safeParse(x).success).toBe(true);
  }
  expect(
    catalogSchema.safeParse({
      ...data,
      retiredBots: [{ ...data.retiredBots[0], status: "已暂停" }],
    }).success,
  ).toBe(false);
  expect(
    catalogSchema.safeParse({ ...data, bots: [{ ...data.bots[0], spaceKind: "project" }] }).success,
  ).toBe(false);
});
it("derives four separate pairing and readiness states, without claiming a browser as this computer", async () => {
  await show({ ...data, nodes: [], limits: { ...data.limits, pairedCount: 0, onlineCount: 0 } });
  expect(host.textContent).toContain("待配对");
  expect(host.textContent).not.toContain("Local Runtime");
  expect(host.textContent).toContain("本机运行器");
  expect(host.textContent).toContain("请先连接电脑");
  expect([...host.querySelectorAll("button")].some((b) => b.textContent === "绑定")).toBe(false);
  const parsed = catalogSchema.parse(data);
  expect(computerState(parsed.nodes[1]!)).toBe("已配对待连接");
  expect(computerState({ ...parsed.nodes[0]!, enabled: false })).toBe("在线");
  expect(computerState(parsed.nodes[0]!)).toBe("可执行");
  respond(data);
  await click("刷新目录");
  expect(host.textContent).toContain("已配对本机登记电脑");
  expect(host.textContent).not.toContain("此计算机（当前设备）");
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(2);
  expect(
    Array.from(host.querySelectorAll("button")).filter((b) => b.textContent === "重新探测"),
  ).toHaveLength(1);
});
it("identifies this computer only by an exact trusted desktop id", async () => {
  vi.stubGlobal("rakazoDesktop", {
    device: { state: async () => ({ deviceId: remote?.deviceId }) },
  });
  await show();
  expect(host.textContent).toContain("此计算机（当前设备）");
  expect(host.textContent).toContain("已配对本机登记电脑");
});
it("rejects stale, non-windows and M2 execution and keeps unverified writes disabled", () => {
  const n = catalogSchema.parse(data).nodes[0]!;
  expect(resolveTarget({ ...n, capabilitiesFresh: false })).toBeUndefined();
  expect(resolveTarget({ ...n, platform: "linux" })).toBeUndefined();
  expect(
    resolveTarget({
      ...n,
      agents: n.agents.slice(1).map((a) => ({ ...a, dispatchable: true, status: "available" })),
    }),
  ).toBeUndefined();
  expect(resolveTarget({ ...n, isolationVerified: false })).toBeUndefined();
});
it("keeps healthy rows on partial failure, and prevents writes to a read-only directory", async () => {
  await show({
    ...data,
    canMutate: false,
    readOnlyReason: "正在维护",
    partialErrors: [
      ...data.partialErrors,
      { scope: "organization", targetId: "org", code: "PARTIAL", message: "组织不可读" },
    ],
  });
  expect(host.textContent).toContain("组织不可读");
  expect(host.textContent).toContain("正在维护");
  expect(host.textContent).toContain("展示上次发现结果");
  expect(button("添加远程电脑").disabled).toBe(true);
  expect(button("解绑").disabled).toBe(true);
  expect(host.textContent).toContain("当前仅可查看绑定");
  expect([...host.querySelectorAll("button")].some((b) => b.textContent === "绑定")).toBe(false);
  expect(button("重试").disabled).toBe(false);
});
it("links selection to configuration without mixing archived or paginated bots", async () => {
  const bots = Array.from({ length: 34 }, (_, i) => ({
    ...data.bots[0],
    botId: "b" + i,
    name: "助手" + i,
    binding: null,
  }));
  const retiredBots = Array.from({ length: 13 }, (_, i) => ({
    ...data.retiredBots[0],
    botId: "old" + i,
  }));
  const models = Array.from({ length: 12 }, (_, i) => ({
    ...agent.models[0],
    modelId: "m" + i,
    label: "模型" + i,
  }));
  await show({
    ...data,
    bots,
    retiredBots,
    nodes: [{ ...live, agents: [{ ...agent, models }] }, remote],
  });
  expect(host.querySelectorAll("[data-harness-bot]")).toHaveLength(10);
  await click("显示更多（每次 +20）");
  expect(host.querySelectorAll("[data-harness-bot]")).toHaveLength(30);
  expect(host.querySelector("details")?.open).toBe(false);
  expect(host.querySelectorAll("details p")).toHaveLength(10);
  await click("展开其余 5 个模型");
  await click("模型10");
  expect(host.querySelector("button[aria-pressed=true]")?.textContent).toBe(live.name);
  expect(host.textContent).toContain("→ 模型10");
  const input = host.querySelector<HTMLInputElement>('[aria-label="搜索模型"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "zzz");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.textContent).toContain("未找到匹配模型");
  await click("清除搜索");
  expect(input.value).toBe("");
  await click(remote!.name);
  expect([...host.querySelectorAll("button")].some((b) => b.textContent === "绑定")).toBe(false);
  expect(host.textContent).toContain("请选择在线电脑");
  expect(host.textContent).toContain("上次发现结果");
});
it.each(["light", "dark"])("keeps command and short-lived code separate (%s)", async (theme) => {
  document.documentElement.classList.add(theme);
  try {
    const pairCode = "TLP-ABCDEFG-HJKMNPQ-RSTVWX-YZ0123";
    const command = "torchling-runtime pair --server https://torchling.example.com";
    const ticket = { command, pairCode, expiresAt: new Date(Date.now() + 290000).toISOString() };
    expect(
      pairSchema.safeParse({ ...ticket, command: command + " --code " + pairCode }).success,
    ).toBe(false);
    const writeText = vi.fn(async () => {});
    vi.stubGlobal(
      "navigator",
      Object.assign(Object.create(navigator), { clipboard: { writeText } }),
    );
    vi.stubGlobal("location", new URL("https://torchling.example.com/"));
    await show();
    await click("添加远程电脑");
    respond(ticket);
    await click("生成一次性配对码");
    expect(document.body.textContent).not.toContain(pairCode);
    expect(document.querySelector('[role="timer"]')).toBeTruthy();
    await click("复制命令");
    await click("复制配对码");
    expect(writeText.mock.calls).toEqual([[command], [pairCode]]);
  } finally {
    document.documentElement.classList.remove(theme);
  }
});
it("does not revive a pending pair code after revocation", async () => {
  await show();
  await click("添加远程电脑");
  const pending = deferred<Response>();
  request.mockReturnValueOnce(pending.promise);
  await click("生成一次性配对码");
  respond({}, 403);
  await click("刷新目录");
  pending.resolve(
    Response.json({
      pairCode: "TLP-ABCDEFG-HJKMNPQ-RSTVWX-YZ0123",
      expiresAt: "2026-12-18T04:07:00.000Z",
      command: "torchling-runtime pair --server https://torchling.example.com",
    }),
  );
  await settle();
  expect(host.textContent).toContain("当前账号无权管理此电脑或 Bot 的本地执行端绑定");
  expect(document.body.textContent).not.toMatch(/TLP-|研发主助手/);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
it("discards stale execution refreshes when a later read refuses access", async () => {
  await show();
  const old = deferred<Response>();
  request.mockReturnValueOnce(old.promise);
  await act(async () => announce("refresh", "execution"));
  respond({}, 403);
  await act(async () => announce("refresh", "execution"));
  await settle();
  old.resolve(Response.json(data));
  await settle();
  expect(host.textContent).toContain("当前账号无权");
  expect(host.textContent).not.toContain(live.name);
});

it("keeps four distinct discovery states and lets the user choose MiMo", async () => {
  const node = data.nodes[0]!;
  const first = node.agents[0]!;
  const agents = [
    first,
    {
      ...first,
      agentId: "xiaomi",
      displayName: "小米 MiMo",
      providerLabel: "小米 MiMo 本机执行",
      protocolVersion: "acp-v1",
      binaryVersion: "0.1.18",
      models: [
        {
          modelId: "mimo",
          label: "MiMo",
          supportedReasoningEfforts: ["default"],
          defaultReasoningEffort: "default",
        },
      ],
      supportedPermissionModes: ["read_only"],
      defaultPermissionMode: "read_only",
    },
    {
      ...first,
      agentId: "cursor",
      displayName: "Cursor Agent",
      protocolVersion: "acp-v1",
      binaryVersion: "2026.12.15",
      milestone: "m2_pending",
      status: "unavailable",
      dispatchable: false,
      reason: "已发现，尚未验证隔离",
    },
    {
      ...first,
      agentId: "dsh",
      displayName: "DeepSeek Harness",
      protocolVersion: "dsh-headless-jsonl/v1",
      binaryVersion: "0.2.2-rc.1",
      dispatchable: false,
      reason: "隔离就绪，服务端未加入白名单",
    },
  ];
  await show({ ...data, partialErrors: [], nodes: [{ ...node, runtimeVersion: "3.0.2", agents }] });
  const choices = Array.from(host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"));
  expect(host.textContent).toContain("已发现，尚未验证隔离");
  expect(host.textContent).toContain("隔离就绪，服务端未加入白名单");
  const pick = choices.find((b) => b.textContent?.includes("小米 MiMo"));
  if (!pick) throw Error("missing engine");
  await act(async () => pick.click());
  expect(pick.getAttribute("aria-pressed")).toBe("true");
  expect(
    resolveTarget(catalogSchema.parse({ ...data, nodes: [{ ...node, agents }] }).nodes[0], {
      deviceId: node.deviceId,
      agentId: "cursor",
    }),
  ).toBeUndefined();
});

it.each([false, true])(
  "requires a manual choice and separate consent in the center or Bot card (single=%s)",
  async (single) => {
    const testBot = { ...data.bots[0], binding: null, botId: "test", revision: 0 };
    const fullAgent = {
      ...agent,
      providerLabel: "Codex 本机执行",
      dataScopeNote: "在授权目录执行命令和修改文件，可使用本机账号及其可访问的资源",
      supportedPermissionModes: ["full_access"],
      defaultPermissionMode: null,
      fullAccessBotIds: ["test"],
      fullAccessReason: null,
    };
    const catalog = {
      ...data,
      bots: [testBot],
      limits: { ...data.limits, pairedCount: 1 },
      partialErrors: [],
      nodes: [{ ...live, runtimeVersion: "3.0.4", isolationVerified: false, agents: [fullAgent] }],
    };
    await show(catalog, directory, single);
    if (single) await click("选择电脑");
    const mode = "完全访问（本地读写与命令执行）";
    expect(button(mode).getAttribute("aria-pressed")).toBe("false");
    await click(mode);
    const response = () => ({
      confirmationId: crypto.randomUUID(),
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      action: "bind",
      before: null,
      after: {
        deviceId: live.deviceId,
        deviceName: live.name,
        agentId: "codex",
        modelId: "gpt-5.3-codex",
        reasoningEffort: "medium",
        permissionMode: "full_access",
      },
      activeWorkCount: 0,
      blockingRuns: [],
      fullAccessRef: "a".repeat(64),
      riskVersion: 1,
      rootAlias: "授权目录 · 1234abcd",
      workIds: [],
    });
    respond(response());
    await click("绑定");
    await click("继续");
    expect(document.body.textContent).toContain("停止运行不会撤销");
    expect(document.querySelectorAll('[role="dialog"],[role="alertdialog"]')).toHaveLength(1);
    expect(request).toHaveBeenCalledTimes(3);
    const cancel = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === "取消" || b.textContent === "Cancel",
    );
    expect(cancel).toBeTruthy();
    await act(async () => cancel?.click());
    await settle();
    expect(request).toHaveBeenCalledTimes(3);
    const preview = response();
    respond(preview);
    await click("绑定");
    await click("继续");
    const approve = button("确认完全访问并绑定");
    await act(async () => {
      approve.click();
      approve.click();
    });
    await settle();
    const calls = () => request.mock.calls.filter(([url]) => url === endpoint + "/bindings/commit");
    expect(calls()).toHaveLength(1);
    expect(JSON.parse(String(calls()[0]?.[1]?.body))).toMatchObject({
      confirmationId: preview.confirmationId,
      confirmFullAccess: true,
    });
    await click("重试原请求");
    expect(calls()).toHaveLength(2);
    expect(calls()[0]?.[1]?.body).toBe(calls()[1]?.[1]?.body);
  },
);

it.each([true, false])(
  "toggles only an owned managed desktop from directory or binding (single %s)",
  async (single) => {
    let enabled = false;
    managed.status.mockImplementation(async () => ({
      botId: "test",
      state: enabled ? "running" : "stopped",
      managedDesktop: { enabled },
    }));
    managed.setComputer.mockImplementation(async (input) => {
      enabled = input.managedDesktop;
      return {};
    });
    await show(data, directory, single);
    await settle();
    expect(document.body.textContent).toContain("我的个人托管云电脑（私人空间全助手共享）");
    await click("开启托管云电脑");
    expect(managed.setComputer).toHaveBeenCalledWith({
      botId: "test",
      mode: "team",
      managedDesktop: true,
    });
    expect(button("查看实时桌面")).toBeTruthy();
    await click("关闭托管云电脑");
    expect(managed.setComputer).toHaveBeenLastCalledWith({
      botId: "test",
      mode: "team",
      managedDesktop: false,
    });
  },
);
