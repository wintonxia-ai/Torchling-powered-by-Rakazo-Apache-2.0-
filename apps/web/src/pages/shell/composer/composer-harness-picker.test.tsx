// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hasOpenDialog } from "../../../lib/platform/has-open-dialog";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import type { Bot, Catalog, Computer } from "../../../stage-a/runtime/harness-schemas";
import {
  computer,
  laptop,
  target,
} from "../../../stage-a/runtime/harness-target-resolver.test-support";
import { useShellShortcuts } from "../shell-shortcuts";
import { ComposerHarnessPicker } from "./composer-harness-picker";

const api = "/api/v1/torchling/stage-a/runtime";
vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
const request = vi.fn<typeof fetch>();
const shortcut = vi.fn((_event: unknown) => true);
const binding = {
  ...target,
  deviceName: computer.name,
  bindingId: "first",
  nodeKind: computer.nodeKind,
  agentName: "Codex",
  revision: 1,
  health: "ready",
  healthMessage: null,
} as const;
const bot: Bot = {
  botId: "bot",
  name: "协作助手",
  spaceId: "home",
  spaceKind: "private",
  groupTitle: "助手",
  job: null,
  color: null,
  avatar: null,
  revision: 1,
  binding,
};
function catalog(nodes: Computer[], current: Bot): Catalog {
  return {
    uid: "member",
    homeSpaceId: "home",
    runtimeAvailable: true,
    canMutate: true,
    readOnlyReason: null,
    limits: {
      pairedLimit: 10,
      pairedCount: nodes.length,
      onlineLimit: 8,
      onlineCount: nodes.filter((n) => n.online).length,
      onlineLimitReached: false,
    },
    partialErrors: [],
    nodes,
    bots: [current],
    retiredBots: [],
  };
}
let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal("fetch", request.mockReset().mockRejectedValue(Error("unexpected request")));
  shortcut.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});
function respond(value: unknown) {
  request.mockResolvedValueOnce(Response.json(value));
}
function Shell() {
  useShellShortcuts({
    run: (event) => !hasOpenDialog(document, true) && shortcut(event),
    onTyping: () => {},
  });
  return <ComposerHarnessPicker uid="member" botId="bot" spaceId="home" />;
}
async function settle() {
  await act(flush);
  await act(flush);
}
async function show(nodes = [computer, laptop], current = bot) {
  respond({ uid: "member", spaces: [{ id: "home", kind: "private" }] });
  respond(catalog(nodes, current));
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <Shell />
      </QueryUserProvider>,
    ),
  );
  await settle();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
}
function button(text: string) {
  const match = Array.from(document.querySelectorAll("button")).find((b) =>
    b.textContent?.startsWith(text),
  );
  if (!match) throw Error(text + " missing " + document.body.textContent);
  return match;
}
async function click(text: string) {
  await act(async () => button(text).click());
  await settle();
}
async function open() {
  await act(async () => host.querySelector("button")!.click());
  await settle();
}

