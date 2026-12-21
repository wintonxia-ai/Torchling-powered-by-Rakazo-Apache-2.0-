import { describe, expect, it } from "vitest";
import { measuredUsage, usage } from "./composer-context.js";
import { reviewFailure } from "./terminal-review.js";

describe("terminal dispatch results", () => {
  it.each([
    ["pending", "pending_approval", 409, "待人工批准"],
    ["denied", "forbidden", 403, "无权"],
    ["rejected", "rejected", 403, "已被拒绝"],
    ["expired", "expired", 409, "超时"],
    ["cancelled", "cancelled", 409, "取消"],
    ["constructor", "unavailable", 503, "暂不可用"],
  ] as const)("distinguishes %s", (input, status, http, label) => {
    expect(reviewFailure(input)).toMatchObject({
      status,
      http,
      error: expect.stringContaining(label),
    });
  });
  it("allows only affirmative results", () => {
    for (const x of ["approved", "automatic"]) expect(reviewFailure(x)).toBeUndefined();
    for (const x of [false, undefined, null, "pending_approval", {}])
      expect(reviewFailure(x)?.http).toBe(503);
  });
});
describe("model usage", () => {
  const base = usage(1000, "人设", "摘要", [], "t");
  const model = { id: "deepseek-chat", provider: "deepseek" };
  const sample = {
    model: model.id,
    provider: model.provider,
    at: "t",
    promptTokens: 300,
    totalTokens: 401,
  };
  it("uses a matching model measurement once", () => {
    expect(measuredUsage(base, sample, model)).toMatchObject({
      usageSource: "model_usage",
      promptTokens: 300,
      totalTokens: 401,
      usedTokens: 300,
      remainingTokens: 700,
      remainingPercent: 70,
      estimated: false,
    });
    expect(
      measuredUsage(base, { ...sample, promptTokens: 1001, totalTokens: 1010 }, model)
        .remainingPercent,
    ).toBe(0);
  });
  it("does not carry an invalidated or mismatched measurement forward", () => {
    for (const s of [
      undefined,
      null,
      { ...sample, totalTokens: 1 },
      { ...sample, model: "other" },
      { ...sample, provider: "other" },
    ]) {
      expect(measuredUsage(base, s, model)).toMatchObject({
        usageSource: "estimated",
        usedTokens: base.usedTokens,
        promptTokens: null,
        totalTokens: null,
      });
    }
  });
});
