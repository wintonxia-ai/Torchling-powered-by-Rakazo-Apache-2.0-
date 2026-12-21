import { describe, expect, it } from "vitest";
import type { Pool } from "../database/client.js";
import { consumeDraft, draftPolicy } from "./bot-drafts.js";

// Model one pooled connection. SET LOCAL must end at both commit and rollback.
// Capture actor context only, never the bypass key.
function fixture(failure?: string, attempt = 1) {
  const prior = { uid: "worker", space: null, bypass: "inherited" };
  let state: { uid: string | null; space: string | null; bypass: string | null } = prior;
  const writes: string[] = [],
    visits: string[] = [],
    ends: string[] = [];
  let number = 0;
  const client = {
    release(discard: boolean) {
      expect(discard).toBe(false);
      expect(state).toEqual(prior);
    },
    async query(sql: string, params: string[] = []) {
      const job = {
        traceId: `trace-${number}`,
        userId: `member-${number}`,
        spaceId: `space-${number}`,
        grantId: "grant",
        botId: "bot",
        project: "project",
        task: "task",
      };
      if (sql === "COMMIT" || sql === "ROLLBACK") {
        ends.push(sql);
        state = prior;
      }
      if (sql.includes("WITH candidate")) {
        number++;
        return {
          rows: [{ traceId: `trace-${number}`, claimId: "claim", attempt, expired: false }],
        };
      }
      if (sql.includes("WHERE trace_id=$1 AND attempts=")) return { rows: [job] };
      if (sql.includes("current_setting")) {
        expect(state).toEqual(prior);
        expect(sql).not.toMatch(/key/i);
        return { rows: [{ ...state }] };
      }
      if (sql.includes("set_config")) {
        expect(sql.match(/,true\)/g)).toHaveLength(3);
        state = {
          uid: params[0]!,
          space: params[1]!,
          bypass: params.length === 3 ? params[2]! : "off",
        };
      }
      if (sql.includes("gov_draft(")) {
        expect(state).toEqual({ uid: job.userId, space: job.spaceId, bypass: "off" });
        visits.push(job.userId);
        if (number === 1 && failure)
          throw Object.assign(new Error("decision failed"), { code: failure });
        return {
          rows:
            number > 1
              ? []
              : [
                  {
                    grant_id: job.grantId,
                    status: "active",
                    actor_status: "active",
                    kind: "private_ai",
                    organization_id: "yansheng",
                    principal_id: "principal",
                    owner_id: "owner",
                    platform: "local",
                    platform_account_id: "account",
                    bot_id: job.botId,
                    project_id: job.project,
                    task_id: job.task,
                    policy_version: draftPolicy,
                    valid_from: new Date(0),
                    expires_at: new Date(10000),
                    operations: [{ resource: "project-draft", tool: "drafts", action: "append" }],
                    prohibitions: [],
                  },
                ],
        };
      }
      if (sql.includes("clock_timestamp() AS now")) return { rows: [{ now: new Date(1) }] };
      if (sql.startsWith("UPDATE") || sql.startsWith("INSERT")) {
        expect(state).toEqual(prior);
        writes.push(sql.match(/torchling_governance\.([a-z_]+)/)?.[1] ?? "unknown");
      }
      return { rows: [] };
    },
  };
  const pool = { connect: async () => client } as unknown as Pool;
  return { run: () => consumeDraft(pool), visits, writes, ends };
}
describe("draft consumer tenant context", () => {
  it("restores the original context for the write and audit, then denies the next tenant independently", async () => {
    const f = fixture();
    expect(await f.run()).toMatchObject({ reason: "WRITTEN" });
    expect(await f.run()).toMatchObject({ reason: "IDENTITY_OR_GRANT_MISMATCH" });
    expect(f.visits).toEqual(["member-1", "member-2"]);
    expect(f.writes).toEqual([
      "project_drafts",
      "bot_draft_audit",
      "bot_draft_jobs",
      "bot_draft_audit",
      "bot_draft_jobs",
    ]);
  });
  it("rolls back a failed decision before the connection is reused", async () => {
    const f = fixture("P0001");
    await expect(f.run()).rejects.toThrow("decision failed");
    expect(f.ends).toEqual(["COMMIT", "ROLLBACK"]);
    expect(f.writes).toEqual([]);
    expect(await f.run()).toMatchObject({ reason: "IDENTITY_OR_GRANT_MISMATCH" });
    expect(f.visits).toEqual(["member-1", "member-2"]);
  });
  it.each([
    ["55P03", 1, "LOCK_TIMEOUT"],
    ["40P01", 2, "DEADLOCK"],
    ["55P03", 3, "WRITE_RETRY_EXHAUSTED"],
  ] as const)("handles %s on attempt %d in a fresh transaction", async (code, attempt, reason) => {
    const f = fixture(code, attempt);
    expect(await f.run()).toMatchObject({ reason });
    expect(f.ends).toEqual(["COMMIT", "ROLLBACK", "COMMIT"]);
    expect(f.writes[0]).toBe("draft_attempt_events");
    expect(f.writes).not.toContain("project_drafts");
    expect(await f.run()).toMatchObject({ reason: "IDENTITY_OR_GRANT_MISMATCH" });
    expect(f.visits).toEqual(["member-1", "member-2"]);
  });
});
