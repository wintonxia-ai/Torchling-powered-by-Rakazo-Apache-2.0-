import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendAsUser, stripClientModelOverrides } from "./thread-send.js";

const mocks = vi.hoisted(() => ({
  resolveThreadTarget: vi.fn(async () => ({
    kind: "bot" as const,
    botId: "pub-bot-1",
    threadId: "thread-1",
    spaceId: "proj-space",
  })),
}));

vi.mock("./thread-target.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./thread-target.js")>();
  return {
    ...actual,
    resolveThreadTarget: mocks.resolveThreadTarget,
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("thread send client model override lock", () => {
  it("strips client-supplied model override keys while preserving legitimate fields", () => {
    const raw = {
      botId: "bot-1",
      text: "hello",
      model: "gpt-4o",
      modelOverride: "claude-opus",
      modelId: "hacked",
      modelProvider: "openai",
      modelConnection: "conn-x",
    };
    const { sanitized, stripped } = stripClientModelOverrides(raw);
    expect(stripped).toBe(true);
    expect(sanitized).toEqual({ botId: "bot-1", text: "hello" });

    const clean = { botId: "bot-1", text: "hello" };
    expect(stripClientModelOverrides(clean)).toEqual({ sanitized: clean, stripped: false });
  });

  it("rejects client model override tampering with FORBIDDEN on public/project Bots", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org-1");
    const prisma = {
      $queryRaw: vi.fn(async () => [{ ok: false }]),
    };
    const actor: Actor = {
      userId: "user-1",
      spaceId: "proj-space",
      email: "u@example.test",
      isDeploymentOwner: false,
    };
    await expect(
      sendAsUser({ prisma } as never, actor, {
        botId: "pub-bot-1",
        text: "你好",
        model: "gpt-4o-tampered",
        modelOverride: "override-x",
      } as never),
    ).rejects.toThrow(ClientError);
    await expect(
      sendAsUser({ prisma } as never, actor, {
        botId: "pub-bot-1",
        text: "你好",
        modelOverride: "override-x",
      } as never),
    ).rejects.toMatchObject({
      kind: "FORBIDDEN",
      message: expect.stringContaining("管理员统一配置"),
    });
  });
});
