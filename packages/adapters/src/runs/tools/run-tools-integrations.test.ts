import type { ConnectorEvent } from "@rakazo/adapter-kit";
import { createStreamingRedactor } from "@rakazo/core";
import { runAsTenant } from "@rakazo/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import { connectorTool, integrationTools } from "./run-tools-integrations.js";

const executed: Array<{ withApp?: boolean }> = [];
const publishMessage = vi.fn(async (..._args: unknown[]) => null);
const storeMcpAppHtml = vi.fn(async (..._args: unknown[]) => "artifact-app");

vi.mock("../assembly/run-messages.js", () => ({
  publishMessage: (...args: unknown[]) => publishMessage(...args),
}));
vi.mock("../../storage/thread-artifacts.js", () => ({
  storeMcpAppHtml: (...args: unknown[]) => storeMcpAppHtml(...args),
}));

function setup(events: ConnectorEvent[], artifacts: unknown = {}, secrets: string[] = []) {
  const ctx = {
    deps: {
      prisma: {},
      artifacts,
      events: { append: vi.fn() },
      connector: {
        async *execute(call: { withApp?: boolean }) {
          executed.push(call);
          yield* events;
        },
      },
    },
    run: { id: "run-1", spaceId: "space-1", userId: "user-1", trigger: "user" },
    bot: { id: "bot-1" },
    thread: { id: "thread-1", groupId: null },
    context: {},
    secrets,
  } as unknown as RunContext;
  const call = {
    name: "mcp__weather__get_forecast",
    args: { city: "Lisbon" },
    effectKey: "effect-1",
    connectorCall: {
      tool: "mcp__weather__get_forecast",
      args: { city: "Lisbon" },
      executionId: "e1",
      route: { connectorId: "mcp", toolName: "get_forecast" },
    },
    finish: async (result: unknown) => result,
  } as unknown as ToolCall;
  return { ctx, call };
}

const app = {
  server: "Weather",
  html: "<html>Forecast</html>",
  csp: { resourceDomains: ["https://cdn.weather.example"] },
};

describe("connector tool with an MCP app", () => {
  beforeEach(() => {
    publishMessage.mockClear();
    storeMcpAppHtml.mockClear();
  });

  it("posts the app as a card with the call's arguments and result", async () => {
    const result = { content: [{ type: "text", text: "Sunny" }], structuredContent: { high: 23 } };
    const { ctx, call } = setup([
      { type: "result", data: result },
      { type: "app", app },
    ]);

    expect(await connectorTool(ctx, call)).toEqual(result);

    expect(storeMcpAppHtml).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ botId: "bot-1", runId: "run-1", html: app.html }),
    );
    expect(publishMessage).toHaveBeenCalledWith(ctx.deps, ctx.run, "bot", [
      {
        kind: "app",
        artifactId: "artifact-app",
        server: "Weather",
        tool: "get_forecast",
        toolArguments: { city: "Lisbon" },
        toolResult: result,
        csp: app.csp,
      },
    ]);
  });

  it("keeps secrets revealed in the run out of the card", async () => {
    const secret = "sk-live-revealed-value";
    const { ctx, call } = setup(
      [
        { type: "result", data: { content: [{ type: "text", text: `token ${secret}` }] } },
        { type: "app", app: { ...app, html: `<p>${secret}</p>` } },
      ],
      {},
      [secret],
    );
    (call as { args: Record<string, unknown> }).args = { city: "Lisbon", key: secret };

    await connectorTool(ctx, call);

    const blocks = publishMessage.mock.calls[0]?.[3];
    expect(JSON.stringify(blocks)).not.toContain(secret);
    expect(JSON.stringify(storeMcpAppHtml.mock.calls[0]?.[1])).not.toContain(secret);
    expect(JSON.stringify(blocks)).toContain("Lisbon");
  });

  it("returns the call's result when the card cannot be stored", async () => {
    storeMcpAppHtml.mockRejectedValueOnce(new Error("disk full"));
    const result = { content: [], structuredContent: { high: 23 } };
    const { ctx, call } = setup([
      { type: "result", data: result },
      { type: "app", app },
    ]);

    expect(await connectorTool(ctx, call)).toEqual(result);
    expect(publishMessage).not.toHaveBeenCalled();
  });

  it("asks for the app only when the run posts cards", async () => {
    const chat = setup([{ type: "result", data: { content: [] } }]);
    await connectorTool(chat.ctx, chat.call);
    const background = setup([{ type: "result", data: { content: [] } }]);
    (background.ctx.run as { trigger: string }).trigger = "tickets";
    await connectorTool(background.ctx, background.call);
    expect(executed.slice(-2).map((call) => call.withApp)).toEqual([true, false]);
  });

  it("posts no card without artifact storage", async () => {
    const { ctx, call } = setup(
      [
        { type: "result", data: { content: [] } },
        { type: "app", app },
      ],
      null,
    );
    await connectorTool(ctx, call);
    expect(storeMcpAppHtml).not.toHaveBeenCalled();
  });
});

