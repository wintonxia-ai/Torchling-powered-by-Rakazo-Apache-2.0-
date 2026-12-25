import { expect, it } from "vitest";
import { titleIssue } from "./title-guard";

it("rejects oversized and script titles with Chinese text", () => {
  expect(titleIssue("")).toBe("请输入标题。");
  expect(titleIssue("a".repeat(201))).toBe("标题不能超过 200 个字符。");
  expect(titleIssue("<script>alert(1)</script>")).toBe("标题不能包含脚本标签或尖括号。");
  expect(titleIssue("季度方案")).toBe("");
});
