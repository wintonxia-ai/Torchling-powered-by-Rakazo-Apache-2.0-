import { randomUUID } from "node:crypto";
import { deferred } from "@rakazo/core/test-async";
import type { Pool, PrismaClient } from "@rakazo/db";
import { runAsSystem, runAsTenant } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { notifyNativeCompletion } from "./native-completion.js";
import {
  botWorkDeliveryEnabled,
  torchlingWorkCompletion,
  WorkDeliveryDisabledError,
} from "./torchling-work-completion.js";

const org = "org-test";
const owner = { spaceId: "space-test", userId: "person-test" };
const run = {
  runId: "run-test",
  threadId: "thread-test",
  taskId: "task-test",
  spaceId: owner.spaceId,
  botId: "lead-bot",
  attemptId: "attempt-test",
  leaseFence: 2,
};
const finished = {
  ...run,
  leaseOwner: "owner",
  outcome: "completed" as const,
  blocks: [],
  transcript: "private",
};
const scope = {
  work_id: randomUUID(),
  request_id: randomUUID(),
  revision: 5,
  creator_name: "Creator",
  reviewer_id: "reviewer",
  bot_name: "Lead",
  group_id: "group-test",
  batch_no: 2,
  criteria_version: 1,
  previous_id: randomUUID(),
};
const file = { id: "artifact-id", version: 3, hash: "f".repeat(64), name: "Report.pdf" };
const attachment = {
  kind: "file",
  artifactId: file.id,
  name: "display label",
  mimeType: "application/pdf",
  size: 73,
};

// SQL results are simulated. The lock and release emulate two independent
// connections seeing the same work revision until the first one commits.
function fixture(
  options: {
    unavailable?: boolean;
    blocks?: unknown[];
    missingFile?: boolean;
    badHash?: boolean;
    failedEvent?: boolean;
  } = {},
) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_ISOLATED_WORK_BINDING", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
  vi.stubEnv("TORCHLING_BOT_WORK_DELIVERY", "1");
  const statements: string[] = [];
  const deliveries: unknown[][] = [];
  const events: unknown[][] = [];
  const unlock = deferred<void>();
  let committed = false;
  let locked = false;
  const release = vi.fn();
  const connect = vi.fn(async () => {
    let writer = false;
    let saved: unknown[] | undefined;
    let recorded: unknown[] | undefined;
    const query = async (sql: string, args: unknown[] = []) => {
      statements.push(sql);
      if (sql.includes("work_run_bindings")) {
        expect(args).toEqual([
          org,
          owner.spaceId,
          owner.userId,
          run.runId,
          run.taskId,
          run.botId,
          run.threadId,
          run.attemptId,
          run.leaseFence,
          2,
        ]);
        if (locked) await unlock.promise;
        if (committed || options.unavailable) return { rows: [] };
        writer = locked = true;
        return { rows: [scope] };
      }
      if (sql.includes("m.blocks")) {
        return {
          rows: [
            { id: "message-test", threadId: run.threadId, blocks: options.blocks ?? [attachment] },
          ],
        };
      }
      if (sql.includes("public.artifacts")) {
        expect(args).toEqual([
          file.id,
          run.runId,
          owner.spaceId,
          owner.userId,
          run.botId,
          scope.group_id,
          run.attemptId,
        ]);
        return {
          rows: options.missingFile ? [] : [options.badHash ? { ...file, hash: "invalid" } : file],
        };
      }
      if (sql.includes("set_config")) expect(args).toEqual([scope.request_id]);
      if (sql.startsWith("INSERT INTO torchling_governance.work_deliveries")) saved = args;
      if (sql.includes("work_events")) {
        if (options.failedEvent) throw new Error("private database error");
        recorded = args;
      }
      if (sql === "COMMIT" && saved && recorded) {
        deliveries.push(saved);
        events.push(recorded);
        committed = true;
      }
      if (writer && (sql === "COMMIT" || sql === "ROLLBACK")) unlock.resolve();
      return { rowCount: 1, rows: [] };
    };
    return { query, release };
  });
  const complete = torchlingWorkCompletion({ connect } as unknown as Pool, {} as PrismaClient)!;
  const finish = () => runAsTenant(owner, () => complete(run));
  return { complete, connect, finish, statements, deliveries, events, release };
}

