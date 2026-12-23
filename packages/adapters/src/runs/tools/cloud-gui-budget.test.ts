import { describe, expect, it, vi } from "vitest";
import {
  cloudGuiLimits,
  guiRootTask,
  memoryGuiBudget,
  postgresGuiBudget,
} from "./cloud-gui-budget.js";
import { computerTools, pageBrowserTool } from "./run-tools-computer.js";

const charge = {
  orgId: "org",
  rootTaskId: "root",
  executionId: "call",
  screenshots: 1,
  actions: 2,
};
const root = { id: "r", taskId: "root", delegatedFromRunId: null, retryOfRunId: null };
const child = { ...root, id: "child", taskId: "child-task", delegatedFromRunId: "r" };
const click = { kind: "click", x: 1, y: 1, double: true };
describe("root GUI usage", () => {
  it("admits only 30 observations and 60 expanded actions across concurrent requests", async () => {
    const store = memoryGuiBudget(cloudGuiLimits({}));
    const results = await Promise.all(
      Array.from({ length: 36 }, (_, i) => store.reserve({ ...charge, executionId: String(i) })),
    );
    expect(results.filter((r) => r === "reserved")).toHaveLength(30);
    expect(results.filter((r) => r === "limit")).toHaveLength(6);
    expect(await store.reserve({ ...charge, executionId: "0" })).toBe("duplicate");
    expect(await store.reserve({ ...charge, orgId: "other" })).toBe("reserved");
    expect(await store.reserve({ ...charge, rootTaskId: "other" })).toBe("reserved");
  });
  it("rejects the complete batch on either ceiling without consuming the other", async () => {
    const store = memoryGuiBudget({ maxScreenshots: 1, maxActions: 3 });
    expect(await store.reserve({ ...charge, actions: 4 })).toBe("limit");
    expect(await store.reserve(charge)).toBe("reserved");
    expect(await store.reserve({ ...charge, executionId: "2", actions: 1 })).toBe("limit");
    expect(await store.reserve({ ...charge, executionId: "3", actions: 1, screenshots: 0 })).toBe(
      "reserved",
    );
    await expect(store.reserve({ ...charge, actions: -1 })).rejects.toThrow();
    await expect(store.reserve({ ...charge, rootTaskId: "@gui-exec:123" })).rejects.toThrow();
  });
  it("keeps overrides bounded and fails closed on invalid limits", () => {
    expect(
      cloudGuiLimits({
        RAKAZO_CLOUD_GUI_MAX_SCREENSHOTS: "5",
        RAKAZO_CLOUD_GUI_MAX_ACTIONS: "999999",
      }),
    ).toEqual({ maxScreenshots: 5, maxActions: 60 });
    expect(() => cloudGuiLimits({ RAKAZO_CLOUD_GUI_MAX_ACTIONS: "-1" })).toThrow();
  });
  it("follows delegated runs and retries and refuses missing or cyclic lineage", async () => {
    const retry = { ...root, id: "retry", taskId: "new", retryOfRunId: "child" };
    const parent = async (id: string) => [root, child].find((r) => r.id === id) ?? null;
    expect(await guiRootTask(retry, parent)).toBe("root");
    expect(await guiRootTask(root, parent)).toBe("root");
    await expect(guiRootTask(child, async () => null)).rejects.toThrow();
    await expect(
      guiRootTask(child, async () => ({ ...root, delegatedFromRunId: "child" })),
    ).rejects.toThrow();
  });
  it("binds identifiers, reuses the receipt on restart and distrusts missing SQL results", async () => {
    const query = vi.fn(async (_sql: string, ..._args: unknown[]) => [
      { decision: "reserved" as const },
    ]);
    const request = { ...charge, executionId: "untrusted-id" };
    for (let i = 0; i < 2; i++) await postgresGuiBudget(query).reserve(request);
    expect(query.mock.calls[0]).toEqual(query.mock.calls[1]);
    expect(JSON.stringify(query.mock.calls[0])).not.toContain("untrusted-id");
    expect(query.mock.calls[0]?.[1]).toEqual([
      "org",
      "root",
      expect.stringMatching(/^@gui-exec:[0-9a-f]{64}$/),
      1,
      2,
      30,
      60,
    ]);
    await expect(postgresGuiBudget(async () => []).reserve(request)).rejects.toThrow();
  });
});

