import type { MediaCnyReceipt } from "@rakazo/adapter-kit";
import { MediaGenerationError } from "@rakazo/adapter-kit";
import type { MediaModelList } from "../../media/media-models.js";

export const domesticCatalog = {
  dashscope: {
    image: [
      "qwen-image-3.0-pro",
      "wan2.7-image",
      "wan2.6-t2i",
      "wan2.2-t2i-flash",
      "wan2.2-t2i-plus",
    ],
    video: ["happywan", "happywan-prime", "wan3.0-video-prime"],
  },
  "volcengine-ark": {
    image: [
      "doubao-seedream-5-5-261028",
      "doubao-seedream-5-0-pro-260628",
      "doubao-seedream-5-0-flash-260915",
    ],
    video: ["doubao-seedance-2-6-flash-261215", "doubao-seedance-2-6-261215"],
  },
} as const;
export type DomesticVendor = keyof typeof domesticCatalog;
export const PREMIUM_VIDEO = "doubao-seedance-2-6-261215";
const aliases = new Map(
  Object.entries({
    "doubao-seed-2.2-turbo": "doubao-seed-2-2-turbo-261215",
    "doubao-seedream-5.0-pro": "doubao-seedream-5-0-pro-260628",
    "doubao-seedream-5.5": "doubao-seedream-5-5-261028",
    "doubao-seedream-5.0-flash": "doubao-seedream-5-0-flash-260915",
    "doubao-seedance-2.6-flash": "doubao-seedance-2-6-flash-261215",
    "doubao-seedance-2.6": "doubao-seedance-2-6-261215",
  }),
);
export function publishedId(id: string) {
  return aliases.get(id.toLowerCase()) ?? id;
}
export const premiumVideo = (id?: string | null) =>
  !!id && publishedId(id.toLowerCase()) === PREMIUM_VIDEO;
export const unknownSeedance = (id: string) =>
  /doubao-seedance/i.test(id) &&
  !domesticCatalog["volcengine-ark"].video.some((v) => v === publishedId(id));
export const TARIFF_VERSION = "cn-beijing-2026-12-23";
export type DomesticOptions = {
  apiKey: string;
  imageModel?: string;
  videoModel?: string;
  /** Only supplied from the server-side enterprise connection. */
  sku?: string;
  imageSize?: string;
  allowPremiumVideo?: boolean;
};
export const isDomestic = (provider: string): provider is DomesticVendor =>
  Object.hasOwn(domesticCatalog, provider);

export function domesticKind(provider: string, model: string, sku = model) {
  if (!isDomestic(provider)) return;
  if (unknownSeedance(model) || unknownSeedance(sku)) return;
  model = publishedId(model);
  sku = publishedId(sku);
  const entry = domesticCatalog[provider];
  const known = (kind: "image" | "video", id: string) => entry[kind].some((v) => v === id);
  if (model !== sku) {
    // Never allow a remap of a known or premium SKU, even if it looks like a dated alias.
    if (known("image", model.toLowerCase()) || known("video", model.toLowerCase())) return;
    const endpoint = provider === "volcengine-ark" && /^ep-[a-zA-Z0-9-]{1,120}$/.test(model);
    if (provider === "volcengine-ark" && !endpoint) return;
    const revision = model.startsWith(`${sku}-`) && /^\d{6,8}$/.test(model.slice(sku.length + 1));
    const alias =
      !/^(?:ep-|(?:.*\/)?doubao-seedance-2\.6|[a-z]+:)/i.test(model) &&
      model.length <= 512 &&
      model.split("/").every((part) => /^[\p{L}\p{N}_@+-][\p{L}\p{M}\p{N}_.@+:-]*$/u.test(part));
    if (!endpoint && !alias && (!revision || sku === PREMIUM_VIDEO)) return;
  }
  if (known("image", sku)) return "image" as const;
  if (known("video", sku)) return "video" as const;
  return;
}

