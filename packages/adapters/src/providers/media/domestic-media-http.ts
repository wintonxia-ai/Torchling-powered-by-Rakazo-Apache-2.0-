import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import type { TLSSocket } from "node:tls";
import type { AdapterContext, GeneratedMedia, MediaCnyReceipt } from "@rakazo/adapter-kit";
import { MediaGenerationError } from "@rakazo/adapter-kit";
import { ATTACHMENT_MAX_BYTES, isNonPublicAddress } from "@rakazo/contracts";
import { withAbort } from "@rakazo/core";
import { getLogger } from "@rakazo/logging";
import {
  mediaPromptSchema,
  validateGeneratedMedia,
} from "../../media/media-generation-provider.js";
import type { DomesticVendor } from "./domestic-media-catalog.js";

const origins = {
  dashscope: "https://dashscope.aliyuncs.com",
  "volcengine-ark": "https://ark.cn-beijing.volces.com",
};
const outputHosts = {
  dashscope: [
    "dashscope-result-bj.oss-cn-beijing.aliyuncs.com",
    "dashscope-result-sh.oss-cn-shanghai.aliyuncs.com",
    "dashscope-result-wlcb.oss-cn-wulanchabu.aliyuncs.com",
    "dashscope-result-hz.oss-cn-hangzhou.aliyuncs.com",
    "dashscope-result-bj.oss-accelerate.aliyuncs.com",
  ],
  "volcengine-ark": [
    "ark-acg-cn-beijing.tos-cn-beijing.volces.com",
    "ark-content-generation-v2-cn-beijing.tos-cn-beijing.volces.com",
    "ark-content-generation-cn-beijing.tos-cn-beijing.volces.com",
    "ark-content-generation-v2-cn-beijing.tos-cn-beijing.ivolces.com",
  ],
};
function reject(): never {
  throw new MediaGenerationError("provider_failure");
}
export function safeJobId(value: unknown): string {
  if (typeof value !== "string" || !/^[-a-zA-Z0-9_]{1,200}$/.test(value)) reject();
  return value;
}
export function checkedPrompt(value: unknown) {
  const parsed = mediaPromptSchema.strict().safeParse(value);
  if (!parsed.success) throw new MediaGenerationError("invalid_input");
  return parsed.data.prompt;
}
export function publicPeer(address: string) {
  // Only ordinary public IPv4 and native global unicast IPv6. No mapped or translation prefixes.
  return (
    !isNonPublicAddress(address) &&
    (isIP(address) === 4 ||
      (isIP(address) === 6 && /^[23][a-f\d]{3}:/i.test(address) && !address.includes("%")))
  );
}
function normalized(ip: string) {
  return isIP(ip) === 6 ? new URL(`https://[${ip}]`).hostname : ip;
}
export function outputUrl(provider: DomesticVendor, raw: string) {
  const url = URL.parse(raw);
  if (
    url?.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    (!outputHosts[provider].includes(url.hostname) &&
      !(
        provider === "dashscope" &&
        /^dashscope-[a-z0-9-]+\.oss-accelerate\.aliyuncs\.com$/.test(url.hostname)
      ))
  )
    reject();
  return url;
}