it("leaves cloud-only chats empty even with other paired devices", async () => {
  await show([computer], { ...bot, binding: null });
  expect(host.childNodes).toHaveLength(0);
});
it("does not synthesize read access when an unverified device reports no permissions", async () => {
  const nodes = [
    {
      ...computer,
      isolationVerified: false,
      agents: computer.agents.map((agent) => ({
        ...agent,
        dispatchable: false,
        supportedPermissionModes: [],
        defaultPermissionMode: null,
      })),
    },
  ];
  await show(nodes);
  respond(catalog(nodes, bot));
  await open();
  for (const name of ["只读分析", "按次审批写入", "隔离工作树授权写入"])
    expect(button(name).disabled).toBe(true);
  expect(document.body.textContent).toContain("隔离未核验（仅允许只读）");
  expect(document.body.textContent).not.toContain("换绑");
});
it("ignores a matching bot id from another space", async () => {
  await show([computer], { ...bot, spaceKind: "ai-organization", spaceId: "other" });
  expect(host.childNodes).toHaveLength(0);
});
it("offers first pairing only for an explicitly local-capable unbound bot", async () => {
  root.queryClient.setQueryData(["composer-v4", "member", "bots/bot/composer"], {
    spaceId: "home",
    terminal: { binding: "active" },
  });
  const unbound = { ...bot, binding: null };
  await show([], unbound);
  respond(catalog([], unbound));
  await open();
  expect(document.querySelector('a[href="/w/capability/harness"]')?.textContent).toBe(
    "前往「连接电脑与选择本地工具」",
  );
  expect(document.body.textContent).not.toContain("换绑");
});
it("aligns device permissions and effort before preview, then saves only the confirmed target", async () => {
  const verified = {
    ...laptop,
    isolationVerified: true,
    agents: laptop.agents.map((a) => ({
      ...a,
      supportedPermissionModes: ["read_only" as const],
      defaultPermissionMode: "read_only" as const,
    })),
  };
  await show([computer, verified]);
  expect(host.textContent).toContain("本机 · Codex · GPT-5.4 · 中 · 按次审批写入");
  await open();
  await click("笔记本");
  for (const name of ["按次审批写入", "隔离工作树授权写入"]) {
    expect(button(name).disabled).toBe(true);
    expect(button(name).textContent).toContain("暂不支持");
  }
  expect(button("只读分析").getAttribute("aria-pressed")).toBe("true");
  expect(button("高").getAttribute("aria-pressed")).toBe("true");
  const next = {
    ...target,
    deviceId: "laptop",
    modelId: "compact",
    permissionMode: "read_only",
    reasoningEffort: "high",
  } as const;
  const confirmationId = crypto.randomUUID();
  respond({
    confirmationId,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    action: "replace",
    before: binding,
    after: { ...next, deviceName: laptop.name },
    activeWorkCount: 0,
    blockingRuns: [],
  });
  await click("换绑");
  expect(request).toHaveBeenCalledTimes(3);
  const [path, init] = request.mock.calls[2]!;
  expect(path).toBe(api + "/bindings/preview");
  const input = JSON.parse(String(init?.body));
  expect(input).toEqual({
    botId: "bot",
    expectedRevision: 1,
    requestId: expect.any(String),
    target: next,
  });
  respond({ botId: "bot", bindingId: "second", revision: 2, result: "replaced", replayed: false });
  respond(
    catalog([computer, verified], {
      ...bot,
      revision: 2,
      binding: { ...binding, ...next, deviceName: laptop.name, bindingId: "second", revision: 2 },
    }),
  );
  await click("确认换绑");
  expect(request.mock.calls[3]?.[0]).toBe(api + "/bindings/commit");
  expect(JSON.parse(String(request.mock.calls[3]?.[1]?.body))).toEqual({
    ...input,
    confirmationId,
  });
  expect(host.textContent).toContain("笔记本 · Codex · 轻量模型 · 高 · 只读");
});
it("uses a supported default when the new model does not accept the old effort", async () => {
  await show();
  await open();
  const option = document.querySelector<HTMLElement>('[role="option"][data-value="compact"]')!;
  await act(async () => option.click());
  expect(button("高").getAttribute("aria-pressed")).toBe("true");
  expect(button("换绑").disabled).toBe(false);
});
it.each(["m", "e"])(
  "leaves Ctrl+Shift+%s to the cloud picker while searching local models",
  async (key) => {
    await show();
    await open();
    const input = document.querySelector("input")!;
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(shortcut).toHaveBeenCalledWith({
      type: key === "m" ? "model-picker" : "thinking-level",
    });
    expect(button("换绑").disabled).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
  },
);
it.each([{ online: false }, { enabled: false }, { capabilitiesFresh: false }])(
  "refreshes an unavailable node without emitting a target %o",
  async (change) => {
    const nodes = [{ ...computer, ...change }];
    await show(nodes);
    respond(catalog(nodes, bot));
    await open();
    expect(request.mock.calls[2]?.[0]).toBe(api);
    expect(document.body.textContent).not.toContain("换绑");
    if ("capabilitiesFresh" in change) {
      respond({
        deviceId: computer.deviceId,
        probeRequestId: crypto.randomUUID(),
        unchanged: false,
        lastCapabilitiesAt: new Date().toISOString(),
        capabilitiesFresh: true,
        node: computer,
      });
      respond(catalog([computer], bot));
      await click("重新探测");
      expect(request.mock.calls[3]?.[0]).toBe(api + "/nodes/desk/probe");
      expect(host.textContent).toContain("GPT-5.4");
    } else {
      respond(catalog(nodes, bot));
      await click("刷新设备");
      expect(request.mock.calls[3]?.[0]).toBe(api);
    }
    expect(request.mock.calls.some(([url]) => String(url).includes("/bindings/"))).toBe(false);
  },
);

it("keeps full access opt-in through model changes and the composer confirmation dialog", async () => {
  const full: Computer = {
    ...computer,
    isolationVerified: false,
    agents: computer.agents.map((a) => ({
      ...a,
      fullAccessBotIds: ["bot"],
      supportedPermissionModes: ["full_access"],
      defaultPermissionMode: null,
    })),
  };
  await show([full]);
  respond(catalog([full], bot));
  await open();
  expect(button("完全访问").getAttribute("aria-pressed")).toBe("false");
  await click("完全访问");
  const compact = document.querySelector<HTMLElement>('[role="option"][data-value="compact"]')!;
  await act(async () => compact.click());
  await settle();
  expect(button("完全访问").getAttribute("aria-pressed")).toBe("false");
  await click("完全访问");
  const confirmationId = crypto.randomUUID();
  respond({
    confirmationId,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    action: "replace",
    before: binding,
    after: {
      ...target,
      modelId: "compact",
      reasoningEffort: "high",
      permissionMode: "full_access",
      deviceName: computer.name,
    },
    activeWorkCount: 0,
    blockingRuns: [],
    riskVersion: 1,
    rootAlias: "授权目录 · 0123abcd",
    fullAccessRef: "b".repeat(64),
  });
  await click("换绑");
  await click("继续");
  const commits = () => request.mock.calls.filter(([url]) => url === api + "/bindings/commit");
  expect(commits()).toHaveLength(0);
  await click("确认完全访问并换绑");
  expect(commits()).toHaveLength(1);
  expect(JSON.parse(String(commits()[0]?.[1]?.body))).toMatchObject({
    confirmationId,
    confirmFullAccess: true,
  });
});
