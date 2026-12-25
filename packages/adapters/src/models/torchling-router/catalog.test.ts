import type { PrismaClient } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiRecipient } from "../ai-consent.js";
import { routerVisionConnection } from "./catalog.js";
import type { Deps } from "./turn-routing.js";

const mockSelectedOrgConn = vi.fn();

vi.mock("../model-roles.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../model-roles.js")>()),
  selectedOrganizationModelConnection: (...args: unknown[]) => mockSelectedOrgConn(...args),
}));

const scope = { spaceId: "space-1", userId: "user-1", botId: "bot-1" };

afterEach(() => {
  vi.unstubAllEnvs();
  mockSelectedOrgConn.mockReset();
});

describe("routerVisionConnection", () => {
  it("prioritizes published vision models with supportsImages=true and enforces tenant+member authorization", async () => {
    const candidates = [
      {
        id: "conn-text",
        label: "DeepSeek Text",
        provider: "openai-compatible",
        modelId: "deepseek-chat",
        supportsImages: false,
      },
      {
        id: "conn-vision-unconsented",
        label: "Unconsented Vision",
        provider: "openrouter",
        modelId: "openai/gpt-4o",
        supportsImages: true,
      },
      {
        id: "conn-vision-ok",
        label: "Qwen Vision",
        provider: "openai-compatible",
        modelId: "qwen3.5-plus",
        supportsImages: true,
      },
    ];
    const allowedRecipient = aiRecipient({
      provider: "openai-compatible",
      baseUrl: "https://dashscope.example.test/v1",
      use: "model",
    });
    const db = {
      $queryRaw: vi.fn(async () => candidates),
      aiDataConsent: {
        findFirst: vi.fn(async ({ where }: { where: { recipientKey: string } }) =>
          where.recipientKey === allowedRecipient?.key
            ? { recipientKey: where.recipientKey }
            : null,
        ),
      },
    } as unknown as PrismaClient;

    mockSelectedOrgConn.mockImplementation(async (_db, _scope, connectionId: string) => {
      if (connectionId === "organization:conn-vision-unconsented") {
        return { ciphertext: "cipher-unconsented", secretId: "sec-1", supportsImages: true };
      }
      if (connectionId === "organization:conn-vision-ok") {
        return { ciphertext: "cipher-ok", secretId: "sec-2", supportsImages: true };
      }
      return { ciphertext: "cipher-text", secretId: "sec-0", supportsImages: false };
    });

    const secretStore = {
      load: vi.fn(async (_ciphertext: string, secretId: string) => {
        if (secretId === "sec-1") {
          return JSON.stringify({ kind: "api_key", key: "sk-openrouter-key" });
        }
        if (secretId === "sec-2") {
          return JSON.stringify({
            kind: "openai_compatible",
            baseUrl: "https://dashscope.example.test/v1",
            apiKey: "sk-dashscope-key",
            models: { "qwen3.5-plus": { images: true } },
          });
        }
        return JSON.stringify({
          kind: "openai_compatible",
          baseUrl: "https://dashscope.example.test/v1",
          apiKey: "sk-dashscope-key",
          models: { "deepseek-chat": { images: false } },
        });
      }),
    };

    const picked = await routerVisionConnection(db, "org-1", scope, { secretStore });
    expect(picked).toMatchObject({
      id: "conn-vision-ok",
      provider: "openai-compatible",
      modelId: "qwen3.5-plus",
      supportsImages: true,
    });
  });

  it("enforces modelProviderAllowed and returns null when no authorized vision model exists", async () => {
    vi.stubEnv("RAKAZO_MODEL_PROVIDER_ALLOWLIST", "openrouter");
    const db = {
      $queryRaw: vi.fn(async () => [
        {
          id: "conn-compat",
          label: "Blocked Compat",
          provider: "openai-compatible",
          modelId: "qwen3.5-plus",
          supportsImages: true,
        },
        {
          id: "conn-or-text",
          label: "OpenRouter Text",
          provider: "openrouter",
          modelId: "deepseek/deepseek-v4-pro",
          supportsImages: false,
        },
      ]),
    } as unknown as PrismaClient;

    mockSelectedOrgConn.mockResolvedValue({
      ciphertext: "cipher",
      secretId: "sec",
      supportsImages: false,
    });

    const picked = await routerVisionConnection(db, "org-1", scope);
    expect(picked).toBeNull();
  });

  it("excludes media-only enterprise connections and enforces authorizedModel via deps", async () => {
    const db = {
      $queryRaw: vi.fn(async () => [
        {
          id: "conn-media",
          label: "Media Slot",
          provider: "openai-compatible",
          modelId: "wan-image",
          supportsImages: true,
        },
        {
          id: "conn-chat-vision",
          label: "Chat Vision",
          provider: "openai-compatible",
          modelId: "qwen3.5-plus",
          supportsImages: true,
        },
      ]),
      aiDataConsent: {
        findFirst: vi.fn(async () => null),
      },
    } as unknown as PrismaClient;

    mockSelectedOrgConn.mockImplementation(async (_db, _scope, connectionId: string) => ({
      ciphertext: connectionId,
      secretId: connectionId,
      supportsImages: true,
    }));

    const secretStore = {
      load: vi.fn(async (_ciphertext: string, secretId: string) => {
        if (secretId === "organization:conn-media") {
          return JSON.stringify({
            kind: "openai_compatible",
            baseUrl: "https://media.example.test/v1",
            apiKey: "sk-media",
            enterprise: { mediaKind: "image" },
          });
        }
        return JSON.stringify({
          kind: "openai_compatible",
          baseUrl: "https://vision.example.test/v1",
          apiKey: "sk-vision",
        });
      }),
    };

    const deps = {
      prisma: db,
      secretStore,
      runtime: {
        describe: () => ({
          id: "live",
          contractVersion: "1",
          adapterVersion: "1",
          capabilities: { scripted: false, tools: true, streaming: true },
        }),
      },
    } as unknown as Pick<Deps, "prisma" | "secretStore" | "runtime">;

    // No aiDataConsent -> authorizedModel denies -> returns null
    expect(await routerVisionConnection(db, "org-1", scope, { deps })).toBeNull();

    // Grant consent -> skips mediaKind connection and picks chat vision connection
    (db.aiDataConsent.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
      recipientKey: "ok",
    });
    const picked = await routerVisionConnection(db, "org-1", scope, { deps });
    expect(picked?.id).toBe("conn-chat-vision");
  });

  it("discovers computer-role vision models (e.g. qwen4-35b-a3b) with organization:computer:<id> when main models are non-vision", async () => {
    const allowedRecipient = aiRecipient({
      provider: "openai-compatible",
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      use: "model",
    });
    const db = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
        const sql = strings.join("?");
        expect(sql).toContain("enterprise_role_models_with_access");
        expect(sql).not.toContain("JOIN public.organization_model_connections");
        return [
          {
            id: "cmy05vmng0000v522d0kjht86",
            label: "qwen4-35b-a3b",
            provider: "openai-compatible",
            modelId: "qwen4-35b-a3b",
            role: "computer",
            position: 0,
            supportsImages: true,
          },
          {
            id: "pool_mimo",
            label: "mimo-v2.6-flash",
            provider: "xiaomi",
            modelId: "mimo-v2.6-flash",
            role: "main",
            position: 0,
            supportsImages: false,
          },
        ];
      }),
      aiDataConsent: {
        findFirst: vi.fn(async ({ where }: { where: { recipientKey: string } }) =>
          where.recipientKey === allowedRecipient?.key
            ? { recipientKey: where.recipientKey }
            : null,
        ),
      },
    } as unknown as PrismaClient;

    mockSelectedOrgConn.mockImplementation(async (_db, _scope, connectionId: string) => {
      if (connectionId === "organization:computer:cmy05vmng0000v522d0kjht86") {
        return { ciphertext: "cipher-qwen", secretId: "sec-qwen", supportsImages: true };
      }
      return null;
    });

    const secretStore = {
      load: vi.fn(async () =>
        JSON.stringify({
          kind: "openai_compatible",
          baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
          apiKey: "sk-dashscope-test",
          enterprise: { supportsImages: true },
        }),
      ),
    };

    const picked = await routerVisionConnection(db, "org_yansheng_prod", scope, { secretStore });
    expect(picked).toMatchObject({
      id: "cmy05vmng0000v522d0kjht86",
      provider: "openai-compatible",
      modelId: "qwen4-35b-a3b",
      role: "computer",
      connectionId: "organization:computer:cmy05vmng0000v522d0kjht86",
      supportsImages: true,
    });
    expect(mockSelectedOrgConn).toHaveBeenCalledWith(
      db,
      scope,
      "organization:computer:cmy05vmng0000v522d0kjht86",
      "openai-compatible",
      "qwen4-35b-a3b",
    );
  });

  it("prefers main-role vision models ahead of computer-role vision models", async () => {
    const db = {
      $queryRaw: vi.fn(async () => [
        {
          id: "comp-1",
          label: "Computer Vision",
          provider: "openai-compatible",
          modelId: "qwen4-35b-a3b",
          role: "computer",
          position: 0,
          supportsImages: true,
        },
        {
          id: "main-1",
          label: "Main Vision",
          provider: "openai-compatible",
          modelId: "qwen4-max",
          role: "main",
          position: 0,
          supportsImages: true,
        },
      ]),
    } as unknown as PrismaClient;

    mockSelectedOrgConn.mockResolvedValue({
      ciphertext: "cipher",
      secretId: "sec",
      supportsImages: true,
    });

    const picked = await routerVisionConnection(db, "org-1", scope, { authorize: () => true });
    expect(picked).toMatchObject({
      id: "main-1",
      role: "main",
      connectionId: "organization:main-1",
    });
  });
});
