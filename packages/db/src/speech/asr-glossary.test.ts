import { expect, it, vi } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { applyAsrGlossary, defaultAsrGlossary } from "./apply-asr-glossary.js";
import { correctVoiceTranscript } from "./asr-glossary.js";

const pair = (wrong_text: string, correct_text: string) => ({
  kind: "misheard" as const,
  wrong_text,
  correct_text,
});

it("prefers the longest literal once and never feeds output back into the matcher", () => {
  const input = [pair("聚灵", "短"), pair("聚灵助手", "内克萨斯"), pair("内克萨斯", "聚灵助手")];
  expect(applyAsrGlossary("🎙聚灵助手和内克萨斯", input)).toEqual({
    text: "🎙内克萨斯和聚灵助手",
    replacements: [
      { from: "聚灵助手", to: "内克萨斯" },
      { from: "内克萨斯", to: "聚灵助手" },
    ],
  });
});

it("preserves word boundaries, spelling pins, literal symbols and overrides", () => {
  const input = [
    pair("巨灵", "个人"),
    pair("巨灵", "组织"),
    pair("", "坏"),
    pair("a+b", "$&"),
    ...defaultAsrGlossary(),
  ];
  expect(
    applyAsrGlossary("巨灵 聚灵 燕盛 岩盛 内克萨斯 nexusone NexusOne myNexusOne2 a+b", input),
  ).toEqual({
    text: "个人 炬灵 焱盛 焱盛 NexusOne NexusOne NexusOne myNexusOne2 $&",
    replacements: [
      { from: "巨灵", to: "个人" },
      { from: "聚灵", to: "炬灵" },
      { from: "燕盛", to: "焱盛" },
      { from: "岩盛", to: "焱盛" },
      { from: "内克萨斯", to: "NexusOne" },
      { from: "nexusone", to: "NexusOne" },
      { from: "a+b", to: "$&" },
    ],
  });
  expect(
    applyAsrGlossary("NexusOne", [
      { kind: "pin", wrong_text: "内克", correct_text: "NexusOne" },
      pair("NexusOne", "错误"),
    ]).text,
  ).toBe("NexusOne");
});
it("falls back when the optional capability is not installed and skips silence", async () => {
  const $transaction = vi.fn().mockRejectedValue(new Error("offline"));
  const prisma = { $transaction } as unknown as PrismaClient;
  const actor = { userId: "listener", spaceId: "space" };
  expect((await correctVoiceTranscript(prisma, actor, "聚灵")).text).toBe("炬灵");
  expect((await correctVoiceTranscript(prisma, actor, "  ")).text).toBe("  ");
  expect($transaction).toHaveBeenCalledOnce();
});