export function domesticList(provider: DomesticVendor, kind: "image" | "video"): MediaModelList {
  const items = domesticCatalog[provider][kind]
    .filter((id) => !premiumVideo(id) && id !== "wan2.7-image")
    .map((id) => ({ id, label: id }));
  return { defaultModel: items[0]!, models: async () => items };
}

export function imageSizeForRate(sku: string, rate: number) {
  const prices = imageTiers[publishedId(sku)];
  if (!prices) return;
  return Object.keys(prices).find((size) => prices[size]! / 1e6 === rate);
}

const imageTiers: Record<string, Record<string, number>> = {
  "qwen-image-3.0-pro": { "1024x1024": 250000, "2048x2048": 500000 },
  "wan2.6-t2i": { "1024x1024": 200000 },
  "wan2.2-t2i-flash": { "1024x1024": 140000 },
  "wan2.2-t2i-plus": { "1024x1024": 200000 },
  "doubao-seedream-5-5-261028": { "1536x1536": 130000, "2048x2048": 230000, "2880x2880": 520000 },
  "doubao-seedream-5-0-pro-260628": { "1536x1536": 300000, "2048x2048": 600000 },
  "doubao-seedream-5-0-flash-260915": { "2048x2048": 120000 },
};

export function domesticPrice(
  provider: DomesticVendor,
  kind: "image" | "video",
  sku: string,
  size?: string,
  reportedTokens?: number,
): MediaCnyReceipt {
  sku = publishedId(sku);
  if (domesticKind(provider, sku) !== kind) throw new MediaGenerationError("unsupported");
  const base = {
    provider,
    sku,
    version: TARIFF_VERSION,
    source: "official-list",
    estimated: false,
  };
  if (kind === "video") {
    if (provider === "dashscope") {
      const micros = sku === "happywan" ? 600000 : 900000;
      return {
        ...base,
        unit: "second",
        quantity: 4,
        rate: micros / 1e6,
        microsCny: micros * 4,
        specification: "720P/4s",
      };
    }
    const rate = premiumVideo(sku) ? 70 : 28;
    // One 16:9 clip, no input video. Reserve whole token blocks rounded up,
    // including an extra boundary frame. Only completion_tokens settles the hold.
    const quantity = reportedTokens ?? Math.ceil((1280 * 720 * (4 * 24 + 1)) / 1024);
    if (!Number.isSafeInteger(quantity * rate) || quantity <= 0)
      throw new MediaGenerationError("provider_failure");
    return {
      ...base,
      estimated: reportedTokens === undefined,
      source: reportedTokens === undefined ? "resolution-bound" : "usage.completion_tokens",
      unit: "video_token",
      quantity,
      rate,
      microsCny: quantity * rate,
      specification: "720p/4s/24fps",
    };
  }
  const prices = imageTiers[sku];
  if (!prices) throw new MediaGenerationError("unsupported");
  const specification =
    size ?? (sku === "doubao-seedream-5-0-pro-260628" ? "2048x2048" : Object.keys(prices)[0]!);
  const micros = prices[specification];
  if (typeof micros !== "number") throw new MediaGenerationError("unsupported");
  return {
    ...base,
    unit: "image",
    quantity: 1,
    rate: micros / 1e6,
    microsCny: micros,
    specification,
  };
}

export function domesticModels(provider: DomesticVendor, options: DomesticOptions) {
  const resolve = (kind: "image" | "video", model: string | undefined) => {
    const id = publishedId(model ?? domesticCatalog[provider][kind][0]);
    const sku = publishedId((model && options.sku) || id);
    if (domesticKind(provider, id, sku) !== kind) throw new MediaGenerationError("unsupported");
    return { id, sku, quote: domesticPrice(provider, kind, sku, options.imageSize) };
  };
  const image = resolve("image", options.imageModel),
    video = resolve("video", options.videoModel);
  return { image, video, priceCny: { image: image.quote, video: video.quote } };
}
