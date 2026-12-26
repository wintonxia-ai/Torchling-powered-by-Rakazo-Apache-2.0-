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
const enterpriseBot = {
  botId: "first",
  name: "接待助手",
  botScope: "enterprise_public",
  boundSkills: ["custom-skill"],
  hasPolicy: true,
};
const projectBot = {
  botId: "nx-copilot",
  name: "NexusOne 企业空间综合副驾",
  botScope: "project_public",
  projectSpaceId: "space-nx",
  projectSpaceName: "NexusOne 项目空间",
  custodianUserId: "owner",
  externalPublishAuthorized: false,
  hasPolicy: false,
  boundSkills: ["nx-enterprise-copilot-skill"],
  version: 3,
};
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
let uid = "owner";
let catalog: unknown = { bots: [] };
let listed: unknown = { services: [] };

function jsonBody(init?: RequestInit) {
  return JSON.parse(String(init?.body));
}
async function renderConsole() {
  await act(async () =>
    root.render(
      <QueryUserProvider value={uid}>
        <SpaceRpcProvider spaceId="home">
          <ExternalServiceConsole
            spaceId="home"
            fallbackBots={[{ id: "legacy", name: "旧公共助手", projectId: "p1" } as never]}
            people={[{ id: "member-2", name: "林清" }]}
          />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}
async function remountConsole() {
  await act(async () => root.unmount());
  root = createQueryRoot(host);
  request.mockClear();
  await renderConsole();
}
beforeEach(async () => {
  uid = "owner";
  catalog = { bots: [] };
  listed = { services: [] };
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
  request.mockImplementation(async (_url, init) => {
    const body = jsonBody(init);
    if (body.action === "candidates") return Response.json(catalog);
    if (body.action === "list") return Response.json(listed);
    return Response.json({ code: "SERVICE_UNAVAILABLE" }, { status: 503 });
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
  await renderConsole();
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
function mutations() {
  return bodies().filter((body) => body.action !== "candidates" && body.action !== "list");
}
async function audit() {
  request.mockImplementationOnce(async () =>
    Response.json({ ...snapshot, lastTurnAt: "not-for-display" }),
  );
  enter({ lookup: clientId });
  await click("查询审计");
  expect(host.textContent).toContain("接待助手");
  expect(host.textContent).not.toContain("not-for-display");
}
it("configures strict policy for dedicated skills only", async () => {
  await click("公共 Bot 策略");
  enter({ botId: "first", skill: "custom-skill", second: "custom-skill" });
  await click("保存策略");
  expect(mutations()).toEqual([]);
  enter({ second: "other", outOfScopeReply: "请联系负责同事。" });
  request.mockImplementationOnce(async () => Response.json({ version: 2 }));
  await click("保存策略");
  expect(mutations()).toEqual([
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
  expect(mutations()).toEqual([]);
  enter({ publicKey });
  request.mockImplementationOnce(async () =>
    Response.json({ aiOrgId, clientId, status: "draft", version: 1, edition: null }),
  );
  await click("创建草稿");
  expect(mutations()).toEqual([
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
  request.mockImplementationOnce(async () =>
    Response.json({
      clientId,
      aiOrgId,
      status: "published",
      edition: 3,
      version: 8,
    }),
  );
  field("#external-percent", "35");
  await click("发布 35%");
  expect(host.textContent).toContain("v8");
  await click("补位替换");
  expect(document.body.textContent).toContain("先补位再卸任");
  enter({ botId: "next", botName: "新接待助手" });
  request.mockImplementationOnce(async () =>
    Response.json({
      clientId,
      aiOrgId,
      status: "published",
      edition: 3,
      version: 9,
    }),
  );
  await click("确认补位");
  expect(host.textContent).toContain("新接待助手");
  await click("整组下线");
  expect(mutations()).toHaveLength(3);
  expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
  enter({ offlineNotice: "服务维护" });
  request.mockImplementationOnce(async () =>
    Response.json({
      clientId,
      aiOrgId,
      status: "offline",
      edition: 3,
      version: 10,
    }),
  );
  await click("确认整组下线");
  expect(host.textContent).toContain("503");
  expect(mutations()).toEqual([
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
  request.mockImplementationOnce(async () =>
    Response.json({ code: "VERSION_CONFLICT" }, { status: 409 }),
  );
  await click("发布 10%");
  expect(host.querySelector("#external-percent")).toBeNull();
  expect(mutations()).toHaveLength(2);
});
it("blocks out-of-range or nonintegral canaries and rejects extra fields before fetch", async () => {
  const cmd = { action: "publish", clientId, expectedVersion: 1 } as const;
  const before = request.mock.calls.length;
  for (const canaryPercent of [-1, 101, 0.5])
    await expect(externalService("home", { ...cmd, canaryPercent })).rejects.toMatchObject({
      code: "INVALID_BODY",
    });
  expect(() => prepareAction({ ...cmd, canaryPercent: 50, callbackBase: "no" })).toThrow();
  expect(prepareAction({ ...cmd, canaryPercent: 0 })).toMatchObject({ canaryPercent: 0 });
  expect(prepareAction({ ...cmd, canaryPercent: 100 })).toMatchObject({ canaryPercent: 100 });
  expect(request.mock.calls.length).toBe(before);
});
it("loads enterprise and project public candidate bots without mixing catalogs", async () => {
  catalog = {
    enterprisePublic: [enterpriseBot],
    projectPublic: [projectBot],
  };
  listed = {
    services: [{ clientId, name: "咨询助手", status: "draft", version: 1, edition: null }],
  };
  await remountConsole();
  const enterprise = host.querySelector('[aria-label="企业公共 Bot"]');
  const project = host.querySelector('[aria-label="项目公共 Bot 授权"]');
  expect(enterprise?.textContent).toContain("[企业公共] 接待助手");
  expect(enterprise?.textContent).not.toContain("NexusOne");
  expect(project?.textContent).toContain("NexusOne 企业空间综合副驾");
  expect(project?.textContent).toContain("NexusOne 项目空间");
  expect(project?.textContent).toContain("未授权对外发布");
  expect(host.textContent).toContain("咨询助手");
  expect(host.textContent).not.toContain("旧公共助手");
});
it("authorizes and revokes project bot external publishing in place", async () => {
  catalog = { bots: [{ ...projectBot, externalPublishAuthorized: false, version: 3 }] };
  await remountConsole();
  catalog = { bots: [{ ...projectBot, externalPublishAuthorized: true, version: 4 }] };
  request.mockImplementationOnce(async () => Response.json({ version: 4 }));
  await click("授权对外发布");
  expect(mutations()).toEqual([
    { action: "authorizeProjectBot", botId: "nx-copilot", authorized: true, expectedVersion: 3 },
  ]);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  request.mockImplementationOnce(async () => Response.json({ version: 5 }));
  await click("撤销授权");
  expect(mutations().at(-1)).toEqual({
    action: "authorizeProjectBot",
    botId: "nx-copilot",
    authorized: false,
    expectedVersion: 4,
  });
});
it("configures policy and creates a service for an authorized project bot", async () => {
  catalog = {
    bots: [
      enterpriseBot,
      { ...projectBot, externalPublishAuthorized: true, hasPolicy: true, version: 4 },
    ],
  };
  await remountConsole();
  await click("公共 Bot 策略");
  expect(document.body.textContent).toContain("已授权对外服务 Bot");
  expect(document.querySelector("#\\-pick")).not.toBeNull();
  enter({ botId: "nx-copilot", skill: "nx-enterprise-copilot-skill" });
  request.mockImplementationOnce(async () => Response.json({ version: 1 }));
  await click("保存策略");
  await click("新建服务");
  enter({
    name: "综合服务",
    charter: "只读查询",
    clientId: "nx-enterprise-v2",
    keyId: "nx-enterprise-v2-k1",
    publicKey,
    "0-nodeId": "lead",
    "0-nodeName": "综合",
    "0-botId": "nx-copilot",
    "0-botName": "NexusOne 企业空间综合副驾",
    dailyBudgetMicros: "300",
    monthlyBudgetMicros: "600",
  });
  request.mockImplementationOnce(async () =>
    Response.json({
      aiOrgId,
      clientId: "nx-enterprise-v2",
      status: "draft",
      version: 1,
      edition: null,
    }),
  );
  await click("创建草稿");
  expect(mutations().map((body) => body.action)).toEqual(["policy", "create"]);
  expect(mutations()[0]).toMatchObject({ action: "policy", botId: "nx-copilot" });
  expect(mutations()[1]).toMatchObject({
    action: "create",
    nodes: [{ botId: "nx-copilot" }],
  });
});
it("reassigns a project bot custodian with expectedVersion", async () => {
  catalog = { bots: [{ ...projectBot, version: 3 }] };
  await remountConsole();
  field('[name="custodian-nx-copilot"]', "member-2");
  request.mockImplementationOnce(async () => Response.json({ version: 4 }));
  await click("重指负责人");
  expect(mutations()).toEqual([
    {
      action: "reassignCustodian",
      botId: "nx-copilot",
      custodianUserId: "member-2",
      expectedVersion: 3,
    },
  ]);
});
it("shows duty conflicts without retrying authorize or reassign", async () => {
  catalog = { bots: [{ ...projectBot, externalPublishAuthorized: true, version: 3 }] };
  await remountConsole();
  request.mockImplementationOnce(async () =>
    Response.json({ code: "EXTERNAL_DUTY_ACTIVE" }, { status: 409 }),
  );
  await click("撤销授权");
  const afterDuty = request.mock.calls.length;
  await act(async () => {
    await Promise.resolve();
  });
  expect(request.mock.calls.length).toBe(afterDuty);
  field('[name="custodian-nx-copilot"]', "member-2");
  request.mockImplementationOnce(async () =>
    Response.json({ code: "VERSION_CONFLICT" }, { status: 409 }),
  );
  await click("重指负责人");
  const afterConflict = request.mock.calls.length;
  await act(async () => {
    await Promise.resolve();
  });
  expect(request.mock.calls.length).toBe(afterConflict);
});
it("clears console state on 403 and when the signed-in user changes", async () => {
  catalog = { enterprisePublic: [enterpriseBot], projectPublic: [projectBot] };
  await remountConsole();
  expect(host.textContent).toContain("接待助手");
  request.mockImplementationOnce(async () => Response.json({ code: "FORBIDDEN" }, { status: 403 }));
  await click("公共 Bot 策略");
  enter({ botId: "first", skill: "custom-skill" });
  await click("保存策略");
  expect(host.textContent).toContain("已清除本地缓存");
  expect(host.textContent).not.toContain("接待助手");
  catalog = { bots: [{ ...enterpriseBot, botId: "other", name: "另一助手" }] };
  uid = "next-owner";
  await renderConsole();
  expect(host.textContent).toContain("另一助手");
  expect(host.textContent).not.toContain("接待助手");
});
it("falls back to enterprise public bots when the new candidate API is absent", async () => {
  request.mockImplementation(async () => Response.json({ code: "INVALID_BODY" }, { status: 400 }));
  await act(async () => root.unmount());
  root = createQueryRoot(host);
  await act(async () =>
    root.render(
      <QueryUserProvider value="owner">
        <SpaceRpcProvider spaceId="home">
          <ExternalServiceConsole
            spaceId="home"
            bots={[
              { id: "legacy", name: "在岗公共助手" },
              { id: "proj", name: "项目助手", projectId: "p1" },
            ]}
          />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  const enterprise = host.querySelector('[aria-label="企业公共 Bot"]');
  expect(enterprise?.textContent).toContain("在岗公共助手");
  expect(enterprise?.textContent).not.toContain("项目助手");
});
it("keeps an open dialog and unsaved form when fallbackBots is a new array", async () => {
  catalog = { bots: [enterpriseBot] };
  await remountConsole();
  await click("公共 Bot 策略");
  enter({ botId: "first", skill: "custom-skill" });
  expect(document.querySelector('[name="botId"]')).not.toBeNull();
  expect(document.querySelector<HTMLInputElement>('[name="skill"]')?.value).toBe("custom-skill");
  await act(async () =>
    root.render(
      <QueryUserProvider value={uid}>
        <SpaceRpcProvider spaceId="home">
          <ExternalServiceConsole
            spaceId="home"
            fallbackBots={[{ id: "legacy-next", name: "另一批回退助手" }]}
            people={[{ id: "member-2", name: "林清" }]}
          />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(document.body.textContent).toContain("保存策略");
  expect(document.querySelector<HTMLInputElement>('[name="botId"]')?.value).toBe("first");
  expect(document.querySelector<HTMLInputElement>('[name="skill"]')?.value).toBe("custom-skill");
});
it("clears console state on 401 without falling back to fallbackBots", async () => {
  request.mockImplementation(async () => Response.json({ code: "UNAUTHORIZED" }, { status: 401 }));
  await act(async () => root.unmount());
  root = createQueryRoot(host);
  await act(async () =>
    root.render(
      <QueryUserProvider value="owner">
        <SpaceRpcProvider spaceId="home">
          <ExternalServiceConsole
            spaceId="home"
            fallbackBots={[{ id: "legacy", name: "在岗公共助手" }]}
          />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(host.textContent).toContain("已清除本地缓存");
  expect(host.textContent).not.toContain("在岗公共助手");
});
