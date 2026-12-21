import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { WindowReading } from "./WindowDetails";
import { WindowDetails } from "./WindowDetails";

const sample: WindowReading = {
  totalWindow: 12000,
  outputReserve: 2000,
  maxTokens: 10000,
  usedTokens: 7000,
  remainingTokens: 3000,
  threshold: 0.8,
  usageSource: "model_usage",
};
it.each(["estimated", "model_usage"] as const)(
  "renders all five window quantities and the %s source",
  (usageSource) => {
    const html = renderToStaticMarkup(<WindowDetails data={{ ...sample, usageSource }} />);
    expect(html.match(/<dt>/g)).toHaveLength(5);
    for (const [term, n] of [
      ["总窗口", "12,000"],
      ["输出预留", "2,000"],
      ["可用输入 W", "10,000"],
      ["已用 U", "7,000"],
      ["余量", "3,000"],
    ])
      expect(html).toMatch(new RegExp("<dt>" + term + "</dt><dd[^>]*>" + n + "</dd>"));
    expect(html).toContain(usageSource === "estimated" ? "输入估算" : "上轮厂商实测");
    expect(html).not.toContain(usageSource === "estimated" ? "厂商实测" : "输入估算");
    expect(html).toContain("80%");
  },
);
it("never substitutes a prior total for an inconsistent or missing input budget", () => {
  expect(
    renderToStaticMarkup(<WindowDetails data={{ ...sample, outputReserve: 3000 }} />),
  ).toContain("窗口数据待更新");
});
