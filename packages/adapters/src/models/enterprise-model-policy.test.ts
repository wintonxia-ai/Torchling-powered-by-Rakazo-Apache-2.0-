import type { AgentRunModel } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { decideEnterpriseScreen } from "./enterprise-model-policy.js";
import { connectionModelSettings } from "./model-settings.js";

const main: AgentRunModel = {
  provider: "openai",
  id: "gpt-4o",
  connectionId: `organization:reply_${"a".repeat(64)}`,
  apiKey: "fixture",
  acceptsImages: true,
  billing: "organization",
};
const primary = {
  role: "main",
  credentialId: main.connectionId!,
  provider: main.provider,
  modelId: main.id,
  supportsImages: true,
  thinkingLevel: null,
} as const;
const dedicated = {
  ...primary,
  role: "computer",
  credentialId: "organization:computer:special",
} as const;
const resolve = async (provider: string, id: string, connectionId: string) => ({
  ...main,
  provider,
  id,
  connectionId,
});
const allow = async () => true;
describe("enterprise screen decisions", () => {
  it("uses a dedicated grant even with a text-only chat model", async () => {
    expect(
      await decideEnterpriseScreen(
        { ...main, acceptsImages: false },
        async () => dedicated,
        resolve,
        allow,
      ),
    ).toMatchObject({ graphical: true, computerModel: { connectionId: dedicated.credentialId } });
  });
  it("reuses only the exact default identity", async () => {
    const choice = await decideEnterpriseScreen(main, async () => primary, resolve, allow);
    expect(choice).toEqual({ graphical: true, target: main });
  });
  it("pins the authorized default when chat has temporarily switched accounts", async () => {
    const other = { ...main, connectionId: `organization:reply_${"b".repeat(64)}` };
    const authorize = vi.fn(allow);
    const choice = await decideEnterpriseScreen(other, async () => primary, resolve, authorize);
    expect(choice).toMatchObject({ graphical: true, computerModel: main });
    expect(authorize).toHaveBeenCalledWith(main);
  });
  it("hides the GUI before resolving a text-only or disabled role", async () => {
    const load = vi.fn(resolve);
    for (const choice of [
      null,
      { ...primary, supportsImages: false },
      { ...dedicated, credentialId: "organization:approval:a" },
    ]) {
      expect(await decideEnterpriseScreen(main, async () => choice, load, allow)).toEqual({
        graphical: false,
      });
    }
    expect(load).not.toHaveBeenCalled();
  });
  it("never retries a failed dedicated grant on main", async () => {
    const read = vi.fn(async () => dedicated);
    const load = vi.fn(async () => {
      throw Error("revoked");
    });
    expect(await decideEnterpriseScreen(main, read, load, allow)).toEqual({ graphical: false });
    expect(read).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("rejects missing consent for the actual screen recipient", async () => {
    expect(
      await decideEnterpriseScreen(
        main,
        async () => dedicated,
        resolve,
        async () => false,
      ),
    ).toEqual({ graphical: false });
  });
  it.each([
    { apiKey: " " },
    { connectionId: "personal" },
    { acceptsImages: false },
    { billing: "api_key" as const },
  ])("refuses invalid material %o", async (patch) => {
    expect(
      await decideEnterpriseScreen(
        main,
        async () => dedicated,
        async (provider, id, connection) => ({
          ...(await resolve(provider, id, connection)),
          ...patch,
        }),
        allow,
      ),
    ).toEqual({ graphical: false });
  });
  it("does not trust an image claim for a runtime text model", async () => {
    const text = { ...dedicated, provider: "openrouter", modelId: "deepseek/deepseek-v4-pro" };
    expect(await decideEnterpriseScreen(main, async () => text, resolve, allow)).toEqual({
      graphical: false,
    });
  });
  it("honors an explicit false over a compatible public endpoint and per-model defaults", () => {
    const secret = {
      kind: "openai_compatible",
      baseUrl: "https://example.test/v1",
      models: { vision: { images: true } },
    } as const;
    expect(
      connectionModelSettings(
        { ...secret, visionModelIds: ["vision"] },
        "openai-compatible",
        "vision",
        { enterprise: true, defaultModel: "vision", supportsImages: false },
      ).images,
    ).toBe(false);
  });
});
