import { EventEmitter } from "node:events";
import type { AdapterContext } from "@rakazo/adapter-kit";
import { ATTACHMENT_MAX_BYTES } from "@rakazo/contracts";
import { beforeEach, expect, it, vi } from "vitest";
import { domesticPrice } from "./domestic-media-catalog.js";
import {
  checkClip,
  domesticApi,
  downloadDomestic,
  outputUrl,
  publicPeer,
} from "./domestic-media-http.js";

const mocks = vi.hoisted(() => ({ dns: vi.fn(), https: vi.fn() }));
vi.mock("node:dns/promises", async (load) => ({ ...(await load<object>()), lookup: mocks.dns }));
vi.mock("node:https", async (load) => ({ ...(await load<object>()), request: mocks.https }));
const ctx: AdapterContext = {
  userId: "owner",
  spaceId: "space",
  operationId: "op",
  traceId: "trace",
  signal: new AbortController().signal,
};
const host = "dashscope-result-bj.oss-cn-beijing.aliyuncs.com";
const url = `https://${host}/result.png?signature=private`;
const price = domesticPrice("dashscope", "image", "qwen-image-3.0-pro");
const ip = "8.8.8.8";
function reply(
  status: number,
  bytes: Buffer,
  mime = "image/png",
  peer = ip,
  length = bytes.length,
) {
  const end = vi.fn();
  mocks.https.mockImplementationOnce((_options, receive) => {
    const request = Object.assign(new EventEmitter(), {
      end,
      destroy: (e: Error) => request.emit("error", e),
    });
    const tls = Object.assign(new EventEmitter(), { authorized: true, remoteAddress: peer });
    queueMicrotask(() => {
      request.emit("socket", tls);
      tls.emit("secureConnect");
      if (!end.mock.calls.length) return;
      const response = Object.assign(new EventEmitter(), {
        complete: true,
        statusCode: status,
        destroy: vi.fn(),
        headers: { "content-type": mime, "content-length": length },
      });
      receive(response);
      response.emit("data", bytes);
      response.emit("end");
    });
    return request;
  });
  return end;
}
beforeEach(() => {
  mocks.dns.mockReset().mockResolvedValue([{ address: ip, family: 4 }]);
  mocks.https.mockReset();
});
it("blocks non-public and mapped peers and mixed DNS sets", async () => {
  for (const addr of [
    "127.0.0.1",
    "10.1.2.3",
    "100.64.0.1",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "::ffff:8.8.8.8",
    "::1",
    "fc00::1",
    "fe80::1",
  ])
    expect(publicPeer(addr)).toBe(false);
  mocks.dns.mockResolvedValue([{ address: ip }, { address: "169.254.169.254" }]);
  await expect(downloadDomestic("dashscope", url, ctx, price)).rejects.toThrow("provider_failure");
  expect(mocks.https).not.toHaveBeenCalled();
});
it("refuses foreign URLs, userinfo and redirects without leaking a signature", async () => {
  for (const other of [
    `http://${host}`,
    `https://${host}.example.test`,
    `https://a@${host}`,
    `https://${host}:8443`,
  ])
    expect(() => outputUrl("dashscope", other)).toThrow();
  await expect(domesticApi("dashscope", "stub", "//example.test", ctx)).rejects.toThrow();
  reply(302, Buffer.alloc(0));
  await expect(downloadDomestic("dashscope", url, ctx, price)).rejects.toThrow(
    /^Media generation: provider_failure$/,
  );
  expect(mocks.https).toHaveBeenCalledTimes(1);
});
it("verifies the connected peer before sending a body", async () => {
  const send = reply(200, Buffer.from("{}"), "application/json", "8.8.4.4");
  await expect(domesticApi("dashscope", "stub", "/api/v1/tasks/test", ctx)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
it("does not forward API authorization and validates decoded size and MIME", async () => {
  const { default: sharp } = await import("sharp");
  const png = await sharp({
    create: { width: 1024, height: 1024, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  reply(200, Buffer.from("{}"), "application/json");
  await domesticApi("dashscope", "stub", "/api/v1/tasks/test", ctx);
  reply(200, png);
  await expect(downloadDomestic("dashscope", url, ctx, price)).resolves.toMatchObject({
    mimeType: "image/png",
  });
  expect(mocks.https.mock.calls[0]?.[0].headers.Authorization).toBe("Bearer stub");
  expect(mocks.https.mock.calls[1]?.[0]).toMatchObject({ hostname: ip, servername: host });
  expect(mocks.https.mock.calls[1]?.[0].headers).toEqual({ Host: host });
  reply(200, png, "image/jpeg");
  reply(200, Buffer.from("invalid"));
  reply(200, png);
  await expect(downloadDomestic("dashscope", url, ctx, price)).rejects.toThrow();
  await expect(downloadDomestic("dashscope", url, ctx, price)).rejects.toThrow();
  await expect(
    downloadDomestic("dashscope", url, ctx, { ...price, specification: "2048x2048" }),
  ).rejects.toThrow();
});
it("bounds bytes and handles cancellation after recording a receipt", async () => {
  const receipt = vi.fn(async () => {});
  reply(200, Buffer.from("stub"), "image/png", ip, ATTACHMENT_MAX_BYTES + 1);
  await expect(
    downloadDomestic("dashscope", url, { ...ctx, onMediaReceipt: receipt }, price),
  ).rejects.toMatchObject({ code: "output_limit" });
  expect(receipt).toHaveBeenCalledWith(price);
  await expect(
    downloadDomestic("dashscope", url, { ...ctx, signal: AbortSignal.abort() }, price),
  ).rejects.toThrow();
  expect(mocks.https).toHaveBeenCalledTimes(1);
});
function box(name: string, ...body: Buffer[]) {
  const data = Buffer.concat([Buffer.alloc(4), Buffer.from(name), ...body]);
  data.writeUInt32BE(data.length);
  return data;
}
it("checks both movie and video track duration and rejects a larger frame", () => {
  const header = Buffer.alloc(20);
  header.writeUInt32BE(1000, 12);
  header.writeUInt32BE(4000, 16);
  const video = Buffer.alloc(84);
  video.writeUInt32BE(1280 * 65536, 76);
  video.writeUInt32BE(720 * 65536, 80);
  const movie = box("mvhd", header);
  const clip = () =>
    Buffer.concat([
      box("ftyp", Buffer.from("isom")),
      box("mdat", Buffer.from("fixture")),
      box(
        "moov",
        movie,
        box(
          "trak",
          box("tkhd", video),
          box("mdia", box("mdhd", header), box("hdlr", Buffer.alloc(8), Buffer.from("vide"))),
        ),
      ),
    ]);
  expect(() => checkClip(clip())).not.toThrow();
  header.writeUInt32BE(5000, 16);
  expect(() => checkClip(clip())).toThrow();
  header.writeUInt32BE(4000, 16);
  video.writeUInt32BE(1080 * 65536, 80);
  expect(() => checkClip(clip())).toThrow();
});

it("accepts the 97th boundary sample only with a matching receipt and exact 24 fps sample table", async () => {
  const movie = Buffer.alloc(20);
  movie.writeUInt32BE(1000, 12);
  movie.writeUInt32BE(4042, 16);
  const media = Buffer.alloc(20);
  media.writeUInt32BE(12288, 12);
  media.writeUInt32BE(97 * 512, 16);
  const track = Buffer.alloc(84);
  track.writeUInt32BE(1280 * 65536, 76);
  track.writeUInt32BE(720 * 65536, 80);
  const times = Buffer.alloc(16);
  times.writeUInt32BE(1, 4);
  times.writeUInt32BE(97, 8);
  times.writeUInt32BE(512, 12);
  const sizes = Buffer.alloc(12);
  sizes.writeUInt32BE(1, 4);
  sizes.writeUInt32BE(97, 8);
  const clip = () =>
    Buffer.concat([
      box("ftyp", Buffer.from("isom")),
      box("mdat", Buffer.alloc(97)),
      box(
        "moov",
        box("mvhd", movie),
        box(
          "trak",
          box("tkhd", track),
          box(
            "mdia",
            box("mdhd", media),
            box("hdlr", Buffer.alloc(8), Buffer.from("vide")),
            box("minf", box("stbl", box("stts", times), box("stsz", sizes))),
          ),
        ),
      ),
    ]);
  const receipt = domesticPrice(
    "volcengine-ark",
    "video",
    "doubao-seedance-2-6-flash-261215",
    undefined,
    87300,
  );
  reply(200, clip(), "video/mp4");
  const output = await downloadDomestic(
    "volcengine-ark",
    "https://ark-acg-cn-beijing.tos-cn-beijing.volces.com",
    ctx,
    receipt,
  );
  expect(output.mimeType).toBe("video/mp4");
  expect(() => checkClip(clip())).toThrow();
  sizes.writeUInt32BE(96, 8);
  expect(() => checkClip(clip(), true)).toThrow();
  sizes.writeUInt32BE(97, 8);
  times.writeUInt32BE(511, 12);
  expect(() => checkClip(clip(), true)).toThrow();
  times.writeUInt32BE(512, 12);
  movie.writeUInt32BE(4043, 16);
  expect(() => checkClip(clip(), true)).toThrow();
});

it("allows DashScope accelerated outputs only on its dedicated host pattern", () => {
  const url = "https://dashscope-bj-a12.oss-accelerate.aliyuncs.com/a";
  expect(outputUrl("dashscope", url).href).toBe(url);
  for (const bad of [url.replace("dashscope-", ""), url.replace(".com/", ".com.bad/")])
    expect(() => outputUrl("dashscope", bad)).toThrow();
  expect(() => outputUrl("volcengine-ark", url)).toThrow();
});

it("accepts the shared Beijing output bucket only at its exact HTTPS origin", () => {
  const host = "ark-acg-cn-beijing.tos-cn-beijing.volces.com";
  const url = "https://" + host + "/generated.mp4";
  expect(outputUrl("volcengine-ark", url).hostname).toBe(host);
  for (const bad of [
    "http://" + host,
    "https://" + host + ".invalid",
    "https://other." + host,
    "https://" + host + ":8443",
  ])
    expect(() => outputUrl("volcengine-ark", bad)).toThrow();
  expect(() => outputUrl("dashscope", url)).toThrow();
});