describe("post-commit native callback", () => {
  it("only forwards server run identifiers on success and contains callback errors", async () => {
    const notify = vi.fn(async () => {
      throw new Error("sensitive failure");
    });
    await notifyNativeCompletion(notify, {
      ...run,
      leaseOwner: "worker",
      outcome: "failed",
      error: "failure",
    });
    expect(notify).not.toHaveBeenCalled();
    await expect(notifyNativeCompletion(notify, finished)).resolves.toBeUndefined();
    expect(notify).toHaveBeenCalledExactlyOnceWith(run);
  });
  it("performs no checkout in a bypass context, across spaces, or for managed threads", async () => {
    const f = fixture();
    await f.complete(run);
    await runAsSystem("offline test", () => f.complete(run));
    await runAsTenant({ ...owner, spaceId: "elsewhere" }, () => f.complete(run));
    await runAsTenant(owner, () => f.complete({ ...run, threadId: "tlt_managed" }));
    expect(f.connect).not.toHaveBeenCalled();
  });
  it("reads the master switch as off unless the deployment sets exactly one", () => {
    expect(botWorkDeliveryEnabled({})).toBe(false);
    expect(botWorkDeliveryEnabled({ TORCHLING_BOT_WORK_DELIVERY: "" })).toBe(false);
    expect(botWorkDeliveryEnabled({ TORCHLING_BOT_WORK_DELIVERY: "0" })).toBe(false);
    expect(botWorkDeliveryEnabled({ TORCHLING_BOT_WORK_DELIVERY: "true" })).toBe(false);
    expect(botWorkDeliveryEnabled({ TORCHLING_BOT_WORK_DELIVERY: "1" })).toBe(true);
  });
  it("refuses a wired callback and checks out nothing while the master switch is off", async () => {
    const f = fixture();
    vi.stubEnv("TORCHLING_BOT_WORK_DELIVERY", undefined);
    const wired = torchlingWorkCompletion(
      { connect: f.connect } as unknown as Pool,
      {} as PrismaClient,
    );
    expect(wired).toBeTypeOf("function");
    await expect(runAsTenant(owner, () => wired!(run))).rejects.toBeInstanceOf(
      WorkDeliveryDisabledError,
    );
    vi.stubEnv("TORCHLING_ISOLATED_WORK_BINDING", undefined);
    expect(
      torchlingWorkCompletion({ connect: f.connect } as unknown as Pool, {} as PrismaClient),
    ).toBeUndefined();
    expect(f.connect).not.toHaveBeenCalled();
  });
  it("refuses an already-wired callback once the master switch is revoked", async () => {
    const f = fixture();
    vi.stubEnv("TORCHLING_BOT_WORK_DELIVERY", "0");
    await expect(f.finish()).rejects.toBeInstanceOf(WorkDeliveryDisabledError);
    vi.stubEnv("TORCHLING_BOT_WORK_DELIVERY", "1");
    vi.stubEnv("TORCHLING_ISOLATED_WORK_BINDING", "0");
    await expect(f.finish()).rejects.toBeInstanceOf(WorkDeliveryDisabledError);
    expect(f.connect).not.toHaveBeenCalled();
    expect(f.deliveries).toHaveLength(0);
    expect(f.events).toHaveLength(0);
  });
  it("requires a current binding and authorized scope before reading any messages", async () => {
    const f = fixture({ unavailable: true });
    await f.finish();
    expect(f.statements.some((sql) => sql.includes("m.blocks"))).toBe(false);
    expect(f.deliveries).toHaveLength(0);
  });
  it("sets the binding proof before the insert and never proves a delivery without a binding", async () => {
    const f = fixture();
    await f.finish();
    const proof = f.statements.findIndex((sql) => sql.includes("set_config"));
    const insert = f.statements.findIndex((sql) =>
      sql.startsWith("INSERT INTO torchling_governance.work_deliveries"),
    );
    expect(proof).toBeGreaterThan(-1);
    expect(proof).toBeLessThan(insert);
    expect(f.deliveries[0]![9]).toBe(scope.request_id);
    expect(f.deliveries[0]![15]).toBe(owner.userId);
    expect(f.statements[insert]).toContain("$15,true,$16");
    const missing = fixture({ unavailable: true });
    await missing.finish();
    expect(missing.statements.some((sql) => sql.includes("set_config"))).toBe(false);
    expect(missing.deliveries).toHaveLength(0);
  });
  it("takes the immutable snapshot from the persisted artifact, and commits one revision across concurrent callbacks", async () => {
    const f = fixture();
    await Promise.all([f.finish(), f.finish()]);
    await f.finish();
    expect(f.deliveries).toHaveLength(1);
    expect(f.events).toHaveLength(1);
    const delivery = f.deliveries[0]!;
    expect(delivery.slice(1, 10)).toEqual([
      org,
      owner.spaceId,
      scope.work_id,
      2,
      scope.previous_id,
      run.botId,
      scope.bot_name,
      1,
      scope.request_id,
    ]);
    expect(delivery.slice(12)).toEqual([
      file.name,
      "v3",
      `SHA-256 ${file.hash}`,
      owner.userId,
      scope.creator_name,
      run.runId,
      file.id,
    ]);
    expect(f.events[0]).toEqual([
      delivery[0],
      org,
      owner.spaceId,
      scope.work_id,
      scope.revision,
      owner.userId,
      run.botId,
      1,
      scope.previous_id,
      scope.reviewer_id,
      scope.request_id,
      delivery[10],
      scope.bot_name,
    ]);
    expect(f.release).toHaveBeenCalledTimes(3);
  });
  it("does not treat prose or two different visible files as a single deliverable", async () => {
    for (const blocks of [
      [{ kind: "text", text: "artifact-id" }],
      [attachment, { ...attachment, artifactId: "second" }],
    ]) {
      const f = fixture({ blocks });
      await f.finish();
      expect(f.statements.some((sql) => sql.includes("public.artifacts"))).toBe(false);
      expect(f.deliveries).toHaveLength(0);
    }
  });
  it("rejects missing ownership proof and malformed SHA-256 metadata", async () => {
    for (const options of [{ missingFile: true }, { badHash: true }]) {
      const f = fixture(options);
      await f.finish();
      expect(f.statements.some((sql) => sql.includes("work_deliveries"))).toBe(false);
    }
  });
  it("rolls back a failed audit write and hides database details from the executor", async () => {
    const f = fixture({ failedEvent: true });
    await expect(f.finish()).rejects.toThrow(/^Work delivery unavailable$/);
    expect(f.statements.at(-1)).toBe("ROLLBACK");
    expect(f.release).toHaveBeenCalledWith(false);
    expect(f.deliveries).toHaveLength(0);
    await expect(
      runAsTenant(owner, () => notifyNativeCompletion(f.complete, finished)),
    ).resolves.toBeUndefined();
    expect(f.events).toHaveLength(0);
  });
});
