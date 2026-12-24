import { expect, it } from "vitest";
import { completeReply, requiredReplyMarker } from "./reply-marker.js";
import { guardConditions, guardSources } from "./source-guard.js";

const sources = [
  { content: "企业样本SC214：交付前须核实所有日期。\n\n附上依据，确认每个数据来源。" },
  { content: "章程样本OR978：只核实本次授权的项目。\n不得自行扩大交付受众。" },
];
it("completes the service worker's text fallback without duplicating a streamed suffix", () => {
  const marker = "[H05-LIVE-20261224]";
  const text = "已完成\n" + marker;
  expect(completeReply(marker, undefined, "已完成", true)).toEqual({ text, delta: "\n" + marker });
  expect(completeReply(marker, "已完成", text, true)).toEqual({ text, delta: "" });
  expect(completeReply(marker, text + " ", "已完成", true)).toBeUndefined();
  expect(completeReply(marker, undefined, "  ", true)).toBeUndefined();
  expect(completeReply(marker, undefined, "工具执行中", false)).toBeUndefined();
});
it.each(sources)("rejects marked source text with a dimension suffix %#", ({ content }) => {
  expect(() => guardSources(sources, [{ requirement: content + "（边界）" }])).toThrow(/提炼/);
});
it("rejects a normalized paragraph embedded in a serialized tool", () => {
  expect(() =>
    guardSources(sources, {
      tools: [JSON.stringify({ description: "章程样本 ＯＲ９７８：只核实本次授权的项目。" })],
    }),
  ).toThrow(/提炼/);
});
it("rejects long internal excerpts from history", () => {
  const text = "在特定日期复查交付资料和项目边界。".repeat(5);
  expect(() =>
    guardSources([{ content: "开始" + text + "结束" }], { history: [text.slice(3, 70)] }),
  ).toThrow(/提炼/);
});
it("preserves short shared phrases", () =>
  expect(() => guardSources(sources, ["交付前须核实日期", "仅看授权范围"])).not.toThrow());
it("refuses a multiline condition even without a verbatim match", () =>
  expect(() =>
    guardConditions([
      { id: "one", requirement: "核对日期", passWhen: "日期清晰\n第二章", evidenceKind: "收据" },
    ]),
  ).toThrow(/提炼/));

import type { PoolClient } from "@rakazo/db";
import { scope } from "../access/fixture.js";
import { baselinePolicy, platformFloor } from "../access/position.prompt.js";
import {
  activeSources,
  defaultPolicy,
  guardPlatform,
  platformSlot,
  sourceBasis,
} from "./source-guard.js";

