import type { AdapterContext } from "@rakazo/adapter-kit";
import { beforeEach, expect, it, vi } from "vitest";
import {
  authorizedEnterpriseMedia,
  enterpriseOptions,
  enterprisePresets,
} from "../../../models/enterprise-media-slots.js";
import { nativeVision } from "../../../models/model-vision.js";
import { domesticApi, downloadDomestic } from "../domestic-media-http.js";

vi.mock("../domestic-media-http.js", async (load) => ({
  ...(await load<object>()),
  domesticApi: vi.fn(),
  downloadDomestic: vi.fn(),
}));
const ctx: AdapterContext = {
  operationId: "op",
  traceId: "trace",
  spaceId: "space",
  userId: "actor",
  signal: new AbortController().signal,
};
const api = vi.mocked(domesticApi);
const download = vi.mocked(downloadDomestic);
const input = { prompt: "lake" };
beforeEach(() => {
  api.mockReset();
  download.mockReset().mockImplementation(async (_provider, _url, _ctx, receipt) => ({
    bytes: new Uint8Array([1]),
    mimeType: receipt.unit === "image" ? "image/png" : "video/mp4",
    receipt,
  }));
});

import { VolcengineArkMediaProvider } from "./volcengine-ark-media.js";

const apiKey = "stub";
it("binds an endpoint to its trusted Seedream tier without a v1 suffix", async () => {
  const provider = new VolcengineArkMediaProvider({
    apiKey,
    imageModel: "ep-fixture",
    sku: "doubao-seedream-5.5",
  });
  api.mockResolvedValue({ data: [{ url: "fixture" }] });
  expect(await provider.generateImage(input, ctx)).toMatchObject({
    receipt: { microsCny: 130000, sku: "doubao-seedream-5-5-261028" },
  });
  expect(api.mock.calls[0]?.[2]).toBe("/api/v3/images/generations");
  expect(api.mock.calls[0]?.[4]).toMatchObject({
    model: "ep-fixture",
    response_format: "url",
    watermark: true,
  });
  expect(() => new VolcengineArkMediaProvider({ apiKey, imageModel: "ep-unbound" })).toThrow();
});
it("reserves a bounded clip but prices actual returned completion tokens", async () => {
  const p = new VolcengineArkMediaProvider({ apiKey });
  expect(p.priceCny.video.quantity).toBeGreaterThanOrEqual(86400);
  api.mockResolvedValueOnce({ id: "a" }).mockResolvedValueOnce({
    id: "a",
    status: "succeeded",
    content: { video_url: "fixture" },
    usage: { completion_tokens: 85000, total_tokens: 100000 },
  });
  await p.generateVideo(input, ctx);
  expect(api.mock.calls[0]?.[2]).toBe("/api/v3/contents/generations/tasks");
  expect(api.mock.calls[0]?.[4]).toMatchObject({
    duration: 4,
    ratio: "16:9",
    resolution: "720p",
    generate_audio: false,
    model: "doubao-seedance-2-6-flash-261215",
  });
  expect(await p.pollVideo("a", ctx)).toMatchObject({
    output: { receipt: { quantity: 85000, rate: 28, microsCny: 2380000, estimated: false } },
  });
  expect(api.mock.calls[1]?.[2]).toBe("/api/v3/contents/generations/tasks/a");
});
it("does not infer paid usage from a successful response lacking tokens", async () => {
  api.mockResolvedValue({ id: "a", status: "succeeded", content: { video_url: "fixture" } });
  await expect(new VolcengineArkMediaProvider({ apiKey }).pollVideo("a", ctx)).rejects.toThrow();
  expect(download).not.toHaveBeenCalled();
});
it.each(["doubao-seedance-2.6", "doubao-seedance-2-6-261215"])(
  "requires explicit premium authorization for %s",
  async (videoModel) => {
    const denied = new VolcengineArkMediaProvider({ apiKey, videoModel });
    await expect(denied.generateVideo(input, ctx)).rejects.toThrow();
    await expect(denied.pollVideo("a", ctx)).rejects.toThrow();
    expect(
      () =>
        new VolcengineArkMediaProvider({ apiKey, videoModel, sku: "doubao-seedance-2.6-flash" }),
    ).toThrow();
    expect(api).not.toHaveBeenCalled();
    const p = new VolcengineArkMediaProvider({ apiKey, videoModel, allowPremiumVideo: true });
    api.mockResolvedValueOnce({ id: "a" }).mockResolvedValueOnce({
      id: "a",
      status: "succeeded",
      usage: { completion_tokens: 86000 },
      content: { video_url: "fixture" },
    });
    await p.generateVideo(input, ctx);
    expect(await p.pollVideo("a", ctx)).toMatchObject({
      output: { receipt: { rate: 70, microsCny: 6020000 } },
    });
  },
);

