import { randomUUID } from "node:crypto";
import type { Resources } from "@rakazo/contracts/stage-a";
import { Pool } from "pg";
import { expect, it } from "vitest";
import { assertOneHop, transfer } from "./delegation.js";
import type { Limits } from "./quota.js";
import { reserve } from "./quota.js";
import { checkSlot, verifyLineage } from "./work-delegation-store.js";

const slot = {
  delegationId: "d",
  attemptId: "id",
  childTaskId: "t",
  childRunId: "r",
  attemptNo: 1,
  payload_digest: "digest",
  state: "returned",
  key_match: true,
  usage_state: "settled",
};
it("replays exactly one immutable attempt", () =>
  expect(checkSlot(slot, "digest", false)).toBe("replay"));
it("rejects the same key with a different signed payload", () =>
  expect(() => checkSlot(slot, "other", true)).toThrow(/请求编号/));
it.each(["queued", "running", "returned", "reconciling"])(
  "does not dispatch a new key in a %s slot",
  (state) => {
    expect(() => checkSlot({ ...slot, state, key_match: false }, "digest", true)).toThrow(/占用/);
  },
);
it("permits an explicit retry only after a failed released attempt", () => {
  const failed = { ...slot, key_match: false, state: "failed", usage_state: "released" };
  expect(checkSlot(failed, "digest", true)).toBe("retry");
  expect(() => checkSlot(failed, "digest", false)).toThrow();
  expect(() => checkSlot({ ...failed, usage_state: "reconciling" }, "digest", true)).toThrow();
});
it("caps the work path before the shared path exhausts three transfers", () => {
  const first = assertOneHop(["a"], "a", "b");
  expect(transfer(first, "b", "a", "return").depth).toBe(1);
  expect(() => assertOneHop(first, "b", "c")).toThrow(/主 Bot/);
  const last = transfer(transfer(first, "b", "c").chain, "c", "d");
  expect(last.depth).toBe(3);
  expect(() => transfer(last.chain, "d", "e")).toThrow();
  expect(() => assertOneHop(["a"], "a", "a")).toThrow();
  expect(() => transfer(first, "b", "a")).toThrow();
});
const draft = { kind: "delegation_output", id: "draft", rev: "1", digest: "d".repeat(64) },
  copy = { ...draft, id: "copy" };
const history = [
  { active: true, member: "b", inputs: [], outputs: [draft] },
  { active: true, member: "c", inputs: [draft], outputs: [copy] },
];
it.each(["reviewer", "verifier"])("blocks an indirect author acting as %s", (role) => {
  expect(() => verifyLineage([copy], history, "b", role)).toThrow(/作者/);
  expect(() => verifyLineage([copy], history, "d", role)).not.toThrow();
});
it("refuses revoked or substituted source versions", () => {
  expect(() => verifyLineage([copy], history.slice(1), "d", "author")).toThrow();
  expect(() =>
    verifyLineage([{ ...draft, digest: "0".repeat(64) }], history, "d", "author"),
  ).toThrow();
});
const port = Number(process.env.A2_PG_PORT);
const amount = (n: number): Resources => ({
  currency: "USD",
  tokens: n,
  steps: n,
  calls: n,
  costMicros: String(n),
  slots: n,
  elapsedMs: n,
});
const buckets = ["root", "orgDay", "orgMonth", "payerDay", "payerMonth"] as const;
if (Number.isInteger(port) && port > 58000 && port < 65000)
  it.each(buckets)(
    "races independent child runs for one remaining %s allowance",
    async (bucket) => {
      const pool = new Pool({
        host: "127.0.0.1",
        port,
        database: "a2_disposable",
        user: "rakazo_stage_a_billing",
        max: 3,
      });
      const org = randomUUID(),
        root = randomUUID();
      const caps = (n: number) => ({
        root: amount(n),
        orgDay: amount(n),
        orgMonth: amount(n),
        payerDay: amount(n),
        payerMonth: amount(n),
      });
      const limits: Limits = {
        caps: { ...caps(10), [bucket]: amount(2) },
        timeZone: "UTC",
        warningPercent: 85,
        deadline: 99999,
        rate: { id: "price", rev: "1", digest: "b".repeat(64) },
        stopped: false,
      };
      async function issue(run: string) {
        const client = await pool.connect();
        try {
          await client.query("begin");
          await client.query(
            "select set_config('app.org_id',$1,true),set_config('app.rls_bypass','off',true)",
            [org],
          );
          const result = await reserve(
            root,
            {
              orgId: org,
              rootId: root,
              operationId: randomUUID(),
              actor: "who",
              digest: "a".repeat(64),
              action: "inference",
            },
            amount(1),
            {
              client,
              org,
              space: "space",
              payer: "payer",
              run,
              now: () => 1,
              authorize: async () => true,
              limits: async () => limits,
              actual: async () => caps(0),
              verify: async () => true,
              alert: async () => {},
            },
          );
          await client.query("commit");
          return "code" in result ? result.code : "held";
        } finally {
          client.release(true);
        }
      }
      try {
        expect(await issue("leader")).toBe("held");
        expect((await Promise.all([issue("child1"), issue("child2")])).sort()).toEqual([
          "COST_STOP",
          "held",
        ]);
      } finally {
        await pool.end();
      }
    },
  );
