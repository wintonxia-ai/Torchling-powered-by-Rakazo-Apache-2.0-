import type { EnterpriseModelMetadata, EnterprisePreset } from "@rakazo/contracts";
import { EnterpriseModelIdSchema, OPENAI_COMPATIBLE_PROVIDER_ID } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { enterpriseMediaKind } from "../media/media-sources.js";

import {
  domesticKind,
  isDomestic,
  publishedId,
  unknownSeedance,
} from "../providers/media/domestic-media-catalog.js";

export { ENTERPRISE_MEDIA_SLOTS } from "@rakazo/contracts";

const vendors = {
  dashscope: { name: "阿里云百炼", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  "volcengine-ark": { name: "火山引擎方舟", baseUrl: "https://ark.cn-beijing.volces.com/api/v3" },
};
function vision(
  vendor: keyof typeof vendors,
  modelId: string,
  priceCny?: EnterprisePreset["priceCny"],
): EnterprisePreset {
  return {
    ...vendors[vendor],
    provider: OPENAI_COMPATIBLE_PROVIDER_ID,
    modelId,
    supportsImages: true,
    priceCny,
  };
}
function media(
  provider: keyof typeof vendors,
  mediaKind: "image" | "video",
  modelId: string,
  premium = false,
): EnterprisePreset {
  return {
    name: vendors[provider].name,
    provider,
    modelId,
    mediaKind,
    supportsImages: false,
    premium,
  };
}
export const enterprisePresets: EnterprisePreset[] = [
  vision("dashscope", "qwen4-35b-a3b", { inputPerMillion: 0.4, outputPerMillion: 2.4 }),
  vision("dashscope", "qwen3.8-flash", { inputPerMillion: 0.8, outputPerMillion: 2.7 }),
  vision("dashscope", "qwen4-max"),
  media("dashscope", "image", "qwen-image-3.0-pro"),
  media("dashscope", "image", "wan2.7-image"),
  media("dashscope", "video", "happywan"),
  media("dashscope", "video", "happywan-prime"),
  media("dashscope", "video", "wan3.0-video-prime"),
  vision("volcengine-ark", "doubao-seed-evolving"),
  vision("volcengine-ark", "doubao-seed-2-2-turbo-261215"),
  media("volcengine-ark", "image", "doubao-seedream-5-5-261028"),
  media("volcengine-ark", "image", "doubao-seedream-5-0-pro-260628"),
  media("volcengine-ark", "image", "doubao-seedream-5-0-flash-260915"),
  media("volcengine-ark", "video", "doubao-seedance-2-6-flash-261215"),
  media("volcengine-ark", "video", "doubao-seedance-2-6-261215", true),
];

type Spec = {
  provider: string;
  modelId: string;
  baseUrl?: string;
} & Partial<EnterpriseModelMetadata>;
function reject(message: string): never {
  throw new ClientError("BAD_REQUEST", message);
}
const preset = (id?: string) =>
  enterprisePresets.find((p) => p.modelId === publishedId(id?.toLowerCase() ?? ""));

/** Called only for an authorized pool write. Pricing and the authorizer never come from a run request. */
export function enterpriseOptions(
  spec: Spec,
  admin: string,
  version: string,
  allowLock = false,
): EnterpriseModelMetadata {
  const { provider, modelId, sku, baseUrl, priceCny } = spec;
  if (!EnterpriseModelIdSchema.safeParse(modelId).success) reject("模型 ID 无效");
  const known = preset(modelId);
  const bound = preset(sku);
  const selected = known ?? bound;
  if (sku && (!bound || (known && known !== bound))) reject("请核对接入点所绑定的模型");
  if (
    selected &&
    (provider !== selected.provider ||
      (baseUrl?.replace(/\/$/, "") || undefined) !== selected.baseUrl)
  )
    reject("模型与官方供应商或接口地址不匹配");
  const existing = enterpriseMediaKind(provider, modelId);
  const mediaKind = spec.mediaKind ?? selected?.mediaKind ?? existing;
  if (
    (selected && selected.mediaKind !== mediaKind) ||
    (existing && existing !== mediaKind) ||
    (Object.hasOwn(vendors, provider) && !mediaKind) ||
    (mediaKind &&
      ((!Object.hasOwn(vendors, provider) && !existing) || !!baseUrl || spec.supportsImages))
  )
    reject("请核对供应商及图片或视频用途");
  if (
    unknownSeedance(modelId) ||
    (provider === "volcengine-ark" &&
      selected?.mediaKind &&
      !domesticKind(provider, modelId, selected.modelId))
  )
    reject("请使用官方视频型号或绑定接入点");
  if (mediaKind && /^ep-/i.test(modelId) && !bound) reject("媒体接入点须绑定已核实的模型");
  if (selected?.premium && !spec.premiumEnabled && !allowLock)
    reject("高端影视视频档需管理员显式解锁");
  if (spec.premiumEnabled && !selected?.premium) reject("此模型无需高端授权");
  if (priceCny) {
    const {
      inputPerMillion,
      outputPerMillion,
      perSecond,
      perImage,
      perMillionVideoTokens,
      validUntil,
    } = priceCny;
    if (
      (mediaKind && (inputPerMillion !== undefined || outputPerMillion !== undefined)) ||
      (mediaKind !== "image" && perImage !== undefined) ||
      (mediaKind !== "video" && (perSecond !== undefined || perMillionVideoTokens !== undefined)) ||
      (perSecond !== undefined && perMillionVideoTokens !== undefined) ||
      (validUntil && Date.parse(validUntil) <= Date.now())
    )
      reject("单价单位或有效期无效");
  }
  return {
    supportsImages: spec.supportsImages ?? selected?.supportsImages ?? false,
    ...(mediaKind ? { mediaKind } : {}),
    ...(selected ? { sku: selected.modelId } : {}),
    ...(priceCny ? { priceCny, priceVersion: version } : {}),
    ...(selected?.premium
      ? spec.premiumEnabled
        ? { premiumEnabled: true, premiumEnabledBy: admin }
        : { premiumEnabled: false }
      : {}),
  };
}

/** Missing bindings on new opaque IDs cannot authorize a charge. */
export function authorizedEnterpriseMedia(
  provider: string,
  modelId: string,
  info: EnterpriseModelMetadata | undefined,
) {
  if (
    unknownSeedance(modelId) ||
    (isDomestic(provider) && info?.sku && !domesticKind(provider, modelId, info.sku))
  )
    return;
  const legacy = enterpriseMediaKind(provider, modelId);
  const selected = preset(info?.sku ?? modelId);
  if (!selected) {
    if (legacy && !info?.sku && !preset(modelId)?.premium) return legacy;
    if (!Object.hasOwn(vendors, provider) || !info?.mediaKind || info.sku || /^ep-/i.test(modelId))
      return undefined;
    return info.mediaKind;
  }
  if (
    selected.provider !== provider ||
    !selected.mediaKind ||
    info?.mediaKind !== selected.mediaKind ||
    (preset(modelId) && preset(modelId) !== selected) ||
    (selected.premium && (!info.premiumEnabled || !info.premiumEnabledBy?.trim()))
  )
    return undefined;
  return selected.mediaKind;
}

export function enterpriseMediaPurpose(provider: string, modelId: string) {
  return preset(modelId)?.mediaKind ?? enterpriseMediaKind(provider, modelId);
}
