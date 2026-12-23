import * as db from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyModelServesAgents } from "../models/model-connect-check.js";
import { MODEL_CONNECT_CHECK_CONTEXT } from "../models/model-connect-check.prompt.js";
import { serializeModelSecret } from "../models/model-secret.js";
import { enterpriseInputTokenBound } from "../runtime/pi/usage/pi-usage.js";
import { FakeMediaGenerationProvider } from "./media-generation-provider.js";
import type { MediaSource, MediaSourceDeps } from "./media-sources.js";
import {
  connectionMedia,
  enterpriseMediaKind,
  mediaVideoProviderForSource,
  resolveRunMediaSources,
} from "./media-sources.js";

const scope = { userId: "owner", spaceId: "space" };

type Connection = { id: string; provider: string };

/** `connections` are newest first, as the lookup orders them. */
function deps(
  connections: Connection | Connection[] | null,
  chosen: Array<{ role: string; credentialId: string; modelId: string }> = [],
): MediaSourceDeps {
  const list = connections === null ? [] : [connections].flat();
  return {
    prisma: {
      userModelCredential: {
        findFirst: vi.fn(async ({ where }: { where: { id?: string } }) => {
          const found = list.find((connection) => !where.id || connection.id === where.id);
          return found ? { ...found, secretId: "secret" } : null;
        }),
        findMany: vi.fn(async () => list.map((connection) => ({ ...connection, label: "Key" }))),
      },
      spaceSettingOverride: { findUnique: vi.fn().mockResolvedValue(null) },
      userModelRoleChoice: {
        findMany: vi.fn(async ({ where }: { where: { role: string } }) =>
          chosen
            .filter((row) => row.role === where.role)
            .map((row) => ({
              ...row,
              position: 0,
              provider: list.find((item) => item.id === row.credentialId)?.provider ?? "openai",
              thinkingLevel: null,
              creditOfferingId: null,
            })),
        ),
      },
      secret: { findFirst: vi.fn().mockResolvedValue({ id: "secret", ciphertext: "sealed" }) },
    } as unknown as MediaSourceDeps["prisma"],
    secretStore: {
      load: vi.fn(async () => serializeModelSecret({ kind: "api_key", key: "fake-key" })),
    },
    mediaGeneration: new FakeMediaGenerationProvider(),
  };
}

const settle = async (source: MediaSource | undefined) => {
  const resolved = await source?.();
  return resolved && { record: resolved.record, provider: resolved.provider.id };
};

describe("run media sources", () => {
  it("makes images with the owner's connection and leaves video it cannot make to the deployment", async () => {
    const sources = await resolveRunMediaSources(
      deps({ id: "connection", provider: "openai" }),
      scope,
    );
    expect(await settle(sources.image)).toEqual({
      record: { kind: "connection", connectionId: "connection", model: "gpt-image-2" },
      provider: "openai",
    });
    expect(await settle(sources.video)).toEqual({ record: { kind: "hosted" }, provider: "fake" });
  });

  it("uses an older connection for video when the newest one makes only images", async () => {
    const sources = await resolveRunMediaSources(
      deps([
        { id: "newer", provider: "openai" },
        { id: "older", provider: "openrouter" },
      ]),
      scope,
    );
    expect(await settle(sources.image)).toMatchObject({ provider: "openai" });
    expect(await settle(sources.video)).toEqual({
      record: { kind: "connection", connectionId: "older", model: "google/veo-3.1-lite" },
      provider: "openrouter",
    });
  });

  it("uses the deployment's provider when the owner has no connection that makes media", async () => {
    const sources = await resolveRunMediaSources(deps(null), scope);
    expect(await settle(sources.image)).toEqual({ record: { kind: "hosted" }, provider: "fake" });
    expect(await settle(sources.video)).toEqual({ record: { kind: "hosted" }, provider: "fake" });
  });

  it("falls back to the deployment when the connection holds no usable key", async () => {
    const broken = deps({ id: "connection", provider: "openai" });
    broken.secretStore.load = async () =>
      serializeModelSecret({ kind: "oauth", reconnectRequired: true });
    const sources = await resolveRunMediaSources(broken, scope);
    expect(await settle(sources.image)).toEqual({ record: { kind: "hosted" }, provider: "fake" });
  });

  it("makes media with the model the owner chose on that connection", async () => {
    const sources = await resolveRunMediaSources(
      deps({ id: "connection", provider: "openrouter" }, [
        { role: "video", credentialId: "connection", modelId: "google/veo-3.1-fast" },
      ]),
      scope,
    );
    expect((await sources.video?.())?.record).toEqual({
      kind: "connection",
      connectionId: "connection",
      model: "google/veo-3.1-fast",
    });
  });

  it("rebuilds a saved job's provider from its connection, and none once it is gone", async () => {
    const source = { kind: "connection" as const, connectionId: "connection", model: "m" };
    const live = deps({ id: "connection", provider: "openai" });
    expect((await mediaVideoProviderForSource(live, "owner", source))?.id).toBe("openai");
    expect(await mediaVideoProviderForSource(deps(null), "owner", source)).toBeUndefined();
  });
});