type Reply = { bytes: Buffer; mime: string };
async function pinned(
  url: URL,
  signal: AbortSignal,
  limit: number,
  api?: { key: string; body?: unknown; async?: boolean },
  onStatus?: (status: number) => void,
): Promise<Reply> {
  try {
    signal.throwIfAborted();
    const addresses = await withAbort(lookup(url.hostname, { all: true }), signal);
    if (!addresses.length || addresses.some((a) => !publicPeer(a.address))) reject();
    const target = addresses[0]!;
    const body = api?.body === undefined ? undefined : JSON.stringify(api.body);
    const headers = api
      ? {
          Authorization: `Bearer ${api.key}`,
          "Content-Type": "application/json",
          ...(api.async ? { "X-DashScope-Async": "enable" } : {}),
        }
      : {};
    return await new Promise<Reply>((resolve, fail) => {
      // Connect directly to the selected IP. Host, SNI and certificate checks still use the original origin.
      const req = request(
        {
          hostname: target.address,
          port: 443,
          path: url.pathname + url.search,
          method: body ? "POST" : "GET",
          agent: false,
          servername: url.hostname,
          rejectUnauthorized: true,
          signal,
          headers: { Host: url.hostname, ...headers },
        },
        (res) => {
          const status = res.statusCode ?? 0;
          onStatus?.(status);
          if (status < 200 || status >= 300 || status === 206 || res.headers["content-encoding"]) {
            res.destroy();
            fail(
              new MediaGenerationError(
                status === 429
                  ? "rate_limit"
                  : [401, 403].includes(status)
                    ? "authentication"
                    : "provider_failure",
                !!api?.body && [400, 401, 402, 403, 404, 405, 413, 415, 422, 429].includes(status),
              ),
            );
            return;
          }
          const mime = res.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() ?? "";
          const chunks: Buffer[] = [];
          let length = 0;
          const tooLarge = () => {
            fail(new MediaGenerationError("output_limit"));
            res.destroy();
          };
          if (Number(res.headers["content-length"]) > limit) return tooLarge();
          res.on("error", fail);
          res.on("data", (chunk: Buffer) => {
            length += chunk.length;
            if (length > limit) return tooLarge();
            chunks.push(chunk);
          });
          res.once("end", () =>
            res.complete
              ? resolve({ bytes: Buffer.concat(chunks, length), mime })
              : fail(new Error()),
          );
        },
      );
      req.on("error", fail);
      req.on("socket", (socket) => {
        const tls = socket as TLSSocket;
        tls.once("secureConnect", () => {
          const actual = tls.remoteAddress;
          if (
            !tls.authorized ||
            !actual ||
            !publicPeer(actual) ||
            normalized(actual) !== normalized(target.address)
          ) {
            req.destroy(new Error());
            return;
          }
          req.end(body);
        });
      });
    });
  } catch (error) {
    if (error instanceof MediaGenerationError) throw error;
    reject();
  }
}

export async function domesticApi(
  provider: DomesticVendor,
  key: string,
  path: string,
  context: AdapterContext,
  body?: unknown,
  asyncJob = false,
): Promise<unknown> {
  const url = URL.parse(path, origins[provider]);
  if (
    !url ||
    url.origin !== origins[provider] ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    !/^\/[\w/-]+$/.test(path) ||
    path.startsWith("//") ||
    !key.trim()
  )
    reject();
  const { bytes, mime } = await pinned(
    url,
    AbortSignal.any([context.signal, AbortSignal.timeout(120000)]),
    1_000_000,
    { key, body, async: asyncJob },
  );
  if (mime !== "application/json") reject();
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    reject();
  }
}

