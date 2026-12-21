import { deferred } from "@rakazo/core/test-async";
import type { Pool } from "@rakazo/db";
import { runAsSystem, runAsTenant } from "@rakazo/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutionCommand } from "./index.js";
import { recordExecution } from "./index.js";

const tenant = { spaceId: "space", userId: "creator" };
const work = { workId: "00000000-0000-4000-8000-000000000001", expectedRevision: 1 };
const pin = { routeId: "00000000-0000-4000-8000-000000000002", generation: 1, fence: 1 };
const attemptId = "00000000-0000-4000-8000-000000000003";
const requestId = "00000000-0000-4000-8000-000000000004";
const remote = { ...work, kind: "reserve", requestId, path: "gateway_remote" } as const;
const binding = {
  path: "orca_local",
  deviceId: "computer",
  bindingId: "00000000-0000-4000-8000-000000000005",
  bindingVersion: 2,
} as const;
const local = { ...remote, ...binding };
const active = {
  workId: work.workId,
  revision: 1,
  workState: "open",
  attemptId,
  replayed: false,
  route: { ...pin, path: remote.path, workRevision: 1, state: "active" },
};
const frozen = { ...active, route: { ...active.route, state: "unknown" } };
const dispatch = { ...work, ...pin, kind: "dispatch", attemptId } as const;
const child = {
  ...work,
  ...pin,
  kind: "child",
  requestId,
  parentAttemptId: attemptId,
  assignmentId: binding.bindingId,
} as const;
const change = {
  ...work,
  ...pin,
  ...binding,
  kind: "switch",
  requestId,
  stopProofId: work.workId,
  revokeProofId: pin.routeId,
  diffProofId: attemptId,
} as const;

// A wire stub, not a SQL interpreter. All conflict and lock errors here are simulated.
function wire(value: unknown, rollbackFailure = false) {
  const release = vi.fn();
  const query = vi.fn(async (sql: string, args?: unknown[]) => {
    if (rollbackFailure && sql === "ROLLBACK") throw new Error("connection lost");
    if (!args) return { rows: [] };
    if (value instanceof Error) throw value;
    return { rows: [{ value: await value }] };
  });
  const connect = vi.fn(async () => ({ query, release }));
  const pool = { connect } as unknown as Pool;
  const send = (input: ExecutionCommand) =>
    runAsTenant(tenant, () => recordExecution(pool, "login", input));
  const sql = () => query.mock.calls.map((c) => c[0]);
  const args = () => query.mock.calls.find((c) => c[1])?.[1];
  return { send, sql, args, connect, pool, release };
}
beforeEach(() => {
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
});

