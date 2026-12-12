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
};
export const currency = new Intl.NumberFormat("zh-CN", {
  style: "currency", currency: "CNY", maximumFractionDigits: 8,
});

export function usageTotals(rows: UsageRow[], rate: number) {
  return rows.reduce((a,r)=>({
    tokens:a.tokens+BigInt(r.tokens), calls:a.calls+r.calls,
    cny:a.cny+Number(r.cny)+Number(r.usd)*rate,
    pending:a.pending+r.unpriced, missing:a.missing+r.missingTokens,
  }), {tokens:0n,calls:0,cny:0,pending:0,missing:0});
}
