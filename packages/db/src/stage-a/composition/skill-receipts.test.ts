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
  { digest: `${"a".repeat(63)}b` },
  { skillId: "other" },
  { success: false },
  { revision: "1" },
])("does not certify %j", (patch) => {
  expect(verifiedReads("run", [{ ...valid, ...patch }], live)).toEqual([]);
});

it.each([
  ["builtin:Rakazo", "builtin:torchling:guide"],
  ["builtin:Interrogate", "builtin:office:plan-review"],
])("checks legacy reference %s against the current digest and revision", (legacy, canonical) => {
  const ref = { ...valid, skillId: legacy! },
    current = [{ ...live[0]!, skill: canonical! }];
  expect(verifiedReads("run", [ref], current)).toEqual([ref]);
  expect(verifiedReads("run", [{ ...ref, digest: "b".repeat(64) }], current)).toEqual([]);
  expect(verifiedReads("run", [{ ...ref, revision: "1" }], current)).toEqual([]);
});

it("reserves cumulative bytes using existing scoped ledger operations", async () => {
  const { reserveExpansion } = await import("./skill-receipts.js");
  const scope = {
    channel: "native",
    orgId: "o",
    spaceId: "s",
    userId: "u",
    botId: "b",
    threadId: "t",
  } as const;
  const operations = new Set<string>();
  const db = {
    query: async (sql: string, args: string[]) => {
      if (sql.includes("operation_id=$4")) return { rowCount: Number(operations.has(args[3]!)) };
      if (sql.startsWith("INSERT")) {
        operations.add(args[4]!);
        return { rows: [{ event_id: "x", seq: "1" }] };
      }
      return { rows: [] };
    },
  };
  const charge = (run: string, bytes: number) =>
    reserveExpansion(
      db as never,
      scope,
      run,
      { id: "current", rev: "1", digest: "a".repeat(64) },
      bytes,
    );
  await charge("r", 2000);
  await charge("r", 2000);
  await expect(charge("r", 1)).rejects.toThrow("上限");
  await expect(charge("other", 4001)).rejects.toThrow("上限");
  await charge("other", 4000);
  expect(operations.size).toBe(16);
});