it("requires trusted matching SKU and purpose for endpoint IDs and hides premium from member lists", async () => {
  expect(enterpriseMediaKind("volcengine-ark", "ep-example")).toBeUndefined();
  expect(
    enterpriseMediaKind("volcengine-ark", "ep-example", {
      sku: "doubao-seedream-5.5",
      purpose: "image",
    }),
  ).toBe("image");
  expect(
    enterpriseMediaKind("volcengine-ark", "ep-example", {
      sku: "doubao-seedream-5.5",
      purpose: "video",
    }),
  ).toBeUndefined();
  expect(enterpriseMediaKind("dashscope", "team/image-v2", { sku: "qwen-image-3.0-pro" })).toBe(
    "image",
  );
  expect(
    enterpriseMediaKind("dashscope", "../image", { sku: "qwen-image-3.0-pro" }),
  ).toBeUndefined();
  expect(enterpriseMediaKind("dashscope", "happywan-prime")).toBe("video");
  expect(enterpriseMediaKind("dashscope", "qwen-image-3.0-pro")).toBe("image");
  expect((await connectionMedia("volcengine-ark")?.video?.models())?.map((m) => m.id)).toEqual([
    "doubao-seedance-2-6-flash-261215",
  ]);
});

it("reads independent seats, rechecks authorization on each poll and refuses a changed revision", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  const depsForRun = deps(null);
  const seat = {
    provider: "volcengine-ark",
    id: "clip",
    modelId: "ep-video",
    sku: null,
    revision: 1,
    premiumMapping: false,
    authorizedBy: null as string | null,
    premium: false,
  };
  let enabled = true;
  const info = {
    sku: "doubao-seedance-2.6-flash",
    mediaKind: "video",
    supportsImages: false,
    premiumEnabled: false,
    premiumEnabledBy: undefined as string | undefined,
  };
  const imageInfo = {
    mediaKind: "image",
    supportsImages: false,
    sku: "qwen-image-3.0-pro",
    priceVersion: "r8",
    priceCny: { perImage: 0.5 },
  };
  depsForRun.secretStore.load = async (_value, id) =>
    JSON.stringify({
      kind: "api_key",
      key: "fixture",
      enterprise: id === "video-secret" ? info : imageInfo,
    });
  Object.assign(depsForRun.prisma, {
    organization: { findFirst: async () => ({ id: "org" }) },
    $queryRaw: async (sql: TemplateStringsArray, ...args: unknown[]) => {
      const text = sql.join("?");
      if (text.includes("JOIN torchling_governance.enterprise_model_map")) {
        if (text.includes("r.position=?") && args[2] === 1) return enabled ? [{ ...seat }] : [];
        if (args[2] === 0)
          return [
            { id: "image", provider: "dashscope", modelId: "qwen-image-3.0-pro", revision: 3 },
          ];
        return [];
      }
      if (text.includes("c.ciphertext"))
        return [
          { ciphertext: "sealed", secretId: args.includes("ep-video") ? "video-secret" : "secret" },
        ];
      return [{ space: scope.spaceId }];
    },
  });
  await runAsTenant(scope, async () => {
    const sources = await resolveRunMediaSources(depsForRun, scope);
    const image = await sources.image?.();
    const video = await sources.video?.();
    expect(image?.provider.id).toBe("dashscope");
    expect(image?.provider.priceCny?.image?.microsCny).toBe(500000);
    imageInfo.priceCny.perImage = 0.001;
    await expect(sources.image!()).rejects.toThrow("未授权");
    expect(video?.provider.id).toBe("volcengine-ark");
    const poll = () =>
      mediaVideoProviderForSource(depsForRun, scope.userId, video!.record, scope.spaceId);
    expect((await poll())?.id).toBe("volcengine-ark");
    info.mediaKind = "image";
    expect(await poll()).toBeUndefined();
    info.mediaKind = "video";
    seat.revision++;
    expect(await poll()).toBeUndefined();
    info.sku = "doubao-seedance-2.6";
    info.premiumEnabled = true;
    info.premiumEnabledBy = "owner";
    seat.premiumMapping = true;
    seat.authorizedBy = "owner";
    await expect(sources.video!()).rejects.toThrow("未授权");
    seat.premium = true;
    const authorized = await sources.video?.();
    expect(authorized?.provider.premiumVideo).toBe(true);
    seat.authorizedBy = null;
    expect(
      await mediaVideoProviderForSource(
        depsForRun,
        scope.userId,
        authorized!.record,
        scope.spaceId,
      ),
    ).toBeUndefined();
    enabled = false;
    expect(await poll()).toBeUndefined();
    const next = await resolveRunMediaSources(depsForRun, scope);
    expect(next.image).toBeDefined();
    expect(next.video).toBeUndefined();
  });
});

