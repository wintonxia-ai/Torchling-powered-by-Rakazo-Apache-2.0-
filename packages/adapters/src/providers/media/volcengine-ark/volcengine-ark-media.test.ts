import type { AdapterContext } from "@rakazo/adapter-kit";
import { beforeEach, expect, it, vi } from "vitest";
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
    receipt: { microsCny: 130000, sku: "doubao-seedream-5.5" },
  });
  expect(api.mock.calls[0]?.[2]).toBe("/api/v3/images/generations");
  expect(api.mock.calls[0]?.[4]).toMatchObject({
    model: "ep-fixture",
    sequential_image_generation: "disabled",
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
    model: "doubao-seedance-2.6-flash",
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
it("requires explicit premium authorization, including on polls and aliases", async () => {
  const videoModel = "doubao-seedance-2.6";
  const denied = new VolcengineArkMediaProvider({ apiKey, videoModel });
  await expect(denied.generateVideo(input, ctx)).rejects.toThrow();
  await expect(denied.pollVideo("a", ctx)).rejects.toThrow();
  expect(
    () => new VolcengineArkMediaProvider({ apiKey, videoModel, sku: "doubao-seedance-2.6-flash" }),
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
});