it("checks the seven published IDs and the exact MiMo vision pair", () => {
  expect(
    enterprisePresets.filter((x) => x.modelId.startsWith("doubao-")).map((x) => x.modelId),
  ).toEqual([
    "doubao-seed-evolving",
    "doubao-seed-2-2-turbo-261215",
    "doubao-seedream-5-5-261028",
    "doubao-seedream-5-0-pro-260628",
    "doubao-seedream-5-0-flash-260915",
    "doubao-seedance-2-6-flash-261215",
    "doubao-seedance-2-6-261215",
  ]);
  expect(nativeVision("xiaomi", "mimo-v2.6-flash")).toBe(true);
  expect(nativeVision("openrouter", "xiaomi/mimo-v2.6-flash")).toBe(true);
  expect(nativeVision("unrelated", "xiaomi/mimo-v2.6-flash")).toBe(false);
});
it("requires explicit enterprise authorization on both premium IDs and rejects conflicting SKUs", () => {
  const provider = "volcengine-ark";
  for (const modelId of ["doubao-seedance-2.6", "doubao-seedance-2-6-261215"]) {
    expect(() => enterpriseOptions({ provider, modelId }, "admin", "1")).toThrow();
    const enabled = enterpriseOptions({ provider, modelId, premiumEnabled: true }, "admin", "1");
    expect(authorizedEnterpriseMedia(provider, modelId, enabled)).toBe("video");
    expect(
      authorizedEnterpriseMedia(provider, modelId, { ...enabled, premiumEnabledBy: " " }),
    ).toBeUndefined();
    expect(
      authorizedEnterpriseMedia(provider, modelId, {
        ...enabled,
        sku: "doubao-seedance-2-6-flash-261215",
      }),
    ).toBeUndefined();
    expect(authorizedEnterpriseMedia(provider, `${modelId}-unknown`, enabled)).toBeUndefined();
  }
});

it.each([
  ["1536x1536", 300000],
  ["2048x2048", 600000],
] as const)("prices one Seedream Pro image at %s", async (imageSize, microsCny) => {
  const imageModel = "doubao-seedream-5-0-pro-260628";
  const provider = new VolcengineArkMediaProvider({ apiKey, imageModel, imageSize });
  api.mockResolvedValue({ data: [{ url: "fixture" }] });
  expect(await provider.generateImage(input, ctx)).toMatchObject({
    receipt: { microsCny, sku: imageModel },
  });
  expect(api.mock.calls[0]?.[4]).toMatchObject({
    model: imageModel,
    size: imageSize,
    response_format: "url",
    watermark: true,
  });
});

it("reserves and requests exactly one 2K Pro image with only supported fields", async () => {
  const imageModel = "doubao-seedream-5-0-pro-260628";
  const provider = new VolcengineArkMediaProvider({ apiKey, imageModel });
  api.mockResolvedValue({ data: [{ url: "fixture" }] });
  const { receipt } = await provider.generateImage(input, ctx);
  expect(api).toHaveBeenCalledExactlyOnceWith(
    "volcengine-ark",
    apiKey,
    "/api/v3/images/generations",
    ctx,
    {
      model: imageModel,
      prompt: input.prompt,
      size: "2048x2048",
      response_format: "url",
      watermark: true,
    },
  );
  expect(receipt).toEqual(provider.priceCny.image);
  expect(receipt?.microsCny).toBe(600000);
});

it.each(["failed", "expired", "cancelled"])(
  "recognizes the terminal %s status without a payable receipt",
  async (status) => {
    api.mockResolvedValue({ id: "job", status, content: null, usage: { completion_tokens: 0 } });
    expect(await new VolcengineArkMediaProvider({ apiKey }).pollVideo("job", ctx)).toEqual({
      id: "job",
      status: "failed",
      notBilled: true,
    });
    expect(download).not.toHaveBeenCalled();
  },
);
it("keeps a failed task with billable usage for reconciliation", async () => {
  api.mockResolvedValue({ id: "job", status: "failed", usage: { completion_tokens: 10 } });
  expect(await new VolcengineArkMediaProvider({ apiKey }).pollVideo("job", ctx)).toMatchObject({
    notBilled: false,
  });
});
