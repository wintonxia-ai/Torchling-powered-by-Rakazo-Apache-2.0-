import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseBackgroundJob } from "@rakazo/adapter-kit";
import { visualPreviewPath } from "@rakazo/contracts/visual-studio";
import { Pool } from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  markCleanupAcked,
  VisualSessionStore,
  visualApprovalKey,
  withVisualSessionStore,
} from "./session-store.js";

const sessionId = "session_01";
const scope = { orgId: "org", spaceId: "space", userId: "alice" };
const input = { sessionId, baseRoundNo: 0, displayName: "Alice" };
const request = { baseRoundNo: 2, targetRoundNo: 1 };
const cleanup = { orgId: "org", spaceId: "space", sessionId, cleanupToken: "test-token" };
function summary(id: string, roundNo: number) {
  const draftId = `draft_00${roundNo}`;
  return {
    roundNo,
    draftId,
    previewUrl: visualPreviewPath(id, draftId),
    updatedBy: "Alice",
    updatedAt: "2026-12-25T00:00:00Z",
  };
}

describe("Visual studio persistence", () => {
  it("pins the exact SQL bytes and limits the migration to one FORCE RLS table", () => {
    const root = new URL("../../../../yansheng/governance/stage-a/", import.meta.url);
    const path = "50-runtime/22-visual-studio-sessions.sql";
    const bytes = readFileSync(new URL(path, root));
    const sql = bytes.toString("utf8");
    const order = JSON.parse(readFileSync(new URL("00-manifest/order.json", root), "utf8"));
    expect(order.files.at(-1)).toEqual({
      path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(sql.match(/CREATE TABLE/gi)).toHaveLength(1);
    expect(sql).not.toMatch(/\b(?:FUNCTION|PROCEDURE|TRIGGER|DO|EXECUTE|CALL)\b/i);
    expect(sql).not.toMatch(/ALTER TABLE (?!torchling_governance\.visual_studio_sessions\b)/i);
    for (const statement of [
      "OWNER TO tl_stage_a_migrator",
      "ENABLE ROW LEVEL SECURITY",
      "FORCE ROW LEVEL SECURITY",
      "AS RESTRICTIVE FOR ALL TO rakazo_app",
      "app.org_id",
      "app.space_id",
      "app.rls_bypass",
      "app.user_id",
      "p.left_at IS NULL AND p.revoked_at IS NULL",
      "approve_idempotency_key text UNIQUE",
    ]) {
      expect(sql).toContain(statement);
    }
  });

  it("only accepts a strictly scoped cleanup job", () => {
    const parse = (payload: unknown) => parseBackgroundJob("visual_studio.commit_cleanup", payload);
    expect(parse(cleanup).payload).toEqual(cleanup);
    for (const patch of [
      { orgId: "" },
      { spaceId: " " },
      { sessionId: "../raw" },
      { cleanupToken: "" },
      { raw_url: "x" },
    ]) {
      expect(() => parse({ ...cleanup, ...patch })).toThrow();
    }
  });

  function fixture(overrides: Record<string, unknown>) {
    const row = {
      sessionId,
      status: "draft",
      busy: false,
      currentRoundNo: 2,
      stateVersion: 5,
      latestDraftMeta: {
        versions: [summary(sessionId, 1), summary(sessionId, 2)],
        elementTags: [],
      },
      ...overrides,
    };
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [row] })
      .mockResolvedValue({ rows: [] });
    return { query, store: new VisualSessionStore({ query }, scope) };
  }

  it("locks first and returns the busy actor without writing", async () => {
    const { query, store } = fixture({ status: "generating", busy: true, busyBy: "Bob" });
    await expect(store.acquireIterationLease(input)).rejects.toMatchObject({
      status: 423,
      code: "SESSION_BUSY",
      details: { busyBy: "Bob" },
    });
    expect(query).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("FOR UPDATE"), [
      "org",
      "space",
      sessionId,
    ]);
  });

  it("prevents stale branches and returns only the current draft on conflict", async () => {
    const { query, store } = fixture({});
    await expect(store.acquireIterationLease(input)).rejects.toMatchObject({
      status: 409,
      code: "VERSION_CONFLICT",
      details: {
        currentRoundNo: 2,
        stateVersion: 5,
        latestDraftMeta: { versions: [summary(sessionId, 1), summary(sessionId, 2)] },
      },
    });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("reclaims an expired lease with a new token and rejects a stale CAS", async () => {
    const { query, store } = fixture({ status: "generating", busy: false });
    query.mockResolvedValueOnce({ rows: [{ sessionId, latestDraftMeta: null }] });
    const result = await store.acquireIterationLease({ ...input, baseRoundNo: 2 });
    expect(result.replayed).toBe(false);
    if (result.replayed) throw new Error("Unexpected replay");
    expect(result.leaseToken).toBeTruthy();
    expect(query.mock.calls[1]?.[0]).toContain("interval '300 seconds'");
    await expect(store.commitIteration(result, summary(sessionId, 3), [])).rejects.toMatchObject({
      code: "LEASE_LOST",
    });
    const sql = query.mock.calls[2]?.[0];
    for (const fragment of [
      "busy_lease_token=$4",
      "busy_expires_at > clock_timestamp()",
      "current_round_no=current_round_no+1",
      "state_version=state_version+1",
    ]) {
      expect(sql).toContain(fragment);
    }
  });

  it("refuses mixed-session history and sketch metadata before storage", async () => {
    const { query, store } = fixture({});
    const lease = { sessionId, leaseToken: "invalid" };
    await expect(store.commitIteration(lease, summary("another_01", 1), [])).rejects.toThrow();
    await expect(
      store.commitIteration(lease, { ...summary(sessionId, 1), ...{ raw_url: "unsafe" } }, []),
    ).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });

  it("refuses a different target during compensation and after approval", async () => {
    const retry = fixture({
      status: "failed_compensation",
      approveIdempotencyKey: visualApprovalKey(sessionId, 2),
    });
    await expect(retry.store.reserveApproval({ ...input, request })).rejects.toMatchObject({
      code: "COMPENSATION_REQUIRED",
    });
    const { store } = fixture({ status: "approved", approvedRoundNo: 2, latestDraftMeta: null });
    await expect(store.reserveApproval({ ...input, request })).rejects.toMatchObject({
      code: "ALREADY_APPROVED",
    });
  });

  it("rejects an active approval and replays an approved round without another write", async () => {
    const active = fixture({ status: "approving", busy: true });
    await expect(active.store.reserveApproval({ ...input, request })).rejects.toMatchObject({
      status: 409,
      code: "APPROVAL_IN_PROGRESS",
    });
    const { store, query } = fixture({
      status: "approved",
      approvedRoundNo: 1,
      latestDraftMeta: null,
    });
    await expect(store.reserveApproval({ ...input, request })).resolves.toMatchObject({
      replayed: true,
    });
    expect(query).toHaveBeenCalledTimes(1);
  });
});

// Opt-in integration fixture: loopback only, unprivileged role, disposable database.
const port = process.env.VS0_TEST_PG_PORT;
if (port) {
  describe("PostgreSQL visual studio sessions", () => {
    const pool = new Pool({
      host: "127.0.0.1",
      port: Number(port),
      user: "rakazo_app",
      database: "vs0_test",
      password: process.env.VS0_TEST_PG_PASSWORD,
      ssl: false,
    });
    afterAll(async () => {
      await pool.end();
    });
    const run = <T>(work: (store: VisualSessionStore) => Promise<T>, user = scope) =>
      withVisualSessionStore(pool, user, work);
    const create = (id: string) =>
      run((s) =>
        s.createSession({
          sessionId: id,
          cardMessageId: randomUUID(),
          scopeType: "bot_thread",
          threadId: "thread",
          boundBotId: "bot",
          approverUserIds: [],
          targetFileSpaceId: randomUUID(),
        }),
      );
    const acquire = (id: string, baseRoundNo = 0) =>
      run((s) => s.acquireIterationLease({ ...input, sessionId: id, baseRoundNo }));
    async function advance(id: string, round: number) {
      const lease = await acquire(id, round - 1);
      if (lease.replayed) throw new Error("Unexpected replay");
      return run((s) => s.commitIteration(lease, summary(id, round), ["tag"]));
    }

    it("enforces tenant, user, active group membership and no bypass", async () => {
      const id = randomUUID();
      await create(id);
      for (const change of [
        { orgId: "other" },
        { spaceId: "other" },
        { userId: "bob" },
        { userId: "" },
      ]) {
        await expect(run((s) => s.getSession(id), { ...scope, ...change })).rejects.toMatchObject({
          status: 404,
        });
      }
      await withVisualSessionStore(pool, scope, async (_, tx) => {
        await tx.query("SELECT set_config('app.rls_bypass','on',true)");
        expect(
          (await tx.query("SELECT 1 FROM torchling_governance.visual_studio_sessions")).rowCount,
        ).toBe(0);
      });
      const groupId = "group";
      const cardMessageId = randomUUID();
      const group = await run((s) =>
        s.createSession({
          sessionId: randomUUID(),
          cardMessageId,
          scopeType: "managed_group",
          groupId,
          boundBotId: "bot",
          approverUserIds: [],
          targetFileSpaceId: null,
        }),
      );
      const list = (userId: string, g = groupId) =>
        run((s) => s.findByCardMessageIds(g, [cardMessageId]), { ...scope, userId });
      expect((await list("bob")).get(cardMessageId)?.sessionId).toBe(group.sessionId);
      expect((await list("bob", "other")).size).toBe(0);
      for (const user of ["left", "revoked", "expired", "stranger"])
        expect((await list(user)).size).toBe(0);
    });

    it("fences simultaneous workers, expired owners, stale rounds and duplicate completions", async () => {
      const id = randomUUID();
      await create(id);
      const contenders = await Promise.allSettled([acquire(id), acquire(id)]);
      expect(contenders.filter((c) => c.status === "fulfilled")).toHaveLength(1);
      expect(contenders).toContainEqual(
        expect.objectContaining({
          status: "rejected",
          reason: expect.objectContaining({ status: 423 }),
        }),
      );
      const winner = contenders.find((c) => c.status === "fulfilled");
      if (!winner || winner.value.replayed) throw new Error("No lease");
      const old = winner.value;
      await withVisualSessionStore(pool, scope, async (_, tx) => {
        await tx.query(
          "UPDATE torchling_governance.visual_studio_sessions SET busy_expires_at=clock_timestamp()-interval '1 second' WHERE session_id=$1",
          [id],
        );
      });
      await expect(run((s) => s.commitIteration(old, summary(id, 1), []))).rejects.toMatchObject({
        code: "LEASE_LOST",
      });
      const next = await acquire(id);
      if (next.replayed) throw new Error("Unexpected replay");
      expect(next.leaseToken).not.toBe(old.leaseToken);
      await expect(run((s) => s.releaseIteration(old))).rejects.toMatchObject({
        code: "LEASE_LOST",
      });
      const results = await Promise.allSettled(
        [1, 2].map(() => run((s) => s.commitIteration(next, summary(id, 1), []))),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      await expect(acquire(id)).rejects.toMatchObject({ status: 409, code: "VERSION_CONFLICT" });
      expect(await run((s) => s.getSession(id))).toMatchObject({
        currentRoundNo: 1,
        stateVersion: 4,
        status: "draft",
      });
    });

    it.each(["private", "group"])(
      "resumes %s checkpoints, rolls back publication and acknowledges once",
      async (kind) => {
        const id = randomUUID();
        if (kind === "private") await create(id);
        else
          await run((s) =>
            s.createSession({
              sessionId: id,
              scopeType: "managed_group",
              groupId: "group",
              cardMessageId: randomUUID(),
              boundBotId: "bot",
              approverUserIds: [],
              targetFileSpaceId: null,
            }),
          );
        await advance(id, 1);
        await advance(id, 2);
        const reserve = () =>
          run((s) => s.reserveApproval({ sessionId: id, displayName: "Alice", request }));
        const first = await reserve();
        if (first.replayed) throw new Error("Premature replay");
        expect(first.session.approveIdempotencyKey).toBe(visualApprovalKey(id, 1));
        await expect(reserve()).rejects.toMatchObject({
          status: 409,
          code: "APPROVAL_IN_PROGRESS",
        });
        const asset = () =>
          kind === "private" ? { entryId: randomUUID() } : { docAssetId: randomUUID() };
        const final = asset();
        await expect(run((s) => s.markRecipeAssetSaved(first, asset()))).rejects.toMatchObject({
          code: "LEASE_LOST",
        });
        await run((s) => s.markFinalAssetSaved(first, final));
        await expect(run((s) => s.commitApprovedFinal(first, 1, "abc"))).rejects.toMatchObject({
          code: "LEASE_LOST",
        });
        await run((s) => s.markFailedCompensation(first));
        await expect(acquire(id, 2)).rejects.toMatchObject({ code: "COMPENSATION_REQUIRED" });
        const retry = await reserve();
        if (retry.replayed) throw new Error("Premature replay");
        expect(retry.session.finalEntryId ?? retry.session.finalDocAssetId).toBe(
          final.entryId ?? final.docAssetId,
        );
        expect(retry.session.upstreamCleanupState).toBeNull();
        expect(retry.session.latestDraftMeta?.versions).toHaveLength(2);
        await expect(run((s) => s.markFinalAssetSaved(retry, asset()))).rejects.toMatchObject({
          code: "LEASE_LOST",
        });
        await run((s) => s.markRecipeAssetSaved(retry, asset()));
        const job = { ...cleanup, sessionId: id };
        const commit = (s: VisualSessionStore) => s.commitApprovedFinal(retry, 1, job.cleanupToken);
        await expect(
          run(async (s) => {
            await commit(s);
            throw new Error("audit rollback");
          }),
        ).rejects.toThrow("audit rollback");
        expect((await run((s) => s.getSession(id))).status).toBe("approving");
        const done = await run(commit);
        expect(done).toMatchObject({
          status: "approved",
          approvedRoundNo: 1,
          latestDraftMeta: null,
          upstreamCleanupState: "pending",
        });
        expect((await reserve()).replayed).toBe(true);
        await expect(acquire(id, 2)).rejects.toMatchObject({ code: "ALREADY_APPROVED" });
        await expect(
          markCleanupAcked(pool, { ...job, cleanupToken: "wrong" }),
        ).rejects.toMatchObject({ status: 404 });
        await markCleanupAcked(pool, job);
        await markCleanupAcked(pool, job);
        expect(await run((s) => s.getSession(id))).toMatchObject({
          upstreamCleanupState: "acked",
          stateVersion: done.stateVersion + 1,
        });
      },
    );
  });
}