function boxes(data: Buffer) {
  const result = new Map<string, Buffer[]>();
  let offset = 0;
  let count = 0;
  while (offset < data.length) {
    if (++count > 1024 || offset + 8 > data.length) reject();
    const size = data.readUInt32BE(offset);
    const type = data.toString("latin1", offset + 4, offset + 8);
    if (size < 8 || offset + size > data.length) reject();
    const values = result.get(type) ?? [];
    values.push(data.subarray(offset + 8, offset + size));
    result.set(type, values);
    offset += size;
  }
  return result;
}
function one(items: ReturnType<typeof boxes>, type: string) {
  const values = items.get(type);
  if (values?.length !== 1) reject();
  return values[0]!;
}
function duration(header: Buffer) {
  const v = header[0];
  if ((v !== 0 && v !== 1) || header.length < (v ? 32 : 20)) reject();
  const scale = header.readUInt32BE(v ? 20 : 12);
  const ticks = v ? Number(header.readBigUInt64BE(24)) : header.readUInt32BE(16);
  if (!scale || !Number.isSafeInteger(ticks)) reject();
  return { scale, ticks };
}
export function checkClip(bytes: Buffer, boundaryFrame = false) {
  if (bytes.toString("latin1", 4, 8) !== "ftyp") reject();
  const file = boxes(bytes);
  if (!file.get("mdat")?.some((b) => b.length) || file.has("moof")) reject();
  const movie = boxes(one(file, "moov"));
  const clock = duration(one(movie, "mvhd"));
  let videos = 0;
  for (const track of movie.get("trak") ?? []) {
    const children = boxes(track);
    const media = boxes(one(children, "mdia"));
    if (one(media, "hdlr").toString("latin1", 8, 12) !== "vide") continue;
    const trackClock = duration(one(media, "mdhd"));
    if (clock.ticks !== 4 * clock.scale || trackClock.ticks !== 4 * trackClock.scale) {
      // A four-second, 24 fps generation may include the sample at t=4.
      // Accept only that exact cadence, backed by the video sample table
      // and the matching receipt. A movie timescale can round up one tick.
      if (
        !boundaryFrame ||
        clock.ticks !== Math.ceil((97 * clock.scale) / 24) ||
        trackClock.ticks * 24 !== 97 * trackClock.scale
      )
        reject();
      const table = boxes(one(boxes(one(media, "minf")), "stbl"));
      const times = one(table, "stts");
      const sizes = one(table, "stsz");
      if (
        times.length !== 16 ||
        times.readUInt32BE(4) !== 1 ||
        times.readUInt32BE(8) !== 97 ||
        times.readUInt32BE(12) * 24 !== trackClock.scale ||
        sizes.length < 12 ||
        sizes.readUInt32BE(8) !== 97 ||
        sizes.length !== (sizes.readUInt32BE(4) ? 12 : 12 + 97 * 4)
      )
        reject();
      let total = 0;
      for (let i = 0; i < 97; i++) {
        const size = sizes.readUInt32BE(4) || sizes.readUInt32BE(12 + i * 4);
        if (!size) reject();
        total += size;
      }
      if (total > (file.get("mdat") ?? []).reduce((sum, b) => sum + b.length, 0)) reject();
    }
    const header = one(children, "tkhd");
    if (
      header.length < 84 ||
      header.readUInt32BE(header.length - 8) !== 1280 * 65536 ||
      header.readUInt32BE(header.length - 4) !== 720 * 65536
    )
      reject();
    videos++;
  }
  if (videos !== 1) reject();
}

export async function downloadDomestic(
  provider: DomesticVendor,
  raw: string,
  context: AdapterContext,
  receipt: MediaCnyReceipt,
): Promise<GeneratedMedia> {
  // An accepted and billed job remains a charge even for a bad URL, timeout or storage failure.
  await context.onMediaReceipt?.(receipt);
  let stage = "host";
  let httpStatus: number | undefined;
  try {
    const url = outputUrl(provider, raw);
    stage = "download";
    const { bytes, mime } = await pinned(
      url,
      AbortSignal.any([context.signal, AbortSignal.timeout(60000)]),
      ATTACHMENT_MAX_BYTES,
      undefined,
      (status) => {
        httpStatus = status;
      },
    );
    const kind = receipt.unit === "image" ? "image" : "video";
    const output = { bytes, mimeType: mime as GeneratedMedia["mimeType"], receipt };
    stage = "media";
    validateGeneratedMedia(output, kind);
    if (kind === "video") {
      stage = "mp4";
      checkClip(
        bytes,
        provider === "volcengine-ark" &&
          receipt.provider === provider &&
          !receipt.estimated &&
          receipt.unit === "video_token" &&
          receipt.quantity === 87300 &&
          receipt.specification === "720p/4s/24fps",
      );
    } else {
      const { default: sharp } = await import("sharp");
      const image = sharp(bytes, { limitInputPixels: 8300000, failOn: "warning" });
      const { format, width, height, pages } = await image.metadata();
      if (
        !["jpeg", "png", "webp"].includes(format) ||
        mime !== `image/${format}` ||
        (pages ?? 1) !== 1 ||
        `${width}x${height}` !== receipt.specification
      )
        reject();
      await image.resize(1, 1).raw().toBuffer();
    }
    return output;
  } catch (error) {
    if (receipt.unit === "video_token") {
      const host = URL.parse(raw)?.hostname;
      getLogger().warn("media.video_download_failed", {
        "media.job_id": context.traceId,
        stage,
        httpStatus,
        host:
          host && /^[a-z0-9-]{1,63}\.tos-cn-beijing\.i?volces\.com$/.test(host) ? host : undefined,
        code: error instanceof MediaGenerationError ? error.code : "provider_failure",
      });
    }
    if (error instanceof MediaGenerationError) throw error;
    reject();
  }
}
