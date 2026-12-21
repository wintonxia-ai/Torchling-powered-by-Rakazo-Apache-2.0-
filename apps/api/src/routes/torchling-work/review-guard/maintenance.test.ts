import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import { beforeEach, expect, it, vi } from "vitest";
import { recordReviewEvent } from "./maintenance.js";

const tenant = { userId: "maintainer", spaceId: "home" };
const input = {
  workId: randomUUID(),
  eventId: randomUUID(),
  deliveryId: randomUUID(),
  criteriaVersion: 1,
  expectedRevision: 3,
  kind: "recovered",
  resolves: randomUUID(),
};

beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
});

function fixture() {
  const query = vi.fn(async (_sql: string, _params: unknown[]) => ({
    rows: [{ revision: 4, late: false, replayed: false }],
  }));
  const pool = { query } as unknown as Pool;
  const record = (event: unknown) => runAsTenant(tenant, () => recordReviewEvent(pool, event));
  return { pool, query, record };
}

it("rejects missing tenant, injected roles, late flags and an untargeted clear before issuing SQL", async () => {
  const { pool, record, query } = fixture();
  await expect(recordReviewEvent(pool, input)).rejects.toMatchObject({ status: 403 });
  for (const extra of [
    { userId: "another" },
    { org: "different" },
    { spaceId: "other" },
    { late: true },
    { admin: true },
    { resolves: null },
    { kind: "failed" },
    { expectedRevision: 0 },
    { kind: "clear" },
  ]) {
    await expect(record({ ...input, ...extra })).rejects.toMatchObject({ status: 400 });
  }
  expect(query).not.toHaveBeenCalled();
});

it("binds both identities, order, batch and versions to the maintenance-only statement", async () => {
  const { record, query } = fixture();
  await expect(record(input)).resolves.toEqual({
    eventId: input.eventId,
    revision: 4,
    late: false,
    replayed: false,
  });
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("torchling_governance.record_review_event("),
    [
      "org",
      "home",
      "maintainer",
      input.workId,
      input.deliveryId,
      1,
      3,
      input.eventId,
      "recovered",
      input.resolves,
    ],
  );
  query.mockResolvedValueOnce({ rows: [{ revision: 4, late: false, replayed: true }] });
  await expect(record(input)).resolves.toMatchObject({ revision: 4, replayed: true });
  for (const kind of ["failed", "conflict"]) {
    const { resolves, ...cause } = input;
    await record({ ...cause, kind, eventId: randomUUID() });
    expect(query.mock.calls.at(-1)?.[1].slice(-2)).toEqual([kind, null]);
  }
});

it.each([
  ["42501", 403],
  ["23505", 409],
  ["40001", 409],
  ["55P03", 409],
  ["40P01", 409],
] as const)(
  "keeps a denied or competing operation (%s) closed without leaking the DB diagnostic",
  async (code, status) => {
    const { query, record } = fixture();
    query.mockRejectedValueOnce(Object.assign(new Error("private database diagnostic"), { code }));
    await expect(record(input)).rejects.toMatchObject({
      status,
      message: expect.not.stringContaining("private"),
    });
    expect(query).toHaveBeenCalledOnce();
  },
);

// Static contract checks. No SQL execution and no claims about live privileges.
const sql = readFileSync(
  new URL("../../../../../../yansheng/governance/torchling-work-review-guard.sql", import.meta.url),
  "utf8",
)
  .replace(/--[^\n]*/g, "")
  .replace(/\s+/g, " ");
const write = sql.split("FUNCTION torchling_governance.record_review_event(")[1]!;
it("scopes the definer, denies raw event mutation and grants only the projection to the app", () => {
  expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
  expect(sql).toContain(
    "REVOKE ALL ON torchling_governance.work_review_events FROM PUBLIC,rakazo_app",
  );
  expect(sql).toContain("BEFORE UPDATE OR DELETE OR TRUNCATE");
  expect(sql).toContain("reject_event_change()");
  expect(sql).toMatch(
    /REVOKE ALL ON FUNCTION torchling_governance\.record_review_event\([^;]*FROM PUBLIC,rakazo_app/,
  );
  expect(sql.match(/GRANT [^;]+/g)).toEqual([
    "GRANT EXECUTE ON FUNCTION torchling_governance.work_review_ledger(text,text,uuid) TO rakazo_app",
  ]);
  expect(sql).toContain("uid IN (w.creator_id,w.reviewer_id)");
  expect(write).toContain("p_actor IS DISTINCT FROM nullif(current_setting('app.user_id',true)");
  expect(write).toContain("p_space IS DISTINCT FROM nullif(current_setting('app.space_id',true)");
  expect(write).toContain("m.role IN ('owner','admin') FOR SHARE");
  expect(write).toContain("work_people(p_org,p_space,p_actor)");
});
it("locks before replay, re-reads the exact delivery and rejects stale, unrelated or repeated recoveries", () => {
  expect(write).toMatch(
    /work_orders t .*FOR UPDATE; .*INTO prior .*IF FOUND THEN .*IS DISTINCT FROM .*RETURN QUERY SELECT prior.revision,prior.late,true/,
  );
  expect(write).toContain(
    "d.id=w.current_delivery_id AND d.criteria_version=p_criteria AND p_criteria=w.criteria_version",
  );
  expect(write).toContain("final_decision IS NOT NULL OR p_expected<>w.revision");
  expect(write).toContain("e.event_id=p_resolves AND e.kind IN ('failed','conflict')");
  expect(write).toContain("x.resolves=e.event_id");
  expect(sql).toContain("UNIQUE(resolves)");
  expect(sql).toContain("FOREIGN KEY (org,space_id,work_id,delivery_id,late,resolves)");
  expect(sql).toContain("r.resolves=e.event_id AND r.kind='recovered' AND NOT r.late");
});
it("keeps approval final and checks the guard even for direct T34 inserts", () => {
  expect(write).toContain("late:=w.state='approved'");
  expect(write).toContain("final_decision IS DISTINCT FROM 'approve'");
  expect(write).toMatch(
    /INSERT INTO torchling_governance.work_review_events .*IF NOT late THEN UPDATE torchling_governance.work_orders/,
  );
  expect(write.match(/UPDATE torchling_governance.work_orders/g)).toHaveLength(1);
  expect(sql).toContain("BEFORE INSERT ON torchling_governance.work_reviews");
  expect(sql).toContain("w.revision=NEW.expected_revision");
  expect(sql).toContain("g.delivery_id=NEW.delivery_id AND g.active");
});
