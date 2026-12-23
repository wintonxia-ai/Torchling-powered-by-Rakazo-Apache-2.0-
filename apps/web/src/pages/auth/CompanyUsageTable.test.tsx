// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { UsageRow } from "./AccountUsage";
import { CompanyUsageTable } from "./CompanyUsageTable";

vi.mock("../settings/UsageSettingsPanel", () => ({ UsageSettingsPanel: () => null }));
const domestic: UsageRow = {
  uid: "a",
  family: "MiMo",
  model: "mimo-v2.6-flash",
  calls: 16,
  tokens: "2200",
  cny: "3",
  usd: "0",
  missingTokens: 3,
  unpriced: 3,
  usdCalls: 0,
  cnyCalls: 13,
  officialCalls: 11,
  snapshotCalls: 1,
  enterpriseCalls: 1,
  scriptedCalls: 0,
  missingUsage: 3,
  missingRate: 0,
  inconsistentUsage: 0,
};
const usd = {
  ...domestic,
  model: "gpt-4o",
  family: "其他模型",
  calls: 1,
  cny: "0",
  usd: "1",
  missingTokens: 0,
  unpriced: 0,
  usdCalls: 1,
  cnyCalls: 0,
  officialCalls: 0,
  enterpriseCalls: 0,
  snapshotCalls: 0,
  missingUsage: 0,
};
it.each([
  { mode: "CNY", rows: [domestic], rate: false },
  { mode: "zero USD", rows: [{ ...usd, usd: "0" }], rate: true },
  { mode: "USD", rows: [usd], rate: true },
  {
    mode: "mixed",
    rows: [
      domestic,
      usd,
      {
        ...domestic,
        model: "other",
        cny: "0",
        calls: 2,
        unpriced: 2,
        officialCalls: 0,
        enterpriseCalls: 0,
        snapshotCalls: 0,
        cnyCalls: 0,
        missingRate: 1,
        missingUsage: 0,
        inconsistentUsage: 1,
      },
    ],
    rate: true,
  },
])("explains $mode from call counts", async ({ rows, rate, mode }) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        rows,
        people: [{ id: "a", name: "成员", email: "" }],
        self: "a",
        enterprise: true,
        referencePeriod: { start: "2026-12-07", end: "2027-01-01" },
      }),
    ),
  );
  const host = document.createElement("div"),
    root = createRoot(host);
  try {
    await act(async () => root.render(<CompanyUsageTable enterpriseOnly />));
    const input = host.querySelector<HTMLInputElement>('[aria-label="美元折算汇率"]');
    expect(input?.value).toBe(rate ? "6.8" : undefined);
    expect(host.textContent).toContain(rate ? "1 USD = 6.8 CNY" : "当前周期无海外美元模型调用");
    expect(host.textContent).toContain("2027-01-01");
    await act(async () => host.querySelector<HTMLButtonElement>("tbody button")!.click());
    if (rows.includes(domestic))
      for (const text of ["3 笔用量未回传", "官方内置人民币参考价", "企业自定义单价", "账单快照"])
        expect(host.textContent).toContain(text);
    if (mode === "mixed") {
      expect(host.textContent).toContain("待补单价");
      expect(host.textContent).toContain("用量不一致");
      expect(host.textContent).toContain("9.80");
    }
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
