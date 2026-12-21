import { createHash, randomUUID } from "node:crypto";
import type { IntentReviewDecision, StageATx } from "@rakazo/contracts/stage-a";
import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import type { Entry } from "./entry.js";
import { checkEntry } from "./entry.js";
import { persistReview } from "./review-store.js";

const ref = { id: "doc", rev: "1", digest: "d".repeat(64) };
const base = {
  subject: ref,
  basis: [ref],
  reasons: ["04" as const],
  deltaDigest: ref.digest,
  constraints: [{ id: "c", requirement: "deliver", passWhen: "verified", evidenceKind: "report" }],
  findings: ["a", "b", "c", "d", "e", "f"] as const,
};
const pass: IntentReviewDecision = { ...base, status: "pass", decisionRef: ref };
const entry: Entry = { kind: "task", org: "o", trigger: "04", phase: "execute", data: {} };
function service(d: IntentReviewDecision) {
  const context = {
    tx: {} as StageATx,
    subject: ref,
    changes: [],
    basis: [ref],
    signal: new AbortController().signal,
    authorize: vi.fn(async () => true),
    reserve: vi.fn(async () => ref),
    confirm: vi.fn(async () => true),
    project: vi.fn(async () => {}),
    proofs: vi.fn(async () => [
      { id: "c", kind: "report", version: "1", verified: true, source: ref },
    ]),
  };
  return { context, ports: { reviewDraft: vi.fn(async () => d) }, resolve: async () => context };
}
it("permits preview but blocks every formal effect until a valid ruling", async () => {
  const s = service({ ...base, status: "conflict", options: ["adjust", "revise"] });
  expect((await checkEntry({ ...entry, phase: "preview" }, s))?.status).toBe("conflict");
  for (const phase of ["confirm", "execute", "deliver"] as const)
    await expect(checkEntry({ ...entry, phase }, s)).rejects.toThrow("负责人");
  expect(s.context.reserve).not.toHaveBeenCalled();
  expect(s.context.project).not.toHaveBeenCalled();
});
it("executes only after authorization, confirmation and a reservation", async () => {
  const s = service(pass);
  await checkEntry(entry, s);
  expect(s.context.reserve).toHaveBeenCalledOnce();
  expect(s.context.project).toHaveBeenCalledWith(pass, "1");
  s.context.authorize.mockResolvedValue(false);
  await expect(checkEntry(entry, s)).rejects.toThrow("授权");
  expect(s.ports.reviewDraft).toHaveBeenCalledOnce();
});
it("blocks stale T32 evidence without charging or publishing", async () => {
  const s = service(pass);
  await checkEntry({ ...entry, phase: "deliver", version: "1" }, s);
  await expect(checkEntry({ ...entry, phase: "deliver", version: "2" }, s)).rejects.toThrow("证据");
  expect(s.context.reserve).not.toHaveBeenCalled();
  expect(s.context.project).not.toHaveBeenCalled();
});

const port = Number(process.env.A2_PG_PORT);
it.runIf(Number.isInteger(port) && port > 58000 && port < 65000)(
  "merges trigger references once and rejects stale previews inside forced RLS",
  async () => {
    const pool = new Pool({
      host: "127.0.0.1",
      port,
      user: "rakazo_app",
      database: "a2_disposable",
    });
    const org = randomUUID(),
      decision = { ...ref, id: org, digest: createHash("sha256").update(org).digest("hex") };
    const row = {
      org,
      actor: "u",
      space: "s",
      kind: "task",
      basisDigest: ref.digest,
      previewDigest: ref.digest,
      findings: ref,
      constraints: ref,
      decision,
    };
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.org_id',$1,true),set_config('app.space_id','s',true),set_config('app.user_id','u',true),set_config('app.rls_bypass','off',true)",
        [org],
      );
      const saved = await persistReview(client, row, { ...pass, decisionRef: decision });
      expect(
        await persistReview(client, row, { ...pass, decisionRef: decision, reasons: ["04", "06"] }),
      ).toBe(saved);
      await expect(
        persistReview(client, { ...row, previewDigest: "f".repeat(64) }, pass),
      ).rejects.toMatchObject({ kind: "CONFLICT" });
      const found = await client.query(
        "SELECT id,trigger_ids FROM torchling_governance.a_intent_review WHERE org=$1",
        [org],
      );
      expect(found.rows).toEqual([{ id: saved, trigger_ids: ["04", "06"] }]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await pool.end();
    }
  },
);
