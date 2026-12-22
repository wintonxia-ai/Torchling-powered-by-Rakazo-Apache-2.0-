import type { ModelSettings } from "@rakazo/contracts";
import { runAsTenant } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { serializeModelSecret } from "../../models/model-secret.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { resolvedModelRunFields, resolveModelKey, resolveRunModel } from "./run-model.js";

const resolved = { apiKey: "fixture-key", redact: [], callObserver: undefined, connectionId: "c" };

it("rechecks the Bot's catalog membership before opening the enterprise model for a supervisor", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  const scope = { userId: "employee", spaceId: "storage", botId: "assigned" };
  let allowed = true;
  const load = vi.fn(async () => "fixture-key");
  const deps = {
    billingEnabled: false,
    prisma: {
      bot: { findFirst: async () => null },
      deploymentSettings: { findUnique: async () => null },
      organization: { findFirst: vi.fn(async () => ({ id: "org" })) },
      $queryRaw: async (sql: TemplateStringsArray, ...params: unknown[]) => {
        const query = sql.join("?");
        if (query.includes("chat_reply_choice"))
          return [{ id: "reply_main", provider: "openai", modelId: "test", manual: false }];
        if (query.includes("SELECT torchling_governance.bot_access_workspace")) {
          expect(params).toEqual(["org", "employee", "assigned", "storage"]);
          return [{ space: allowed ? "catalog" : null }];
        }
        if (query.includes("enterprise_role_models"))
          return [{ secretId: "fixture", ciphertext: "sealed" }];
        return [];
      },
    },
    secretStore: { load },
  };
  const resolve = () =>
    runAsTenant(scope, () => resolveRunModel(deps as unknown as ExecutorDeps, scope));
  try {
    await expect(resolve()).resolves.toMatchObject({
      id: "test",
      connectionId: "organization:reply_main",
      billing: "organization",
    });
    expect(JSON.stringify(deps.prisma.organization.findFirst.mock.calls)).toContain(
      '"id":"catalog"',
    );
    allowed = false;
    await expect(resolve()).rejects.toThrow("The selected organization model is unavailable");
    expect(load).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("runs at the level the model's settings chose when the run chose none", () => {
  const withLevel = { ...resolved, reasoning: true, thinkingLevel: "max" as const };
  expect(resolvedModelRunFields(withLevel, null).thinkingLevel).toBe("max");
  expect(resolvedModelRunFields(withLevel).thinkingLevel).toBe("max");
  expect(resolvedModelRunFields(withLevel, "low").thinkingLevel).toBe("low");
  expect(resolvedModelRunFields(withLevel, "off").thinkingLevel).toBe("off");
  expect(resolvedModelRunFields(resolved, null).thinkingLevel).toBeNull();
});

it("runs a model at its own level, else at the one its connection keeps for that model", async () => {
  const credential = {
    id: "connection-fixture",
    secretId: "secret-fixture",
    provider: "openai-compatible",
    defaultModel: "served",
    thinkingLevel: "high",
  };
  const level = async (modelId: string, models?: Record<string, ModelSettings>) => {
    const secret = serializeModelSecret({
      kind: "openai_compatible",
      apiKey: "fixture-key",
      baseUrl: "https://models.example.com/v1",
      enabledModelIds: ["served", "other"],
      models,
    });
    const deps = {
      billingEnabled: false,
      prisma: {
        secret: { findFirst: async () => ({ id: credential.secretId, ciphertext: "sealed" }) },
      },
      secretStore: { load: async () => secret },
    } as unknown as ExecutorDeps;
    const key = await resolveModelKey(
      deps,
      "user",
      "space",
      credential,
      credential.provider,
      modelId,
    );
    return resolvedModelRunFields(key).thinkingLevel;
  };
  expect(await level("served")).toBe("high");
  expect(await level("other")).toBeNull();
  expect(await level("served", { served: { reasoning: true, thinkingLevel: "max" } })).toBe("max");
});
