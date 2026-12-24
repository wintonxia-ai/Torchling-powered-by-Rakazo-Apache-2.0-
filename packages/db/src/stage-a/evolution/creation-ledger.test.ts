import { expect, it } from "vitest";
import type { MetaFacts } from "./creation-ledger.js";
import { consumeCreation, issueCreation, limits } from "./creation-ledger.js";
import type { EvolutionDB } from "./rollout.js";

const facts: MetaFacts = {
  org: "org",
  owner: "owner",
  space: "home",
  proposal: "p",
  effectKey: "k",
  kind: "organization",
  permissions: "a".repeat(64),
  preview: "b".repeat(64),
  timeZone: "Asia/Shanghai",
};
it("stores a verifier, never the bearer token and never a second quota for initial seats", async () => {
  const calls: unknown[][] = [];
  const db = {
    query: async (_sql: string, args: unknown[]) => {
      calls.push(args);
      return { rowCount: 1, rows: [{ expires: new Date(), day: "2026-12-24", remaining: 1 }] };
    },
  } as unknown as EvolutionDB;
  const { token } = await issueCreation(db, facts);
  const finish = await consumeCreation(db, facts, token, "r");
  await finish("ai_org:a");
  expect(JSON.stringify(calls)).not.toContain(token);
  expect(calls[2]).toEqual(["org", "owner", "2026-12-24", "organization", 1]);
  expect(limits).toMatchObject({ organization: 1, bot: 3, skill: 5, attach: null, workflow: null });
});
it("requires the independent human click", async () => {
  await expect(consumeCreation({} as EvolutionDB, facts, undefined, "req")).rejects.toMatchObject({
    status: 400,
  });
});