describe("isolated reservation transaction", () => {
  it("does not check out a connection without explicit isolation", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "0");
    const db = wire(active);
    await expect(db.send(remote)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.connect).not.toHaveBeenCalled();
  });

  it("cannot use a system context for registration", async () => {
    const db = wire(active);
    await expect(
      runAsSystem("exercise context refusal", () => recordExecution(db.pool, "login", remote)),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.connect).not.toHaveBeenCalled();
  });

  it.each([
    { ...remote, org: "forged" },
    { ...remote, bindingId: binding.bindingId },
    { ...local, bindingVersion: 0 },
    { ...remote, path: "direct" },
    { ...dispatch, orcaLocalHost: true, remoteGatewayHost: true },
    { ...dispatch, path: "gateway_remote" },
    { ...child, path: "orca_local" },
    { ...work, kind: "receipt", evidenceId: requestId, verified: true },
  ])("refuses client-selected scope, credentials or route overrides %j", async (invalid) => {
    const db = wire(active);
    await expect(db.send(invalid as ExecutionCommand)).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(db.connect).not.toHaveBeenCalled();
  });

  it("registers only the requested local binding with no runtime grant", async () => {
    const db = wire({ ...active, route: { ...active.route, path: local.path } });
    const result = await db.send(local);
    expect(db.args()).toEqual([
      "org",
      "space",
      "creator",
      "login",
      work.workId,
      1,
      "reserve",
      requestId,
      binding.path,
      binding.deviceId,
      binding.bindingId,
      binding.bindingVersion,
      null,
      null,
      null,
      null,
    ]);
    expect(result).toEqual({
      workId: work.workId,
      revision: 1,
      runtimeEnabled: false,
      replayed: false,
      route: { ...pin, path: local.path, state: "active" },
      attemptId,
      receipt: null,
    });
    expect(db.sql().at(-1)).toBe("COMMIT");
    expect(db.release).toHaveBeenCalledWith(false);
  });

  it.each(["orca_local", "gateway_remote"])(
    "checks the pinned reservation under lock but never enables %s in the DB service",
    async (path) => {
      const db = wire({ ...active, route: { ...active.route, path } });
      await expect(db.send(dispatch)).rejects.toMatchObject({ code: "UNVERIFIED_HOST" });
      expect(db.args()?.slice(6)).toEqual([
        "preflight",
        null,
        null,
        null,
        null,
        null,
        pin.routeId,
        1,
        1,
        attemptId,
      ]);
      expect(db.sql().at(-1)).toBe("ROLLBACK");
      expect(db.sql()).not.toContain("COMMIT");
    },
  );

  it("fails the dispatch transaction on a changed acceptance digest", async () => {
    const db = wire({ code: "INVALID_ACCEPTANCE" });
    await expect(db.send(dispatch)).rejects.toMatchObject({ code: "INVALID_ACCEPTANCE" });
    expect(db.sql().at(-1)).toBe("ROLLBACK");
  });

  it("keeps the other route blocked on simulated lock timeout and never automatically retries", async () => {
    const locked = deferred<typeof active>();
    const winner = wire(locked.promise);
    const reservation = winner.send(remote);
    await vi.waitUntil(() => winner.args());
    const loser = wire(Object.assign(new Error("busy"), { code: "55P03" }));
    await expect(loser.send(local)).rejects.toMatchObject({ code: "BUSY" });
    expect(loser.connect).toHaveBeenCalledTimes(1);
    expect(loser.sql().at(-1)).toBe("ROLLBACK");
    locked.resolve(active);
    expect((await reservation).route?.path).toBe("gateway_remote");
  });

  it("translates only the open route unique-index conflict", async () => {
    const db = wire(
      Object.assign(new Error("occupied"), {
        code: "23505",
        constraint: "execution_route_open_uq",
      }),
    );
    await expect(db.send(remote)).rejects.toMatchObject({ code: "ROUTE_OCCUPIED" });
    expect(db.sql().at(-1)).toBe("ROLLBACK");
  });

  it("pins the exact attempt, route and fence on loss of contact", async () => {
    const db = wire(frozen);
    expect(
      (await db.send({ ...work, ...pin, kind: "unknown", requestId, attemptId })).route?.state,
    ).toBe("unknown");
    expect(db.args()?.slice(6)).toEqual([
      "unknown",
      requestId,
      null,
      null,
      null,
      null,
      pin.routeId,
      1,
      1,
      attemptId,
    ]);
  });

  it("a retry sees the same frozen reservation, never a fresh active attempt", async () => {
    const db = wire({ ...frozen, replayed: true });
    expect(await db.send(remote)).toMatchObject({
      replayed: true,
      runtimeEnabled: false,
      route: { state: "unknown" },
      attemptId,
    });
  });

  it("does not revive a frozen snapshot even with the new T14 revision", async () => {
    const db = wire({ ...frozen, revision: 2 });
    await expect(db.send({ ...remote, expectedRevision: 2 })).rejects.toMatchObject({
      code: "STALE_WORK",
    });
    expect(db.sql().at(-1)).toBe("ROLLBACK");
  });

  it("still reports the pinned unknown attempt after a work revision changes", async () => {
    const db = wire({ ...frozen, revision: 2 });
    await expect(db.send({ ...work, kind: "read", expectedRevision: 2 })).resolves.toMatchObject({
      revision: 2,
      attemptId,
      route: { ...pin, state: "unknown" },
      runtimeEnabled: false,
    });
  });

  it("rejects a stale fence on a proposed child", async () => {
    await expect(wire(active).send({ ...child, fence: 2 })).rejects.toMatchObject({
      code: "ROUTE_CONFLICT",
    });
  });

  it("rejects a parent attempt from another order", async () => {
    await expect(
      wire(active).send({ ...child, parentAttemptId: binding.bindingId }),
    ).rejects.toMatchObject({ code: "ROUTE_CONFLICT" });
  });

  it("never substitutes the T17 lead for a child assignment", async () => {
    const db = wire(active);
    await expect(db.send(child)).rejects.toMatchObject({ code: "NO_CHILD_ASSIGNMENT" });
    expect(db.args()?.[6]).toBe("read");
    expect(db.sql().at(-1)).toBe("ROLLBACK");
  });

  it("a frozen parent cannot spawn a child", async () => {
    await expect(wire(frozen).send(child)).rejects.toMatchObject({ code: "ROUTE_CONFLICT" });
  });

  it("three alleged proof references cannot release a frozen order", async () => {
    const db = wire(frozen);
    await expect(db.send(change)).rejects.toMatchObject({ code: "UNVERIFIED_SWITCH" });
    expect(db.args()?.[6]).toBe("read");
    expect(db.sql().at(-1)).toBe("ROLLBACK");
  });

  it("checks lost access before exposing switch status", async () => {
    await expect(wire(null).send(change)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("does not substitute another device after losing a binding", async () => {
    const db = wire({ code: "STALE_BINDING" });
    await expect(db.send({ ...work, kind: "read" })).rejects.toMatchObject({
      code: "STALE_BINDING",
    });
    expect(db.connect).toHaveBeenCalledTimes(1);
  });

  it("an evidence id alone cannot write a runtime receipt", async () => {
    const db = wire(active);
    await expect(
      db.send({ ...work, kind: "receipt", evidenceId: requestId }),
    ).rejects.toMatchObject({ code: "UNVERIFIED_RECEIPT" });
    expect(db.args()?.[6]).toBe("read");
    expect(db.sql().at(-1)).toBe("ROLLBACK");
  });

  it("rolls back an incomplete projection instead of committing partial state", async () => {
    const db = wire({ ...active, attemptId: null });
    await expect(db.send(remote)).rejects.toThrow("Invalid execution projection");
    expect(db.sql().slice(-1)).toEqual(["ROLLBACK"]);
    expect(db.sql()).not.toContain("COMMIT");
  });

  it("propagates a missing SQL dependency and discards a connection that cannot roll back", async () => {
    const missing = Object.assign(new Error("missing function"), { code: "42883" });
    const db = wire(missing, true);
    await expect(db.send(remote)).rejects.toMatchObject({ errors: [missing, expect.any(Error)] });
    expect(db.release).toHaveBeenCalledWith(true);
    expect(db.sql()).not.toContain("COMMIT");
  });
});
