// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { ExternalServiceConsole } from "./ExternalServiceConsole";
import { externalService, prepareAction } from "./external-services-api";

const request = vi.fn<typeof fetch>();
const node = { nodeId: "desk", nodeName: "接待", botId: "first", botName: "接待助手" };
const clientId = "client-a";
const snapshot = {
  clientId,
  status: "published",
  version: 7,
  edition: 2,
  canaryPercent: 10,
  nodes: [node],
  turns: 95,
  tokens: 0,
  costMicros: 423,
};
const publicKey = `-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA${"A".repeat(43)}=\n-----END PUBLIC KEY-----`;
const aiOrgId = crypto.randomUUID();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset());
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
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
  await act(async () =>
    root.render(
      <QueryUserProvider value="owner">
        <SpaceRpcProvider spaceId="home">
          <ExternalServiceConsole spaceId="home" bots={[]} />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});
function field(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  const prototype =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function enter(fields: Record<string, string>) {
  for (const [name, value] of Object.entries(fields)) field(`[name="${name}"]`, value);
}
async function click(text: string) {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!button) throw Error(`Missing ${text}`);
  await act(async () => button.click());
}
function bodies() {
  return request.mock.calls.map(([url, init]) => {
    expect(url).toBe("/api/v1/torchling/org/external-services");
    expect(init).toMatchObject({
      method: "POST",
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
    });
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      "content-type": "application/json",
      "x-rakazo-space-id": "home",
    });
    return JSON.parse(String(init?.body));
  });
}
async function audit() {
  request.mockResolvedValueOnce(Response.json({ ...snapshot, lastTurnAt: "not-for-display" }));
  enter({ lookup: clientId });
  await click("查询审计");
  expect(host.textContent).toContain("接待助手");
  expect(host.textContent).not.toContain("not-for-display");
}
it("configures strict policy for dedicated skills only", async () => {
  request.mockResolvedValueOnce(Response.json({ version: 2 }));
  await click("公共 Bot 策略");
  enter({ botId: "first", skill: "custom-skill", second: "custom-skill" });
  await click("保存策略");
  expect(request).not.toHaveBeenCalled();
  enter({ second: "other", outOfScopeReply: "请联系负责同事。" });
  await click("保存策略");
  expect(bodies()).toEqual([
    {
      action: "policy",
      botId: "first",
      policy: {
        strictTaskMode: true,
        allowedTools: [],
        boundSkillIds: ["custom-skill", "other"],
        explorationCap: 1,
        cautionFloor: 5,
        verificationFloor: 5,
        outOfScopeReply: "请联系负责同事。",
      },
    },
  ]);
});
it("creates a draft with validated SPKI, routing nodes, budgets and rate caps", async () => {
  request.mockResolvedValueOnce(
    Response.json({ aiOrgId, clientId, status: "draft", version: 1, edition: null }),
  );
  await click("新建服务");
  enter({
    name: "咨询助手",
    charter: "只读查询",
    clientId,
    keyId: "key-a",
    publicKey: "invalid",
    "0-nodeId": "desk",
    "0-nodeName": "接待",
    "0-botId": "first",
    "0-botName": "接待助手",
    dailyBudgetMicros: "300",
    monthlyBudgetMicros: "600",
    perUserRpm: "40",
    concurrency: "3",
  });
  await click("创建草稿");
  expect(request).not.toHaveBeenCalled();
  enter({ publicKey });
  await click("创建草稿");
  expect(bodies()).toEqual([
    {
      action: "create",
      name: "咨询助手",
      charter: "只读查询",
      requestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
      nodes: [node],
      client: {
        clientId,
        keyId: "key-a",
        publicKey,
        canaryPercent: 0,
        dailyBudgetMicros: 300,
        monthlyBudgetMicros: 600,
        perUserRpm: 40,
        concurrency: 3,
        allowedMediaHosts: [],
        allowedToolHosts: [],
        tools: [],
        offlineNotice: "",
        retentionDays: 30,
      },
    },
  ]);
  expect(host.textContent).toContain("草稿");
});
it("pins publish, replacement and confirmed shutdown to each returned version", async () => {
  await audit();
  for (const version of [8, 9, 10])
    request.mockResolvedValueOnce(
      Response.json({
        clientId,
        aiOrgId,
        status: version === 10 ? "offline" : "published",
        edition: 3,
        version,
      }),
    );
  field("#external-percent", "35");
  await click("发布 35%");
  expect(host.textContent).toContain("v8");
  await click("补位替换");
  expect(document.body.textContent).toContain("先补位再卸任");
  enter({ botId: "next", botName: "新接待助手" });
  await click("确认补位");
  expect(host.textContent).toContain("新接待助手");
  await click("整组下线");
  expect(request).toHaveBeenCalledTimes(3);
  expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
  enter({ offlineNotice: "服务维护" });
  await click("确认整组下线");
  expect(host.textContent).toContain("503");
  expect(bodies()).toEqual([
    { action: "audit", clientId },
    { action: "publish", clientId, expectedVersion: 7, canaryPercent: 35 },
    {
      action: "replace",
      clientId,
      expectedVersion: 8,
      botId: "first",
      replacementId: "next",
      replacementName: "新接待助手",
    },
    { action: "offline", clientId, expectedVersion: 9, offlineNotice: "服务维护" },
  ]);
});
it("requires fresh audit on a version conflict and never auto-retries", async () => {
  await audit();
  request.mockResolvedValueOnce(Response.json({ code: "VERSION_CONFLICT" }, { status: 409 }));
  await click("发布 10%");
  expect(host.querySelector("#external-percent")).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});
it("blocks out-of-range or nonintegral canaries and rejects extra fields before fetch", async () => {
  const cmd = { action: "publish", clientId, expectedVersion: 1 } as const;
  for (const canaryPercent of [-1, 101, 0.5])
    await expect(externalService("home", { ...cmd, canaryPercent })).rejects.toMatchObject({
      code: "INVALID_BODY",
    });
  expect(() => prepareAction({ ...cmd, canaryPercent: 50, callbackBase: "no" })).toThrow();
  expect(prepareAction({ ...cmd, canaryPercent: 0 })).toMatchObject({ canaryPercent: 0 });
  expect(prepareAction({ ...cmd, canaryPercent: 100 })).toMatchObject({ canaryPercent: 100 });
  expect(request).not.toHaveBeenCalled();
});
