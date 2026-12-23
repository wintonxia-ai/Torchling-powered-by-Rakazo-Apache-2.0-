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

import { DashScopeMediaProvider } from "./dashscope-media.js";

it("sends one native Qwen image at the contracted size", async () => {
  const p = new DashScopeMediaProvider({ apiKey: "stub", imageSize: "2048x2048" });
  api.mockResolvedValue({
    output: { choices: [{ message: { content: [{ image: "fixture" }] } }] },
  });
  expect(await p.generateImage(input, ctx)).toMatchObject({ receipt: { microsCny: 500000 } });
  expect(api.mock.calls[0]?.[2]).toBe("/api/v1/services/aigc/multimodal-generation/generation");
  expect(api.mock.calls[0]?.[4]).toEqual({
    model: "qwen-image-3.0-pro",
    input: { messages: [{ role: "user", content: [{ text: "lake" }] }] },
    parameters: { size: "2048*2048" },
  });
  expect(api.mock.calls[0]?.[5]).toBe(false);
});

it("never mixes the synchronous and queued Wan protocols", async () => {
  api
    .mockResolvedValueOnce({
      output: { choices: [{ message: { content: [{ image: "fixture" }] } }] },
    })
    .mockResolvedValueOnce({ output: { task_id: "a", task_status: "PENDING" } })
    .mockResolvedValueOnce({
      output: { task_id: "a", task_status: "SUCCEEDED", results: [{ url: "fixture" }] },
    });
  for (const imageModel of ["wan2.6-t2i", "wan2.2-t2i-flash"])
    await new DashScopeMediaProvider({ apiKey: "stub", imageModel }).generateImage(input, ctx);
  expect(api.mock.calls.map((c) => [c[2], c[5]])).toEqual([
    ["/api/v1/services/aigc/multimodal-generation/generation", false],
    ["/api/v1/services/aigc/text2image/image-synthesis", true],
    ["/api/v1/tasks/a", false],
  ]);
});
it("pins the clip at 4s 720P with no automatic enhancements, then polls the same job", async () => {
  const p = new DashScopeMediaProvider({ apiKey: "stub" });
  api
    .mockResolvedValueOnce({ output: { task_id: "a", task_status: "PENDING" } })
    .mockResolvedValueOnce({
      output: { task_id: "a", task_status: "SUCCEEDED", video_url: "fixture" },
    });
  expect(await p.generateVideo(input, ctx)).toEqual({ status: "queued", id: "a" });
  expect(api.mock.calls[0]?.slice(2)).toMatchObject([
    "/api/v1/services/aigc/video-generation/video-synthesis",
    ctx,
    {
      model: "happywan",
      parameters: { duration: 4, resolution: "720P", audio: false, prompt_extend: false },
    },
    true,
  ]);
  expect(await p.pollVideo("a", ctx)).toMatchObject({
    status: "completed",
    output: { receipt: { unit: "second", quantity: 4, microsCny: 2400000 } },
  });
  expect(api.mock.calls[1]?.[2]).toBe("/api/v1/tasks/a");
});
it("rejects task mismatches and unexpected durations before download", async () => {
  const p = new DashScopeMediaProvider({ apiKey: "stub", videoModel: "happywan-prime" });
  expect(p.priceCny.video.microsCny).toBe(3600000);
  api
    .mockResolvedValueOnce({ output: { task_id: "b", task_status: "SUCCEEDED" } })
    .mockResolvedValueOnce({
      output: { task_id: "a", task_status: "SUCCEEDED" },
      usage: { duration: 5 },
    });
  for (let i = 0; i < 2; i++) await expect(p.pollVideo("a", ctx)).rejects.toThrow();
  expect(download).not.toHaveBeenCalled();
});

it("fails closed before submitting an unpriced image", () => {
  expect(
    () => new DashScopeMediaProvider({ apiKey: "stub", imageModel: "wan2.7-image" }),
  ).toThrow();
  expect(api).not.toHaveBeenCalled();
});
it("rejects a missing native image without resubmitting", async () => {
  api.mockResolvedValue({ data: [{ url: "no" }] });
  await expect(
    new DashScopeMediaProvider({ apiKey: "stub" }).generateImage(input, ctx),
  ).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(1);
  expect(api.mock.calls[0]?.[4]).toMatchObject({ parameters: { size: "1024*1024" } });
});
