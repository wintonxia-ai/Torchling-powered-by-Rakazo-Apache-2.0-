import { deferred } from "@rakazo/core/test-async";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hash } from "../../routes/torchling-work/model.js";
import type { Authority, HostAuthorization, Task } from "./dispatch.js";
import { closedHosts } from "./dispatch.js";
import type { VerifiedEvidence } from "./evidence.js";
import type { ExecutionCommand } from "./model.js";
import { ExecutionQueue, ExecutionStore } from "./queue.js";

function key(n: number) {
  return `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
}

const tenant = { org: "org", spaceId: "space", userId: "creator" };
const work = { workId: key(1), expectedRevision: 3 };
const remote = {
  ...work,
  kind: "reserve",
  requestId: key(2),
  path: "gateway_remote",
} as const;
const local = {
  ...work,
  kind: "reserve",
  requestId: key(3),
  path: "orca_local",
  bindingId: key(4),
  bindingVersion: 5,
  deviceId: "device",
} as const;
const localTarget = {
  path: local.path,
  bindingId: local.bindingId,
  bindingVersion: 5,
  deviceId: local.deviceId,
  action: "read",
  grantId: key(5),
  grantVersion: 2,
  rootRef: key(6),
  instanceDigest: hash("instance"),
  orcaBotDigest: hash("bot"),
} as const;
const remoteTarget = {
  path: remote.path,
  projectId: "project",
  repositoryId: "repository",
  branch: "main",
  action: "test",
  grantId: key(7),
  grantVersion: 1,
} as const;
const enabled = { orcaLocalHost: true, remoteGatewayHost: true };
const childId = key(9);
const human = { id: "reviewer", kind: "human", active: true } as const;
const grant = (task: Task): HostAuthorization => ({
  task,
  producer: "producer",
  instanceId: "instance",
  expiresAt: 120,
  revokedAt: null,
});
type Dispatch = Extract<ExecutionCommand, { kind: "dispatch" }>;
function childCommand(parent: Dispatch) {
  const { attemptId: parentAttemptId, ...route } = parent;
  return {
    ...route,
    parentAttemptId,
    kind: "child",
    requestId: key(10),
    assignmentId: childId,
  } as const;
}
function freeze(t: Dispatch) {
  return { ...t, kind: "unknown", requestId: key(11) } as const;
}

function setup(flags: typeof enabled | undefined = enabled) {
  const state = {
    now: 100,
    changes: {} as Record<string, unknown>,
    child: null as Authority | null,
    evidence: new Map<string, VerifiedEvidence>(),
    access: true,
  };
  function current(
    workId: string,
    path: Task["target"]["path"],
    assignmentId: string | null,
  ): Authority | null {
    if (assignmentId) return assignmentId === childId ? state.child : null;
    return {
      ...tenant,
      workId,
      revision: 3,
      state: "open",
      reviewerId: human.id,
      reviewer: human,
      criteria: "All checks pass",
      criteriaVersion: 1,
      botId: "bot",
      assignmentId: key(8),
      parentAttemptId: null,
      target: path === remote.path ? remoteTarget : localTarget,
      authorized: true,
      revokedAt: null,
      expiresAt: 130,
      ...state.changes,
    };
  }
  const authenticate = vi.fn(async (task: Task): Promise<HostAuthorization | null> => grant(task));
  const reader = {
    now: () => state.now,
    current,
    authenticate,
    verifiedEvidence: (id: string) => state.evidence.get(id) ?? null,
    mayAnswer: (user: string, conversation: string) =>
      user === tenant.userId && conversation === "thread" && state.access,
  };
  const store = new ExecutionStore();
  const queue = new ExecutionQueue(tenant, reader, flags, store);
  // Count actual task handoffs separately from authentication attempts or
  // the number of database calls. Only successfully dequeued tasks get here.
  const tasks: Task[] = [];
  async function dispatch(input: Dispatch) {
    const task = await queue.dequeue(input);
    tasks.push(task);
    return task;
  }
  function allowChild(parent: Dispatch, target: Authority["target"] = remoteTarget) {
    const lead = current(parent.workId, target.path, null);
    if (!lead) throw new Error("Expected lead");
    state.child = {
      ...lead,
      assignmentId: childId,
      parentAttemptId: parent.attemptId,
      botId: "helper",
      target,
    };
  }
  function peer(identity = tenant) {
    if (identity === tenant) return new ExecutionQueue(tenant, reader, flags, store);
    return new ExecutionQueue(
      identity,
      {
        ...reader,
        current(...args) {
          const a = current(...args);
          return a && { ...a, ...identity };
        },
      },
      flags,
      store,
    );
  }
  return { state, queue, dispatch, tasks, authenticate, reader, allowChild, peer };
}

beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
});

describe("A04-5 locked handoff", () => {
  it("cannot instantiate the offline queue outside isolation", () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "0");
    expect(() => setup()).toThrow(expect.objectContaining({ code: "FORBIDDEN" }));
  });

  it("defaults to both hosts closed even when an authenticator is supplied", async () => {
    const { reader, authenticate } = setup();
    const queue = new ExecutionQueue(tenant, reader, undefined, new ExecutionStore());
    for (const input of [local, { ...remote, workId: key(12) }]) {
      await expect(queue.dequeue(queue.reserve(input))).rejects.toMatchObject({
        code: "UNVERIFIED_HOST",
      });
    }
    expect(authenticate).not.toHaveBeenCalled();
    expect(queue.dispatchedCount).toBe(0);
  });

  it("cannot enable one host with the other's authorization", async () => {
    const { queue, dispatch, tasks } = setup({ ...closedHosts, orcaLocalHost: true });
    await expect(dispatch(queue.reserve(remote))).rejects.toMatchObject({
      code: "UNVERIFIED_HOST",
    });
    expect(tasks).toHaveLength(0);
  });

  it.each([
    { reviewer: null },
    { reviewerId: "" },
    { reviewer: { ...human, kind: "bot" } },
    { reviewer: { ...human, active: false } },
    { reviewer: { ...human, id: "someone" } },
    { reviewerId: "new", reviewer: { ...human, id: "new" } },
    { criteria: " \r\n\t\u200b\u3000" },
    { criteria: null },
    { criteria: "changed" },
    { criteriaVersion: 2 },
    { authorized: false },
    { revokedAt: 99 },
    { expiresAt: 100 },
    { state: "approved" },
    { revision: 4 },
    { org: "cross-org" },
    { botId: "another" },
  ])("keeps zero tasks out after registration and a live change %j", async (change) => {
    const { queue, state, dispatch, tasks, authenticate } = setup();
    const registered = queue.reserve(remote);
    state.changes = change;
    await expect(dispatch(registered)).rejects.toMatchObject({ code: expect.any(String) });
    expect(authenticate).not.toHaveBeenCalled();
    expect(tasks).toHaveLength(0);
    expect(queue.dispatchedCount).toBe(0);
  });

  it("rechecks the human after asynchronous host authentication and before dequeue", async () => {
    const { queue, state, dispatch, tasks, authenticate } = setup();
    const pending = deferred<HostAuthorization>();
    authenticate.mockReturnValueOnce(pending.promise);
    const result = dispatch(queue.reserve(local));
    const task = authenticate.mock.calls[0]?.[0];
    if (!task) throw new Error("Expected host verification");
    state.changes = { reviewer: { ...human, active: false } };
    pending.resolve(grant(task));
    await expect(result).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(tasks).toHaveLength(0);
    expect(queue.dispatchedCount).toBe(0);
  });

  it("rechecks the pinned local binding when an unbind races the host", async () => {
    const { queue, dispatch, tasks, authenticate, state } = setup();
    authenticate.mockImplementationOnce(async (t) => {
      state.changes = { target: { ...localTarget, bindingVersion: 6 } };
      return grant(t);
    });
    await expect(dispatch(queue.reserve(local))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(tasks).toHaveLength(0);
  });

  it("requires a verified grant scoped to the exact task even when both flags are on", async () => {
    const { queue, authenticate, dispatch, tasks } = setup();
    const order = queue.reserve(remote);
    authenticate
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(async (t) => ({ ...grant(t), expiresAt: 100 }))
      .mockImplementationOnce(async (t) => grant({ ...t, attemptId: key(22) }))
      .mockImplementationOnce(async (t) =>
        grant({ ...t, target: { ...remoteTarget, branch: "other" } }),
      );
    for (let i = 0; i < 4; i++) {
      await expect(dispatch(order)).rejects.toMatchObject({ code: "UNVERIFIED_HOST" });
    }
    expect(tasks).toHaveLength(0);
    expect(queue.dispatchedCount).toBe(0);
  });
});

describe.each([local, remote])("A04-5 final handoff on $path", (input) => {
  it.each([
    { name: "valid", clock: [100, 100, 100], host: 300, expected: 1 },
    { name: "expired on recheck", clock: [100, 101], host: 300, expected: 0 },
    { name: "expired at handoff", clock: [100, 100, 101], host: 300, expected: 0 },
    { name: "ten short grants", clock: [100, 100, 101], host: 120, expected: 0 },
  ])("$name with work expiry 101", async ({ clock, host, expected }) => {
    const handoffs = { returned: 0, counted: 0 };
    for (let round = 0; round < (host === 120 ? 10 : 1); round++) {
      const { queue, state, reader, dispatch, authenticate, tasks } = setup();
      state.changes = { expiresAt: 101 };
      const order = queue.reserve(input);
      const ticks = [...clock];
      reader.now = () => ticks.shift() ?? clock.at(-1) ?? 101;
      authenticate.mockImplementationOnce(async (t) => ({ ...grant(t), expiresAt: host }));
      const [result] = await Promise.allSettled([dispatch(order)]);
      if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "FORBIDDEN" });
      handoffs.returned += tasks.length;
      handoffs.counted += queue.dispatchedCount;
    }
    expect(handoffs).toEqual({ returned: expected, counted: expected });
  });

  it.each([
    {
      name: "child expires during parent check",
      parent: 130,
      child: 101,
      host: 300,
      fourth: 101,
      expected: 0,
    },
    {
      name: "parent expires at handoff",
      parent: 101,
      child: 130,
      host: 300,
      fourth: 100,
      expected: 0,
    },
    {
      name: "child expires at handoff",
      parent: 130,
      child: 101,
      host: 120,
      fourth: 100,
      expected: 0,
    },
    {
      name: "host expires at handoff",
      parent: 130,
      child: 130,
      host: 101,
      fourth: 100,
      expected: 0,
    },
    {
      name: "all three remain active",
      parent: 102,
      child: 102,
      host: 102,
      fourth: 100,
      expected: 1,
    },
  ])("$name", async ({ parent, child, host, fourth, expected }) => {
    const { queue, state, dispatch, reader, authenticate, allowChild, tasks } = setup();
    state.changes = { expiresAt: parent };
    const lead = queue.reserve(input);
    allowChild(lead, input.path === local.path ? localTarget : remoteTarget);
    if (!state.child) throw new Error("Missing child grant");
    state.child.expiresAt = child;
    const ticket = queue.child(childCommand(lead));
    const clock = [100, 100, 100, fourth, 101];
    reader.now = () => clock.shift() ?? 101;
    authenticate.mockImplementationOnce(async (t) => ({ ...grant(t), expiresAt: host }));
    const [result] = await Promise.allSettled([dispatch(ticket)]);
    if (result.status === "rejected")
      expect(result.reason).toMatchObject({ code: host === 101 ? "UNVERIFIED_HOST" : "FORBIDDEN" });
    expect([tasks.length, queue.dispatchedCount]).toEqual([expected, expected]);
  });

  it.each(["parent", "child", "host"])(
    "rejects an inactive %s after registration",
    async (which) => {
      const flags = { ...enabled };
      const { queue, state, dispatch, allowChild, tasks, authenticate } = setup(flags);
      const lead = queue.reserve(input);
      allowChild(lead, input.path === local.path ? localTarget : remoteTarget);
      const ticket = queue.child(childCommand(lead));
      authenticate.mockImplementationOnce(async (task) => {
        if (which === "parent") state.changes = { authorized: false };
        if (which === "child") state.child = null;
        if (which === "host") flags.orcaLocalHost = flags.remoteGatewayHost = false;
        return grant(task);
      });
      await expect(dispatch(ticket)).rejects.toMatchObject({
        code: which === "host" ? "UNVERIFIED_HOST" : "FORBIDDEN",
      });
      expect([tasks.length, queue.dispatchedCount]).toEqual([0, 0]);
    },
  );

  it.each(["parent", "child", "host"])(
    "applies a %s revocation effective exactly at the final clock sample",
    async (which) => {
      const { queue, state, dispatch, reader, allowChild, tasks, authenticate } = setup();
      const lead = queue.reserve(input);
      allowChild(lead, input.path === local.path ? localTarget : remoteTarget);
      const ticket = queue.child(childCommand(lead));
      let proof: HostAuthorization | undefined;
      authenticate.mockImplementationOnce(async (task) => {
        proof = grant(task);
        return proof;
      });
      let tick = 0;
      reader.now = () => {
        if (++tick < 5) return 100;
        if (which === "parent") state.changes = { revokedAt: 101 };
        if (which === "child" && state.child) Object.assign(state.child, { revokedAt: 101 });
        if (which === "host" && proof) Object.assign(proof, { revokedAt: 101 });
        return 101;
      };
      await expect(dispatch(ticket)).rejects.toMatchObject({
        code: which === "host" ? "UNVERIFIED_HOST" : "FORBIDDEN",
      });
      expect([tasks.length, queue.dispatchedCount]).toEqual([0, 0]);
    },
  );
});

describe("A07 shared storage", () => {
  it("shares the default backend with another queue even when the reader object differs", async () => {
    const { reader } = setup();
    const one = new ExecutionQueue(tenant, reader, enabled);
    const two = new ExecutionQueue({ ...tenant }, { ...reader }, enabled);
    const sameWork = key(55);
    const order = one.reserve({ ...remote, workId: sameWork });
    expect(() => two.reserve({ ...local, workId: sameWork })).toThrow(
      expect.objectContaining({ code: "ROUTE_OCCUPIED" }),
    );
    const outcomes = await Promise.allSettled([one.dequeue(order), two.dequeue(order)]);
    expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(one.dispatchedCount + two.dispatchedCount).toBe(1);
  });
  it.each([
    [local, remote],
    [remote, local],
    [local, { ...local, requestId: key(51) }],
  ] as const)("one reservation across instances when %j starts first", async (first, second) => {
    const { queue, peer } = setup();
    const other = peer();
    const start = async (q: ExecutionQueue, request: typeof first | typeof second) =>
      q.dequeue(q.reserve(request));
    const results = await Promise.allSettled([start(queue, first), start(other, second)]);
    const returned = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value.target.path] : [],
    );
    expect({ returned, counted: queue.dispatchedCount + other.dispatchedCount }).toEqual({
      returned: [first.path],
      counted: 1,
    });
    expect(results[1]).toMatchObject({ status: "rejected", reason: { code: "ROUTE_OCCUPIED" } });
  });

  it("consumes the same retried request once across two independent consumers", async () => {
    const { queue, peer, authenticate } = setup();
    const other = peer();
    const a = queue.reserve(remote);
    const b = other.reserve(remote);
    const results = await Promise.allSettled([queue.dequeue(a), other.dequeue(b)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(a).toEqual(b);
    expect(authenticate).toHaveBeenCalledTimes(2);
    expect(queue.dispatchedCount + other.dispatchedCount).toBe(1);
    await expect(other.dequeue(b)).rejects.toMatchObject({ code: "ROUTE_CONFLICT" });
  });

  it("scopes the same work id by organization and space, never by actor or reader identity", async () => {
    const { queue, peer } = setup();
    const anotherOrg = peer({ ...tenant, org: "another" });
    const anotherSpace = peer({ ...tenant, spaceId: "another" });
    const lead = queue.reserve(local);
    const tasks = await Promise.all([
      queue.dequeue(lead),
      anotherOrg.dequeue(anotherOrg.reserve(remote)),
      anotherSpace.dequeue(anotherSpace.reserve(remote)),
    ]);
    expect(new Set(tasks.map((task) => task.routeId)).size).toBe(3);
    await expect(anotherSpace.dequeue(lead)).rejects.toMatchObject({ code: "ROUTE_CONFLICT" });
    await expect(anotherOrg.dequeue(lead)).rejects.toMatchObject({ code: "ROUTE_CONFLICT" });
    const otherActor = peer({ ...tenant, userId: "different" });
    expect(() => otherActor.reserve(remote)).toThrow(
      expect.objectContaining({ code: "FORBIDDEN" }),
    );
    await expect(otherActor.dequeue(lead)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("retains the inherited path and unknown occupancy across queues", async () => {
    const { queue, peer, allowChild } = setup();
    const other = peer();
    const order = queue.reserve(remote);
    allowChild(order);
    const child = other.child(childCommand(order));
    const pending = queue.dequeue(child);
    other.unknown(freeze(order));
    await expect(pending).rejects.toMatchObject({ code: "ROUTE_CONFLICT" });
    await expect(queue.dequeue(order)).rejects.toMatchObject({ code: "ROUTE_CONFLICT" });
    expect(() => peer().reserve(local)).toThrow(
      expect.objectContaining({ code: "ROUTE_OCCUPIED" }),
    );
    expect(queue.dispatchedCount + other.dispatchedCount).toBe(0);
  });
});

describe("A07 single route and independent child assignments", () => {
  it.each([
    [remote, local],
    [local, remote],
  ] as const)(
    "allows exactly one first dispatch with competing paths, first %j",
    async (first, second) => {
      const { queue, dispatch, tasks, authenticate } = setup();
      const enter = async (value: typeof local | typeof remote) => dispatch(queue.reserve(value));
      const results = await Promise.allSettled([enter(first), enter(second)]);
      expect(results[0]?.status).toBe("fulfilled");
      expect(results[1]).toMatchObject({ status: "rejected", reason: { code: "ROUTE_OCCUPIED" } });
      expect(authenticate).toHaveBeenCalledTimes(1);
      expect(tasks).toHaveLength(1);
      expect(tasks[0]?.target.path).toBe(first.path);
      expect(queue.dispatchedCount).toBe(1);
      await expect(dispatch(queue.reserve(first))).rejects.toMatchObject({
        code: "ROUTE_CONFLICT",
      });
      expect(tasks).toHaveLength(1);
    },
  );

  it("atomically consumes one ticket when two consumers both authenticate", async () => {
    const { queue, dispatch, tasks, authenticate } = setup();
    const order = queue.reserve(local);
    const results = await Promise.allSettled([dispatch(order), dispatch(order)]);
    expect(authenticate).toHaveBeenCalledTimes(2);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(tasks).toHaveLength(1);
    expect(queue.dispatchedCount).toBe(1);
  });

  it("refuses a client path override and an incompatible T17 child then inherits the exact route", async () => {
    const { queue, allowChild, dispatch, tasks } = setup();
    const order = queue.reserve(remote);
    const parent = await dispatch(order);
    const child = childCommand(order);
    const change = { ...child, path: local.path };
    expect(() => queue.child(change)).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
    allowChild(order, localTarget);
    expect(() => queue.child(child)).toThrow(expect.objectContaining({ code: "ROUTE_CONFLICT" }));
    allowChild(order, { ...remoteTarget, repositoryId: "other" });
    expect(() => queue.child(child)).toThrow(
      expect.objectContaining({ code: "NO_CHILD_ASSIGNMENT" }),
    );
    expect(tasks).toHaveLength(1);
    allowChild(order);
    const assigned = queue.child(child);
    expect(queue.child(child)).toEqual(assigned);
    expect(await dispatch(assigned)).toMatchObject({
      routeId: parent.routeId,
      generation: parent.generation,
      fence: parent.fence,
      parentAttemptId: parent.attemptId,
      assignmentId: childId,
      target: remoteTarget,
    });
    expect(tasks).toHaveLength(2);
  });

  it("revoking the parent also stops a previously registered child", async () => {
    const { queue, allowChild, dispatch, tasks, state } = setup();
    const parent = queue.reserve(remote);
    allowChild(parent);
    const child = queue.child(childCommand(parent));
    state.changes = { authorized: false };
    await expect(dispatch(child)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(tasks).toHaveLength(0);
  });

  it("unknown while checking the host keeps the slot, including all pending children", async () => {
    const { queue, allowChild, dispatch, tasks } = setup();
    const order = queue.reserve(remote);
    allowChild(order);
    const child = queue.child(childCommand(order));
    const inFlight = dispatch(order);
    expect(() => queue.unknown({ ...freeze(order), requestId: remote.requestId })).toThrow(
      expect.objectContaining({ code: "REQUEST_CONFLICT" }),
    );
    queue.unknown(freeze(order));
    queue.unknown(freeze(order));
    await expect(inFlight).rejects.toMatchObject({ code: "ROUTE_CONFLICT" });
    await expect(dispatch(child)).rejects.toMatchObject({ code: "ROUTE_CONFLICT" });
    expect(() => queue.reserve(local)).toThrow(expect.objectContaining({ code: "ROUTE_OCCUPIED" }));
    expect(() => queue.reserve(remote)).toThrow(
      expect.objectContaining({ code: "ROUTE_CONFLICT" }),
    );
    expect(tasks).toHaveLength(0);
  });
});

const question = { questionId: key(30), conversationId: "thread" };
const receiptId = key(32);
const localRun = { path: local.path, runId: "run-1", sessionId: "session-1" } as const;
const remoteRun = { path: remote.path, gatewayTaskId: "gateway-1" } as const;

async function running(input: typeof local | typeof remote) {
  const test = setup();
  const { state, queue, dispatch } = test;
  const order = queue.reserve(input);
  const task = await dispatch(order);
  const { org, spaceId, workId, revision, attemptId, assignmentId, generation, fence } = task;
  const receipt = { ...work, kind: "receipt", evidenceId: key(31), attemptId } as const;
  const run = input.path === local.path ? localRun : remoteRun;
  const evidence: VerifiedEvidence = {
    receiptId,
    evidenceId: receipt.evidenceId,
    question,
    event: {
      org,
      spaceId,
      workId,
      revision,
      attemptId,
      generation,
      fence,
      producer: "producer",
      instanceId: "instance",
      kind: "clarification",
      eventKey: "event-1",
      eventSeq: 1,
      occurredAt: 95,
      expiresAt: 110,
      run,
      bodyHash: hash(question),
    },
  };
  state.evidence.set(receipt.evidenceId, evidence);
  const answer = {
    ...question,
    receiptId,
    workId,
    attemptId,
    assignmentId,
    run,
    text: "Check the docs",
  };
  return { ...test, order, answer, evidence, receipt };
}

describe("T27 evidence and T28 clarification", () => {
  it("shares the receipt and one-time question settlement across independent queues", async () => {
    const { queue, peer, receipt, answer } = await running(remote);
    const second = peer();
    expect(second.receipt(receipt)).toBe("recorded");
    expect(queue.receipt(receipt)).toBe("recorded");
    expect(queue.answer(answer).receiptId).toBe(receiptId);
    expect(() => second.answer(answer)).toThrow(
      expect.objectContaining({ code: "CLARIFICATION_CONFLICT" }),
    );
  });
  it.each([local, remote])("settles once with only the identifiers for $path", async (input) => {
    const { queue, answer, receipt } = await running(input);
    expect(queue.receipt(receipt)).toBe("recorded");
    expect(queue.receipt(receipt)).toBe("recorded");
    expect(queue.answer(answer)).toEqual({ receiptId, questionId: question.questionId });
    expect(() => queue.answer(answer)).toThrow(
      expect.objectContaining({ code: "CLARIFICATION_CONFLICT" }),
    );
  });

  it("refuses self-reported verification, missing evidence and a different host instance", async () => {
    const { queue, evidence, receipt } = await running(remote);
    const forged = { ...receipt, verified: true, event: evidence.event };
    expect(() => queue.receipt(forged)).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
    expect(() => queue.receipt({ ...receipt, evidenceId: key(41) })).toThrow(
      expect.objectContaining({ code: "UNVERIFIED_RECEIPT" }),
    );
    evidence.event.instanceId = "another";
    expect(() => queue.receipt(receipt)).toThrow(expect.objectContaining({ code: "FORBIDDEN" }));
  });

  it.each([
    { ...localRun, runId: "" },
    { ...localRun, sessionId: "  " },
    { ...localRun, runId: "00000000-0000-0000-0000-000000000000" },
    { ...localRun, sessionId: "PENDING" },
    { ...localRun, sessionId: localRun.runId },
    { ...localRun, gatewayTaskId: "mixed" },
    { ...remoteRun, gatewayTaskId: "none" },
    { ...remoteRun, sessionId: null },
  ])("rejects malformed runtime identity %j before pinning it", async (run) => {
    const { queue, evidence, receipt } = await running(run.path === local.path ? local : remote);
    evidence.event.run = run;
    expect(() => queue.receipt(receipt)).toThrow(
      expect.objectContaining({ code: "UNVERIFIED_RECEIPT" }),
    );
  });

  it("does not let an altered question or a cross-work receipt reserve an answer", async () => {
    const { queue, evidence, answer, receipt } = await running(local);
    evidence.question = { ...question, conversationId: "other-thread" };
    expect(() => queue.receipt(receipt)).toThrow(
      expect.objectContaining({ code: "UNVERIFIED_RECEIPT" }),
    );
    evidence.question = question;
    evidence.event.workId = key(44);
    expect(() => queue.receipt(receipt)).toThrow(expect.objectContaining({ code: "FORBIDDEN" }));
    expect(() => queue.answer(answer)).toThrow(
      expect.objectContaining({ code: "CLARIFICATION_CONFLICT" }),
    );
  });

  it("rejects a parent receipt on a dispatched child and does not let the child repin the same run", async () => {
    const { queue, evidence, receipt, state, order, allowChild, dispatch } = await running(remote);
    allowChild(order);
    const child = await dispatch(queue.child(childCommand(order)));
    expect(() => queue.receipt({ ...receipt, attemptId: child.attemptId })).toThrow(
      expect.objectContaining({ code: "RECEIPT_CONFLICT" }),
    );
    expect(queue.receipt(receipt)).toBe("recorded");
    const childReceipt = { ...receipt, attemptId: child.attemptId, evidenceId: key(45) };
    const second = {
      receiptId: key(46),
      evidenceId: childReceipt.evidenceId,
      question: null,
      event: {
        ...evidence.event,
        attemptId: child.attemptId,
        eventKey: "event-2",
        kind: "progress",
      },
    };
    state.evidence.set(childReceipt.evidenceId, second);
    expect(() => queue.receipt(childReceipt)).toThrow(
      expect.objectContaining({ code: "RECEIPT_CONFLICT" }),
    );
    second.event.run = { ...remoteRun, gatewayTaskId: "gateway-2" };
    expect(queue.receipt(childReceipt)).toBe("recorded");
  });

  it("does not reassign an evidence reference to another event", async () => {
    const { queue, evidence, receipt } = await running(local);
    expect(queue.receipt(receipt)).toBe("recorded");
    evidence.receiptId = key(47);
    evidence.event = { ...evidence.event, kind: "progress", eventKey: "event-2", eventSeq: 2 };
    evidence.question = null;
    expect(() => queue.receipt(receipt)).toThrow(
      expect.objectContaining({ code: "RECEIPT_CONFLICT" }),
    );
  });

  it("binds answers to the original order, attempt, assignment, receipt, conversation and session", async () => {
    const { queue, answer, dispatch, order, allowChild, state, receipt } = await running(local);
    expect(queue.receipt(receipt)).toBe("recorded");
    const other = await dispatch(queue.reserve({ ...local, workId: key(42) }));
    allowChild(order, localTarget);
    const child = await dispatch(queue.child(childCommand(order)));
    for (const change of [
      { workId: other.workId, attemptId: other.attemptId },
      { attemptId: child.attemptId, assignmentId: child.assignmentId },
      { assignmentId: childId },
      { receiptId: key(43) },
      { conversationId: "elsewhere" },
      { run: { ...localRun, runId: "other" } },
      { run: { ...localRun, sessionId: "other" } },
    ]) {
      expect(() => queue.answer({ ...answer, ...change })).toThrow(
        expect.objectContaining({ code: "CLARIFICATION_CONFLICT" }),
      );
    }
    state.access = false;
    expect(() => queue.answer(answer)).toThrow(expect.objectContaining({ code: "FORBIDDEN" }));
    state.access = true;
    expect(queue.answer(answer).receiptId).toBe(receiptId);
  });

  it("does not accept another gateway task or a local identifier on a remote answer", async () => {
    const { queue, answer, receipt } = await running(remote);
    queue.receipt(receipt);
    expect(() =>
      queue.answer({ ...answer, run: { ...remoteRun, gatewayTaskId: "other" } }),
    ).toThrow(expect.objectContaining({ code: "CLARIFICATION_CONFLICT" }));
    const mixed = { ...remoteRun, runId: "local" };
    expect(() => queue.answer({ ...answer, run: mixed })).toThrow(
      expect.objectContaining({ code: "INVALID_INPUT" }),
    );
  });

  it("archives late questions after an unknown outcome without authorizing a reply or retry", async () => {
    const { queue, order, answer, dispatch, tasks, receipt } = await running(remote);
    queue.unknown(freeze(order));
    expect(queue.receipt(receipt)).toBe("archived");
    expect(() => queue.answer(answer)).toThrow(expect.objectContaining({ code: "ROUTE_CONFLICT" }));
    await expect(dispatch(order)).rejects.toMatchObject({ code: "ROUTE_CONFLICT" });
    expect(() => queue.reserve(local)).toThrow(expect.objectContaining({ code: "ROUTE_OCCUPIED" }));
    expect(tasks).toHaveLength(1);
  });
});