function fixture(kind = "docker") {
  const query = vi.fn(async (..._values: unknown[]) => [{ decision: "limit" }]);
  const tx = { $executeRaw: async () => {}, $queryRaw: async () => {}, $queryRawUnsafe: query };
  const prisma = {
    taughtSkill: { findFirst: async () => null },
    computer: { findUnique: async () => null },
    space: { findUniqueOrThrow: vi.fn(async () => ({ organizationId: "org" })) },
    run: { findFirst: vi.fn(async () => root) },
    $transaction: (work: (t: typeof tx) => Promise<unknown>) => work(tx),
  };
  const get = vi.fn(async () => ({ kind }));
  const act = vi.fn(async () => ({ completed: 2 }));
  const ctx = {
    run: {
      ...child,
      spaceId: "s",
      userId: "u",
      botId: "bot",
      trigger: "user",
      modelId: "alternate",
    },
    context: { signal: new AbortController().signal },
    deps: { prisma, sandbox: { act } },
    state: { screen: { turn: { mustLook: false }, unchangedVisualStreak: { count: 0 } } },
    computer: { kind, stored: { id: "c" }, checkpoint: { markDirty: vi.fn() }, get },
  };
  const call = (name: string, args: Record<string, unknown>) => {
    const handler = name.startsWith("browser_") ? pageBrowserTool : computerTools[name]!;
    return handler(
      ctx as never,
      { name, args, executionId: "same", finish: async (result: unknown) => result } as never,
    );
  };
  return { call, get, query, act, prisma };
}

describe("cloud GUI dispatch", () => {
  it.each([
    ["computer_observe", {}, 1, 0],
    ["computer_act", { actions: [click, { kind: "wait" }] }, 1, 3],
    ["computer_act", { actions: [click], observe: false }, 0, 2],
    ["browser_navigate", { url: "https://example.test" }, 1, 1],
    ["browser_snapshot", {}, 1, 0],
    [
      "browser_act",
      {
        actions: [
          { kind: "click", ref: "e1" },
          { kind: "click", ref: "e2" },
        ],
      },
      1,
      2,
    ],
    ["open_path", {}, 1, 1],
    ["launch_app", {}, 1, 1],
  ] as const)(
    "precharges %s and refuses before provisioning",
    async (name, args, shots, actions) => {
      const f = fixture();
      expect(await f.call(name, args)).toMatchObject({ error: expect.stringContaining("接管") });
      expect(f.query.mock.calls[0]?.slice(1)).toEqual([
        "org",
        "root",
        expect.any(String),
        shots,
        actions,
        30,
        60,
      ]);
      expect(f.get).not.toHaveBeenCalled();
    },
  );
  it("dispatches once and blocks duplicate delivery and database errors", async () => {
    const f = fixture();
    f.query
      .mockResolvedValueOnce([{ decision: "reserved" }])
      .mockResolvedValueOnce([{ decision: "duplicate" }])
      .mockRejectedValueOnce(new Error("offline"));
    const press = () => f.call("computer_act", { actions: [click], observe: false });
    expect(await press()).toEqual({ ok: true, completed: 2 });
    expect(await press()).toMatchObject({ error: expect.stringContaining("重复") });
    expect(await press()).toMatchObject({ error: expect.stringContaining("接管") });
    expect(f.act).toHaveBeenCalledOnce();
    expect(f.query.mock.invocationCallOrder[0]).toBeLessThan(f.get.mock.invocationCallOrder[0]!);
  });
  it("leaves the user's desktop outside cloud accounting", async () => {
    const f = fixture("desktop");
    await f.call("computer_act", { actions: [click], observe: false });
    expect(f.act).toHaveBeenCalledOnce();
    expect(f.prisma.space.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(f.query).not.toHaveBeenCalled();
  });
});
