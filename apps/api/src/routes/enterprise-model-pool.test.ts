import {
  authorizedEnterpriseMedia,
  ENTERPRISE_MEDIA_SLOTS,
  enterpriseOptions,
  enterprisePresets,
  parseModelSecret,
  serializeModelSecret,
} from "@rakazo/adapters";
import { appContract } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import { createModelConnector } from "../models/model-credentials.js";
import type { RouterContext } from "./context.js";

const schema = appContract.models.organizationConnections.managePool["~orpc"].inputSchema!;
const connection = {
  provider: "openai-compatible",
  label: "视觉",
  baseUrl: "https://example.test/v1",
  apiKey: "fixture-key",
  supportsImages: false,
};
const create = (modelId: string) =>
  schema.safeParse({ action: "create", revision: 0, connection: { ...connection, modelId } });
describe("enterprise model administration", () => {
  it("keeps a short label independent of the full case-sensitive ID", () => {
    const id = `Tenant/ep-MyModel:${"X".repeat(494)}`;
    expect(id.length).toBe(512);
    expect(create(id).data).toMatchObject({
      connection: { modelId: id, label: "视觉", supportsImages: false },
    });
    expect(create("ep-ABC123").success).toBe(true);
    expect(create(`${id}X`).success).toBe(false);
    expect(
      schema.safeParse({
        action: "create",
        revision: 0,
        connection: { ...connection, label: "x".repeat(81), modelId: id },
      }).success,
    ).toBe(false);
  });
  it.each([
    "../ep",
    "ep/../x",
    "https://example.test",
    "X%2fY",
    "ep?path",
    "ep\n",
    "/abs",
    "a\\b",
    "a//b",
  ])("rejects unsafe identifiers %j", (id) => {
    expect(create(id).success).toBe(false);
  });
  it("refuses out-of-range or fractional micro-yuan budgets", () => {
    for (const monthlyBudgetCny of [-1, 0.0000001, Infinity])
      expect(schema.safeParse({ action: "budget", revision: 0, monthlyBudgetCny }).success).toBe(
        false,
      );
    expect(
      schema.safeParse({ action: "budget", revision: 0, monthlyBudgetCny: 0.000001 }).success,
    ).toBe(true);
  });
  it("requires an explicit administrator grant for premium SKUs including opaque endpoints", () => {
    const spec = { provider: "volcengine-ark", modelId: "ep-Test", sku: "doubao-seedance-2.6" };
    expect(() => enterpriseOptions(spec, "admin", "1")).toThrow(/解锁/);
    expect(() =>
      enterpriseOptions(
        { ...spec, modelId: spec.sku, sku: "doubao-seedance-2.6-flash" },
        "admin",
        "1",
      ),
    ).toThrow();
    const info = enterpriseOptions({ ...spec, premiumEnabled: true }, "admin", "1");
    expect(info.premiumEnabledBy).toBe("admin");
    expect(authorizedEnterpriseMedia(spec.provider, spec.modelId, info)).toBe("video");
    expect(
      authorizedEnterpriseMedia(spec.provider, spec.modelId, {
        ...info,
        premiumEnabledBy: undefined,
      }),
    ).toBeUndefined();
  });
  it("checks official origins, declared purpose and price units", () => {
    const preset = enterprisePresets.find((p) => p.modelId === "qwen4-35b-a3b")!;
    expect(
      enterpriseOptions({ ...preset, supportsImages: false }, "admin", "1").supportsImages,
    ).toBe(false);
    expect(() =>
      enterpriseOptions({ ...preset, baseUrl: "https://example.test" }, "admin", "1"),
    ).toThrow();
    const video = { provider: "dashscope", modelId: "happywan" };
    expect(() => enterpriseOptions({ ...video, mediaKind: "image" }, "admin", "1")).toThrow();
    expect(() =>
      enterpriseOptions({ ...video, priceCny: { perImage: 1 } }, "admin", "1"),
    ).toThrow();
    expect(ENTERPRISE_MEDIA_SLOTS).toEqual({ image: 0, video: 1 });
    expect(Object.isFrozen(ENTERPRISE_MEDIA_SLOTS)).toBe(true);
  });
  it("saves custom video pricing in the key without a text completion check", async () => {
    const modelConnectionCheck = vi.fn();
    const args = { provider: "dashscope", modelId: "happywan", priceCny: { perSecond: 0.6 } };
    const info = enterpriseOptions(args, "admin", "5");
    const connector = createModelConnector(
      {
        env: {},
        modelConnectionCheck,
        modelConnectionFetch: vi.fn(async () => Response.json({})),
      } as unknown as RouterContext["deps"],
      {} as RouterContext["codexCatalog"],
    );
    const result = await connector.verifyModelConnection(
      { userId: "admin", spaceId: "space" } as Parameters<
        typeof connector.verifyModelConnection
      >[0],
      { ...args, apiKey: "fixture-key", credentialId: null },
      undefined,
      info,
    );
    expect(modelConnectionCheck).not.toHaveBeenCalled();
    expect(
      parseModelSecret(serializeModelSecret(parseModelSecret(result.plaintext))),
    ).toMatchObject({
      kind: "api_key",
      enterprise: { mediaKind: "video", priceCny: args.priceCny, priceVersion: "5" },
    });
  });
});
