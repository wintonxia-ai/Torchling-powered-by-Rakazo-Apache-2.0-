export const DEFAULT_CNY_PER_USD = 6.8;
export const callLabels = {
  enterpriseCalls: "企业自定义单价",
  officialCalls: "官方内置人民币参考价",
  snapshotCalls: "账单快照",
  usdCalls: "美元折算",
  scriptedCalls: "模拟调用",
} as const;
export type UsageRow = {
  uid: string;
  family: string;
  model: string;
  calls: number;
  tokens: string;
  cny: string;
  usd: string;
  missingTokens: number;
  unpriced: number;
  cnyCalls: number;
  missingUsage: number;
  missingRate: number;
  inconsistentUsage: number;
} & Record<keyof typeof callLabels, number>;
export const currency = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
  maximumFractionDigits: 8,
});

export function usageTotals(rows: UsageRow[], rate = DEFAULT_CNY_PER_USD) {
  return rows.reduce(
    (a, r) => ({
      tokens: a.tokens + BigInt(r.tokens),
      calls: a.calls + r.calls,
      cny: a.cny + Number(r.cny) + Number(r.usd) * rate,
      pending: a.pending + r.unpriced,
      missing: a.missing + r.missingTokens,
      usdCalls: a.usdCalls + (r.usdCalls ?? 0),
      cnyCalls: a.cnyCalls + (r.cnyCalls ?? 0),
      missingRate: a.missingRate + (r.missingRate ?? 0),
      missingUsage: a.missingUsage + (r.missingUsage ?? 0),
      inconsistentUsage: a.inconsistentUsage + (r.inconsistentUsage ?? 0),
    }),
    {
      tokens: 0n,
      calls: 0,
      cny: 0,
      pending: 0,
      missing: 0,
      usdCalls: 0,
      cnyCalls: 0,
      missingUsage: 0,
      missingRate: 0,
      inconsistentUsage: 0,
    },
  );
}
