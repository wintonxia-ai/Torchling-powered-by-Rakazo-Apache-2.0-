import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { accountRouterModels, pickerCandidate } from "./router-account-models.js";

const source = {
  id: "stored",
  provider: "deepseek",
  label: "Work",
  supportsImages: false,
  secretId: "stored-key",
  ciphertext: "sealed-fixture",
  defaultModel: "deepseek-flash",
  roles: ["deepseek-flash", "deepseek-v4-pro", "deepseek-v4-pro"],
};
const db = { $queryRaw: vi.fn(async () => [source]) } as unknown as Pick<PrismaClient, "$queryRaw">;
const secrets = { load: vi.fn(async () => JSON.stringify({ kind: "api_key", key: "test-only" })) };

describe("router choices from a saved account connection", () => {
  it("offers both the configured Pro and Flash once, with organization-scoped selection ids", async () => {
    const choices = await accountRouterModels(db, secrets, "test-org", "test-admin");
    expect(choices.map((m) => m.modelId).sort()).toEqual(["deepseek-flash", "deepseek-v4-pro"]);
    expect(new Set(choices.map((m) => m.id)).size).toBe(2);
    expect((await accountRouterModels(db, secrets, "another-org", "test-admin"))[0]?.id).not.toBe(
      choices[0]?.id,
    );
    for (const item of choices)
      expect(Object.keys(pickerCandidate(item)).sort()).toEqual([
        "connectionName",
        "id",
        "label",
        "modelId",
        "provider",
      ]);
  });
  it("does not offer a disconnected personal subscription for the enterprise", async () => {
    expect(
      await accountRouterModels(
        db,
        { load: async () => JSON.stringify({ kind: "oauth", reconnectRequired: true }) },
        "test-org",
        "test-admin",
      ),
    ).toEqual([]);
  });
});