// Only call the injected transport. A Connect refusal must reach the admin
// even when the SDK labels a locally refused fetch as an inconclusive error.
describe("enterprise connection checks", () => {
  const config = { provider: "groq", id: "openai/gpt-oss-120b", apiKey: "fixture" };
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  it("quotes one bounded probe using the effective 1024 output limit", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "probe-org");
    vi.spyOn(db, "enterpriseTokenRate").mockResolvedValue(undefined);
    const reserve = vi.spyOn(db, "beginEnterpriseCall").mockResolvedValue(undefined);
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, options) => {
      expect(JSON.parse(String(options?.body)).max_completion_tokens).toBe(1024);
      return new Response(
        'data: {"id":"fixture","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}\n\ndata: [DONE]\n\n',
        { headers: { "content-type": "text/event-stream" } },
      );
    });
    await verifyModelServesAgents(config, { fetch });
    expect(reserve).toHaveBeenCalledOnce();
    const call = reserve.mock.calls[0]![0];
    expect(call).toMatchObject({ kind: "chat", probe: true });
    expect(call.maxMicrosCny).toBeGreaterThan(0);
    expect(call.maxMicrosCny).toBeLessThan(100000);
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("propagates a refused probe before any transport attempt", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "probe-org");
    vi.spyOn(db, "enterpriseTokenRate").mockResolvedValue(undefined);
    vi.spyOn(db, "beginEnterpriseCall").mockRejectedValue(Error("企业月度预算为零"));
    const fetch = vi.fn<typeof globalThis.fetch>();
    await expect(verifyModelServesAgents(config, { fetch })).rejects.toThrow("预算为零");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("bounds the serialized turn, tools, and vision, saturating at the actual window", () => {
    const short = { messages: [{ role: "user" as const, content: "你好", timestamp: 1 }] };
    const bound = enterpriseInputTokenBound(1048576, short)!;
    expect(bound).toBeGreaterThan(Buffer.byteLength(JSON.stringify(short)));
    expect(bound).toBeLessThan(4096);
    expect(
      enterpriseInputTokenBound(1048576, { ...short, systemPrompt: "a".repeat(5000) }),
    ).toBeGreaterThan(bound + 5000);
    expect(enterpriseInputTokenBound(1048576, MODEL_CONNECT_CHECK_CONTEXT)).toBeGreaterThan(bound);
    expect(
      enterpriseInputTokenBound(1048576, {
        messages: [
          {
            role: "user",
            timestamp: 1,
            content: [{ type: "image", mimeType: "image/png", data: "AA==" }],
          },
        ],
      }),
    ).toBeGreaterThan(65536);
    expect(enterpriseInputTokenBound(32768, { ...short, systemPrompt: "长".repeat(40000) })).toBe(
      32768,
    );
  });
});
