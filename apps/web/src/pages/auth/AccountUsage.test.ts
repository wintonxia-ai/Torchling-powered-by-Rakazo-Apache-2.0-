import { expect, it } from "vitest";
import { usageTotals } from "./AccountUsage";

it("adds only the USD remainder at the display rate and keeps missing prices visible", () => {
  const a = { uid:"a",family:"A",model:"m",calls:1,tokens:"12",cny:"0.35",usd:"0",missingTokens:0,unpriced:0 };
  const b = {...a,uid:"b",calls:2,tokens:"34",cny:"0",usd:"0.1",unpriced:1};
  const result=usageTotals([a,b],7);
  expect(result).toMatchObject({tokens:46n,calls:3,pending:1});
  expect(result.cny).toBeCloseTo(1.05);
  expect(usageTotals([a],8).cny).toBe(0.35);
});