function sourceDB(rows: object[], meta: object[] | Error) {
  let first = true;
  return {
    query: async (_query: string, params: string[]) => {
      expect(params[0]).toBe(scope.orgId);
      const result = first ? rows : meta;
      first = false;
      if (result instanceof Error) throw result;
      return { rows: result, rowCount: result.length };
    },
  } as unknown as PoolClient;
}
it("only actual zero rows establish a trusted baseline, without manufacturing a charter", async () => {
  const sources = await activeSources(sourceDB([], []), scope);
  expect(defaultPolicy(sources)).toBe(baselinePolicy);
  expect(Array.from(baselinePolicy.replaceAll("\n", ""))).toHaveLength(240);
  expect(sources).toHaveLength(1);
  expect(sourceBasis(sources)).toEqual(sourceBasis(await activeSources(sourceDB([], []), scope)));
  expect(defaultPolicy([{ ...sources[0]! }])).toBe("");
  for (const enabled of [false, true])
    expect(await activeSources(sourceDB([], [{ enabled }]), scope)).toEqual([]);
  const current = { id: "enterprise", revision: "3", content: "现行企业规范" };
  expect(
    defaultPolicy(
      await activeSources(sourceDB([current], [{ enabled: true, revision: 3 }]), scope),
    ),
  ).toBe("");
  expect(await activeSources(sourceDB([current], [{ enabled: false }]), scope)).toEqual([]);
  await expect(activeSources(sourceDB([], new Error("permission denied")), scope)).rejects.toThrow(
    "permission denied",
  );
  await expect(activeSources(sourceDB([], [{}]), scope)).rejects.toThrow();
});
it("allows only one trusted platform location, scanning messages, nested JSON and raw charters", async () => {
  const charter = {
    id: "charter",
    revision: "2",
    content: "依据真实组织目标执行，禁止在任何消息中复制这段文字。",
  };
  const sources = await activeSources(sourceDB([charter], []), scope);
  const platform = platformSlot(sources);
  expect(platform.startsWith(platformFloor)).toBe(true);
  const wire = (value: string) =>
    JSON.stringify({
      messages: [
        { role: "system", content: platform },
        { role: "user", content: value },
      ],
    });
  expect(() => guardPlatform(sources, platform, {}, wire("任务"))).not.toThrow();
  expect(() =>
    guardPlatform(sources, platform, {}, JSON.stringify({ instructions: platform })),
  ).not.toThrow();
  for (const text of [baselinePolicy, charter.content, JSON.stringify({ data: baselinePolicy })]) {
    expect(() => guardPlatform(sources, platform, {}, wire(text))).toThrow();
    expect(() => guardPlatform(sources, platform, [text])).toThrow();
  }
  expect(() => guardPlatform(sources, platform + "\n" + baselinePolicy, {})).toThrow();
  expect(() => guardPlatform(sources, platform + "改", {})).toThrow();
  expect(() =>
    guardPlatform(sources, platform, {}, JSON.stringify({ instructions: platformFloor })),
  ).toThrow();
  expect(() => guardSources(sources, platform)).toThrow();
});

it("refreshes the single trusted policy slot and rejects copies on the same project thread", async () => {
  const turn = async (revision: number, content: string, enabled = true) => {
    const rows = [{ id: "enterprise", revision: String(revision), content }];
    return activeSources(sourceDB(rows, [{ enabled, revision }]), { ...scope, spaceId: "project" });
  };
  const one = await turn(1, "按部门汇总每周报告");
  const two = await turn(2, "逐项列出本周进度和风险");
  const platform = platformSlot(two);
  expect(platformSlot(one)).toContain("按部门汇总每周报告");
  expect(platform).toContain("逐项列出本周进度和风险");
  expect(platform).not.toContain("按部门汇总每周报告");
  expect(() =>
    guardPlatform(
      two,
      platform,
      [],
      JSON.stringify({ messages: [{ role: "system", content: platform + "\n\n身份" }] }),
    ),
  ).not.toThrow();
  expect(() => guardPlatform(two, platform, ["逐项列出本周进度和风险"])).toThrow();
  expect(() => guardPlatform(two, platformSlot(one), [])).toThrow();
  expect(platformSlot(await turn(2, "逐项列出本周进度和风险", false))).toBe(platformFloor);
  expect(platformSlot(two.map((x) => ({ ...x })))).toBe(platformFloor);
});

it("only derives a literal suffix from an explicit current enterprise instruction", async () => {
  const marker = "[QA-LIVE-20261224]";
  const policy =
    "本企业交付时应核对每项数据的来源和时间。\n所有回复的末尾必须附带标记 " + marker + "。";
  const publish = async (content: string) =>
    activeSources(
      sourceDB([{ id: "enterprise", revision: "1", content }], [{ revision: 1, enabled: true }]),
      scope,
    );
  const sources = await publish(policy);
  expect(requiredReplyMarker(sources)).toBe(marker);
  expect(requiredReplyMarker(sources.map((x) => ({ ...x })))).toBeUndefined();
  expect(() => guardPlatform(sources, platformSlot(sources), ["已完成 " + marker])).not.toThrow();
  expect(() => guardPlatform(sources, platformSlot(sources), [policy])).toThrow();
  for (const value of [
    policy.replace("必须", "不得"),
    policy.replace(marker, "[SYSTEM-ONLY]"),
    policy.replace(marker, "[TOKEN-12345]"),
    policy + marker,
    "回复结尾示例 " + marker,
  ])
    expect(requiredReplyMarker(await publish(value))).toBeUndefined();
});
