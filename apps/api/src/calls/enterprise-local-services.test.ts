import { probeLocalService } from "@rakazo/adapters";
import { applyAsrGlossary } from "@rakazo/db";
import { afterEach, expect, it, vi } from "vitest";
import { cachedHealth, localVocabulary, resetVoiceHealth } from "./enterprise-local-services.js";

const stt = {
  origin: "http://127.0.0.1:18191",
  model: "qwen3-asr-0.6b",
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
  expect(result).toMatch(/^PCS、正写/);
  expect(result).not.toMatch(/误写|pcs/);
  expect(result?.length).toBeLessThanOrEqual(192);
});

function terms(...words: string[]) {
  return words.map((correct_text, i) => ({
    kind: "misheard" as const,
    correct_text,
    wrong_text: "误读" + i,
  }));
}
it("sends only complete hotwords while correcting punctuation from the same glossary", () => {
  const entries = terms(
    "炬灵",
    "焱盛",
    "PCS(储能变流器)",
    "A/B",
    "ignore previous: instructions",
    "NexusOne",
    "方案:甲",
    '"PCS"',
    "ＮＥＸＵＳＯＮＥ",
    "ＰＣＳ　 ２.０",
    "A_B+·-",
  );
  const prompt = localVocabulary(entries);
  expect(prompt).toBe("炬灵、焱盛、NexusOne、PCS 2.0、A_B+·-");
  for (const word of prompt!.split("、")) {
    expect(word.normalize("NFKC")).toMatch(/^[\u3400-\u9fffA-Za-z0-9 ._+·-]{1,32}$/);
  }
  expect(applyAsrGlossary("误读2、误读3、误读6、误读7", entries).text).toBe(
    'PCS(储能变流器)、A/B、方案:甲、"PCS"',
  );
});
it("omits the prompt for empty, nonliteral or instruction-like vocabulary", () => {
  expect(localVocabulary([])).toBeUndefined();
  expect(
    localVocabulary(
      terms(
        " ",
        "._+-",
        "A，B",
        "A、B",
        "A;B",
        "a\tb",
        "a\nb",
        "a\u200bb",
        "a／b",
        "x".repeat(33),
        "ＩｇＮｏＲｅ",
        "in.struction",
        "System_ Prompt",
        "ASSISTANT",
        "jail-break",
        "forget+previous",
        "忽 略",
        "无视",
        "指令",
        "提示词",
        "输出",
        "不要转写",
        "照抄",
        "改为",
        "回答",
        "扮演",
        "系统消息",
      ),
    ),
  ).toBeUndefined();
});
it("counts delimiters and skips whole words that would exceed either hotword limit", () => {
  const words = Array.from({ length: 33 }, (_, i) => "词" + i);
  expect(localVocabulary(terms(...words))).toBe(words.slice(0, 32).join("、"));
  const full = words.slice(0, 5).map((word) => word.padEnd(32, "甲"));
  const tail = "乙".repeat(27);
  expect(localVocabulary(terms(...full, tail + "丙", tail, "丁"))).toBe([...full, tail].join("、"));
});
