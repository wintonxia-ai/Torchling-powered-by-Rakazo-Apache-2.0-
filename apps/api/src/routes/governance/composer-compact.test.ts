import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";
import { mountComposer } from "./composer-and-grok-permissions.js";

const { dispatch, save } = vi.hoisted(() => ({ dispatch: vi.fn(), save: vi.fn() }));
vi.mock("@rakazo/db", () => ({
  companyWorkspaceOrg: () => "org",
  runAsTenant: (_s: unknown, fn: () => unknown) => fn(),
  recordUsage: vi.fn(),
  boundTorchSkills: vi.fn(),
}));
vi.mock("@rakazo/adapters", () => ({ runTorchlingTurn: dispatch }));
vi.mock("../torchling-workbench/index.js", () => ({ reply: vi.fn() }));
vi.mock("./terminal-review.js", () => ({ reviewDetails: vi.fn() }));
vi.mock("./composer-context.js", () => ({
  contextStatus: async (...args: unknown[]) => {
    const infer = args[6] as (history: string, instructions: string) => Promise<string>;
    const text = await infer("仅本会话的历史", "总结");
    save(text);
    return { after: { compactionSource: "manual" } };
  },
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

async function compact(mode = "native") {
  vi.stubEnv("AGENT_RUNTIME", "pi");
  const app = new Hono();
  const actor = { userId: "alice", spaceId: "space" };
  let revoked = false;
  const session = async () =>
    revoked || mode === "revoked" ? null : { sessionId: "session", actor };
  const pool = {
    query: async (sql: string, params: string[]) => {
      if (!sql.includes("composer_command")) return { rowCount: 1 };
      const data =
        JSON.parse(params[3]!).action === "resolve"
          ? { botId: "bot", channel: mode === "supervision" ? "supervision" : "thread" }
          : {
              spaceId: "space",
              storage: mode === "other-storage" ? "other" : "space",
              canEdit: false,
            };
      return { rows: [{ data }] };
    },
  };
  const owner = vi.fn(async () => (mode === "other-owner" ? null : { id: "thread" }));
  const prisma = {
    thread: { findFirst: owner },
    message: { findFirst: async () => ({ id: "source" }) },
  };
  const execute = vi.fn(async function* () {
    if (mode === "revoke-during-model") revoked = true;
    yield { type: "done", text: "交付资料待复核" };
  });
  const deps = {
    secretStore: {},
    resolveModel: async () => ({ id: "model" }),
    runtime: { run: execute, describe: () => ({ capabilities: { scripted: false } }) },
  };
  dispatch.mockImplementation(({ runtime }, _scope, request, _prompt, ctx) =>
    runtime.run({ ...request, tools: mode === "tools" ? [{}] : [] }, ctx),
  );
  type Params = Parameters<typeof mountComposer>;
  mountComposer(
    app,
    pool as unknown as Params[1],
    mode === "other-org" ? "other" : "org",
    prisma as unknown as Params[3],
    session,
    deps as unknown as Params[5],
  );
  const response = await app.request("/api/v1/torchling/conversations/thread/compact", {
    method: "POST",
    headers: { "x-rakazo-space-id": mode === "cross" ? "foreign" : "space" },
    body: "{}",
  });
  return { response, execute, owner };
}

it("binds manual compaction to the current native thread, bot, tenant and source message", async () => {
  const { response, execute, owner } = await compact();
  expect(response.status).toBe(200);
  expect(owner).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        id: "thread",
        userId: "alice",
        botId: "bot",
        spaceId: "space",
        space: expect.objectContaining({
          organizationId: "org",
          memberships: { some: { userId: "alice", organizationId: "org" } },
        }),
      }),
    }),
  );
  const [, scope, request] = dispatch.mock.calls[0]!;
  expect(scope).toMatchObject({
    userId: "alice",
    spaceId: "space",
    botId: "bot",
    messageRef: "source",
    skillCase: true,
    directModel: true,
  });
  expect(scope).not.toHaveProperty("supervision");
  expect(request).toMatchObject({ threadId: "thread", tools: [], history: [] });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith("交付资料待复核");
});
it.each(["revoked", "supervision", "cross", "other-owner", "other-org", "other-storage", "tools"])(
  "denies %s before the model or summary write",
  async (mode) => {
    const { response, execute } = await compact(mode);
    expect(response.status).toBe(403);
    expect(execute).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  },
);
it("discards the summary after mid-flight revocation", async () => {
  const { response, execute } = await compact("revoke-during-model");
  expect(response.status).toBe(403);
  expect(execute).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
});
