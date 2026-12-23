import { probeLocalService } from "@rakazo/adapters";
import { afterEach, expect, it, vi } from "vitest";
import { cachedHealth, localVocabulary, resetVoiceHealth } from "./enterprise-local-services.js";

const stt = {
  origin: "http://127.0.0.1:18181",
  model: "sensevoice-small-int8",
  version: "1",
  credential: "company-stt",
} as const;
afterEach(() => {
  vi.useRealTimers();
  resetVoiceHealth();
});
it("coalesces authenticated checks for 20 seconds per binding", async () => {
  vi.useFakeTimers();
  const probe = vi.fn(async () => "verified" as const);
  const call = () => cachedHealth(stt, "one", probe);
  await Promise.all([call(), call(), call()]);
  expect(probe).toHaveBeenCalledOnce();
  await cachedHealth(stt, "two", probe);
  expect(probe).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(20001);
  await call();
  expect(probe).toHaveBeenCalledTimes(3);
});
it("keeps readiness unauthenticated and rejects mismatched identities and unpinned targets", async () => {
  const send = vi.fn(async () => Response.json({ data: [{ id: stt.model }] }));
  expect(
    await probeLocalService(
      { ...stt, origin: "https://example.invalid" } as unknown as typeof stt,
      undefined,
      send,
    ),
  ).toBe("offline");
  expect(send).not.toHaveBeenCalled();
  expect(await probeLocalService(stt, undefined, send)).toBe("reachable");
  expect(send).toHaveBeenCalledExactlyOnceWith(
    stt.origin + "/readyz",
    expect.objectContaining({ method: "GET", redirect: "error" }),
  );
  expect(await probeLocalService(stt, "a".repeat(64), send)).toBe("reachable");
});
it("verifies the signed STT and actual embedding vectors separately", async () => {
  const embed = {
    origin: "http://127.0.0.1:18182",
    model: "bge-small-zh-v1.5",
    version: "1",
    credential: "MODEL_LOCAL_EMBED_TOKEN",
    token: "b".repeat(64),
  } as const;
  for (const target of [stt, embed]) {
    const send = vi
      .fn()
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(
        Response.json(
          {
            model: target.model,
            data: [0, 1].map((index) => ({
              id: target.model,
              index,
              embedding: Array(512).fill(1),
            })),
          },
          { headers: { "x-local-model": target.model, "x-local-version": "1" } },
        ),
      );
    expect(await probeLocalService(target, "a".repeat(64), send)).toBe("verified");
  }
});
it("prioritizes canonical pins, deduplicates and bounds vocabulary", () => {
  const result = localVocabulary(
    ["正写", "PCS", ...Array.from({ length: 120 }, (_, i) => "项目名称" + i), "pcs"].map(
      (correct_text, i) => ({
        kind: i === 1 ? "pin" : "misheard",
        correct_text,
        wrong_text: "误写",
      }),
    ),
  );
  expect(result.startsWith("PCS、正写")).toBe(true);
  expect(result).not.toMatch(/误写|pcs/);
  expect(result.length).toBeLessThanOrEqual(500);
});