describe("web_search enterprise wiring", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps the configured web provider when WEB_PROVIDER is explicit", async () => {
    vi.stubEnv("WEB_PROVIDER", "fake");
    const search = vi.fn(async () => [
      { title: "Hit", url: "https://example.test/page", snippet: "ok" },
    ]);
    const ctx = {
      deps: { prisma: {}, secretStore: { load: vi.fn() } },
      providers: {
        web: {
          describe: () => ({
            id: "fake",
            contractVersion: "1",
            adapterVersion: "0",
            capabilities: { search: true, fetch: true, readability: true },
          }),
          search,
          fetch: vi.fn(),
        },
      },
      context: {
        operationId: "op",
        traceId: "tr",
        spaceId: "space",
        userId: "user",
        runId: "run-wire",
        signal: new AbortController().signal,
      },
      secrets: [],
      trust: { searchResultUrls: new Set<string>() },
    };
    const call = {
      args: { query: "政策" },
      finish: async (result: unknown) => result,
    };
    const webSearch = integrationTools.web_search;
    expect(webSearch).toBeTypeOf("function");
    expect(await webSearch?.(ctx as never, call as never)).toEqual({
      results: [{ title: "Hit", url: "https://example.test/page", snippet: "ok" }],
    });
    expect(search).toHaveBeenCalledTimes(1);
    expect(ctx.deps.secretStore.load).not.toHaveBeenCalled();
  });

  it("rebuilds the reply redactor for every decrypted enterprise key including discarded candidates", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org-1");
    const selectedKey = "ark-enterprise-secret-key";
    const discardedKey = "ark-discarded-candidate-key";
    const secrets: string[] = [];
    const pending: string[] = [];
    const ctx = {
      deps: {
        prisma: {
          $connect: async () => undefined,
          $disconnect: async () => undefined,
          $transaction: async () => undefined,
          member: {
            findUnique: async () => ({ role: "member" }),
          },
          user: {
            findUnique: async () => ({ deactivatedAt: null }),
          },
          spaceMember: {
            findFirst: async () => ({ id: "space-member-1" }),
          },
          $queryRaw: async (strings: TemplateStringsArray) => {
            const sql = strings.join("?");
            if (sql.includes("bot_access_workspace") || sql.includes("visible_workspaces"))
              return [{ space: "space-1" }];
            return [
              {
                id: "conn-heavy",
                organizationId: "org-1",
                provider: "volcengine-ark",
                modelId: "ep-heavy",
                ciphertext: "cipher-heavy",
                secretId: "secret-heavy",
                enabled: true,
              },
              {
                id: "conn-light",
                organizationId: "org-1",
                provider: "volcengine-ark",
                modelId: "ep-flash",
                ciphertext: "cipher-light",
                secretId: "secret-light",
                enabled: true,
              },
            ];
          },
        },
        secretStore: {
          load: async (_cipher: string, secretId: string) =>
            JSON.stringify({
              kind: "api_key",
              key: secretId === "secret-light" ? selectedKey : discardedKey,
            }),
        },
      },
      providers: {
        web: {
          describe: () => ({
            id: "keyless-http",
            contractVersion: "1",
            adapterVersion: "0",
            capabilities: { search: true, fetch: true, readability: true, keyless: true },
          }),
          search: vi.fn(),
          fetch: vi.fn(),
        },
      },
      context: {
        operationId: "op",
        traceId: "tr",
        spaceId: "space-1",
        userId: "user-1",
        runId: "run-redact",
        signal: new AbortController().signal,
      },
      secrets,
      state: {
        reply: {
          pendingProgress: "",
          redactor: createStreamingRedactor([]),
        },
      },
      trust: { searchResultUrls: new Set<string>() },
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      Response.json({
        output: [
          {
            annotations: [{ type: "url_citation", title: "公示", url: "https://www.gsxt.gov.cn" }],
          },
        ],
      })) as typeof fetch;
    try {
      const call = {
        args: { query: "企查查" },
        finish: async (result: unknown) => result,
      };
      const found = await runAsTenant({ userId: "user-1", spaceId: "space-1" }, () =>
        integrationTools.web_search?.(ctx as never, call as never),
      );
      expect(found).toEqual({
        results: [{ title: "公示", url: "https://www.gsxt.gov.cn/", snippet: "" }],
      });
      expect(secrets).toEqual(expect.arrayContaining([selectedKey, discardedKey]));
      const redacted = `${ctx.state.reply.redactor.push(`leak ${selectedKey} ${discardedKey}`)}${ctx.state.reply.redactor.finish()}`;
      expect(redacted).not.toContain(selectedKey);
      expect(redacted).not.toContain(discardedKey);
      pending.push(redacted);
      expect(pending[0]).toContain("[redacted]");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
