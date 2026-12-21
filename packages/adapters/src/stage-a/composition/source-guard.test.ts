import { expect, it } from "vitest";
import { guardConditions, guardSources } from "./source-guard.js";

const sources = [
  { content: "企业样本SC214：交付前须核实所有日期。\n\n附上依据，确认每个数据来源。" },
  { content: "章程样本OR978：只核实本次授权的项目。\n不得自行扩大交付受众。" },
];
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
