import type { AgentUsage } from "@rakazo/adapter-kit";

export const verifiedUsdProviders = [
  "openai",
  "openrouter",
  "anthropic",
  "google",
  "xai",
  "groq",
  "mistral",
];

// The same accounting convention in both directions, rounded up per call.
const cnyTenthsPerUsd = 68;
export function cnyMicrosToUsd(micros: number) {
  if (!Number.isSafeInteger(micros) || micros < 0 || !Number.isSafeInteger(micros * 10))
    throw Error("无效人民币用量");
  return Math.ceil((micros * 10) / cnyTenthsPerUsd);
}

export function usdMicrosToCny(micros: number) {
  if (
    !Number.isSafeInteger(micros) ||
    micros < 0 ||
    !Number.isSafeInteger(micros * cnyTenthsPerUsd)
  )
    throw Error("无效美元用量");
  return Math.ceil((micros * cnyTenthsPerUsd) / 10);
}

export interface TokenRate {
  provider: string;
  sku: string;
  version: string;
  source: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export function referenceTokenRate(
  provider: string,
  model: string,
  officialOrigin: string | undefined,
  at: Date,
): TokenRate | undefined {
  const local = new Date(at.getTime() + 8 * 3600_000);
  const day = local.toISOString().slice(0, 10);
  if (day < "2026-12-23" || day >= "2027-01-01") return;
  const id =
    !officialOrigin && model.toLowerCase().startsWith(provider + "/")
      ? model.toLowerCase().slice(provider.length + 1)
      : model.toLowerCase();
  const vendor = officialOrigin ?? provider;
  // Standard Beijing endpoints only. No audio, explicit cache storage or subscription tariffs.
  const rates: Record<string, readonly [number, number, number]> = {
    "dashscope/qwen4-35b-a3b": [0.4, 2.4, 0.4],
    "dashscope/qwen3.8-flash": [0.8, 2.7, 0.8],
    "dashscope/qwen4-max": [10, 30, 10],
    "volcengine-ark/doubao-seed-evolving": [3, 15, 0.15],
    "volcengine-ark/doubao-seed-2.2-turbo": [3, 15, 0.15],
    "xiaomi/mimo-v2.6-pro": [3, 6, 0.025],
    "xiaomi/mimo-v2.6-flash": [1, 2, 0.02],
    "xiaomi/mimo-v2.6-pro-ultraspeed": [30, 60, 0.25],
    "zhipu/glm-5.3-flash": [0.8, 2.8, 0.23],
    "deepseek/deepseek-v4-pro": [4.5, 13.5, 0.15],
  };
  const alias =
    vendor === "deepseek" &&
    [
      "deepseek-flash",
      "deepseek-v4-flash",
      "deepseek-v4-flash-vision-exp",
      "deepseek-chat",
      "deepseek-reasoner",
    ].includes(id);
  const pair = alias ? ([1, 4, 0.02] as const) : rates[vendor + "/" + id];
  if (!pair || (!officialOrigin && (vendor === "dashscope" || vendor === "volcengine-ark"))) return;
  const hour = local.getUTCHours();
  const peak =
    vendor === "deepseek" &&
    local.getUTCDay() >= 1 &&
    local.getUTCDay() <= 5 &&
    ((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18))
      ? 2
      : 1;
  return {
    provider: vendor,
    sku: model,
    version: "2026-12-23",
    source: "official-reference",
    input: pair[0] * peak,
    output: pair[1] * peak,
    cacheRead: pair[2] * peak,
    cacheWrite: pair[0] * peak,
  };
}

/** Pi excludes cache reads and writes from input. Output already includes reasoning. */
export function tokenMicrosCny(rate: TokenRate, usage: AgentUsage): number | undefined {
  const {
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: read,
    cacheWriteTokens: write,
    totalTokens: total,
  } = usage;
  if (input == null || output == null) return;
  const tokens = [input, output, read ?? 0, write ?? 0];
  const sum = tokens.reduce((a, b) => a + b, 0);
  if (
    !sum ||
    !tokens.every((t) => Number.isSafeInteger(t) && t >= 0) ||
    (total != null && total !== sum) ||
    (usage.reasoningTokens ?? 0) > output ||
    (usage.cacheWrite1hTokens ?? 0) > (write ?? 0)
  )
    return;
  const rates = [rate.input, rate.output, rate.cacheRead, rate.cacheWrite];
  const value = rates.reduce(
    (cost, price, i) => cost + BigInt(Math.round(price * 1e6)) * BigInt(tokens[i]!),
    0n,
  );
  const micros = Number((value + 999_999n) / 1_000_000n);
  return Number.isSafeInteger(micros) && micros >= 0 ? micros : undefined;
}

export function nativeTokenUsage(
  rate: TokenRate,
  usage: AgentUsage,
  kind: "vision" | "chat",
): AgentUsage {
  const micros = tokenMicrosCny(rate, usage);
  return {
    ...usage,
    currency: "cny",
    costUsd: null,
    costSource: micros === undefined ? null : rate.source,
    pricingVersion: rate.version,
    pricingSnapshot: {
      ...rate,
      kind,
      unit: "million_tokens",
      quantity: {
        input: usage.inputTokens,
        output: usage.outputTokens,
        cacheRead: usage.cacheReadTokens,
        cacheWrite: usage.cacheWriteTokens,
      },
      estimated: rate.source !== "enterprise",
      ...(micros === undefined ? {} : { costCny: micros / 1e6 }),
    },
  };
}
