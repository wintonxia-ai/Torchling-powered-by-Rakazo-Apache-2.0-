import { expect, it } from "vitest";
import { verifiedReads } from "./skill-receipts.js";

const valid = {
  runId: "run",
  callId: "call",
  skillId: "s",
  digest: "a".repeat(64),
  revision: "2",
  success: true,
};
const live = [{ skill: "s", version: valid.digest, revision: "2" }];
it("matches only successful, complete calls against the current mount", () => {
  expect(verifiedReads("run", [valid], live)).toEqual([valid]);
  expect(verifiedReads("run", [], live)).toEqual([]);
  expect(verifiedReads("run", [valid], [])).toEqual([]);
});
it.each([
  { runId: "old" },
  { callId: "" },
  { digest: "a".repeat(63) + "b" },
  { skillId: "other" },
  { success: false },
  { revision: "1" },
])("does not certify %j", (patch) => {
  expect(verifiedReads("run", [{ ...valid, ...patch }], live)).toEqual([]);
});
