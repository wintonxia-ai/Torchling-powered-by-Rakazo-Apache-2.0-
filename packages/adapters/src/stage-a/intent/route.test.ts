import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { StageATx } from "@rakazo/contracts/stage-a";
import {
  buildRegisteredStep,
  ExecutionContextSchema,
  StepLayersSchema,
} from "@rakazo/contracts/stage-a";
import { deferred } from "@rakazo/core/test-async";
import { afterEach, expect, it, vi } from "vitest";
import type { Deps } from "../../models/torchling-router/turn-routing.js";
import { reference } from "./digest.js";
import type { Candidate, Observation, Routing } from "./route.js";
import { selectModel } from "./route.js";
import { loadStepSkills, skillPort } from "./skill-read.js";

const ref = (id: string) => reference(id, "1", id);
const gate = { result: "pass", reason: "allowed" };
const ctx = ExecutionContextSchema.parse({
  v: 1,
  scope: {
    orgId: "org",
    spaceId: "space",
    userId: "u",
    botId: "b",
    threadId: "t",
    channel: "native",
  },
  trace: { messageId: "m", turnId: "t", runId: "r", inferenceId: "i", requestId: "q", stepId: "s" },
  identity: ref("identity"),
  position: null,
  purpose: "chat",
  basis: [],
  requiredEvidence: [],
  skills: [ref("a"), ref("b")],
  permission: {
    layers: [gate, gate, gate, gate],
    allowed: true,
    decision: "allow",
    reason: "ok",
    nextAction: null,
    actorMode: "delegate",
    action: {
      operationId: "op",
      action: "read",
      target: ref("doc"),
      contentDigest: ref("doc").digest,
      count: 1,
      bytes: 100,
      reversible: true,
    },
    policyRev: "1",
    resourceRevs: [],
    validUntil: "2031-01-01T00:00:00Z",
  },
  eligibleModels: [ref("small"), ref("main")],
  selectedPath: "conversation",
  rootId: "root",
  ancestors: [],
  authEpoch: "1",
});
const signal = new AbortController().signal;
const candidate = (tier: string): Candidate => ({
  model: ref(tier),
  tier,
  main: tier === "main",
  access: true,
  outbound: true,
  purposes: ["chat"],
  capabilities: ["text"],
  paths: ["conversation"],
});
const plan = (): Routing => ({
  vision: false,
  candidates: [candidate("small"), candidate("main")],
  current: async () => true,
  grader: {
    kind: "localFree",
    model: ref("local"),
    reserve: vi.fn(async () => ref("hold")),
    grade: vi.fn(async () => "small"),
  },
});
afterEach(() => vi.restoreAllMocks());
it("aborts exactly at the 500 ms deadline, never accepts a late result or grades twice", async () => {
  const ready = deferred<AbortSignal>(),
    late = deferred<string>();
  const clock = new AbortController();
  let now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const timer = vi.spyOn(AbortSignal, "timeout").mockReturnValue(clock.signal);
  const p = plan(),
    seen: Observation[] = [];
  p.grader!.grade = vi.fn(async (data, _, stop) => {
    expect(data).toEqual({ capability: "text", tiers: ["small", "main"] });
    ready.resolve(stop);
    return late.promise;
  });
  const selected = selectModel(ctx, "text", p, signal, async (o) => {
    seen.push(o);
  });
  const stop = await ready.promise;
  expect(timer).toHaveBeenCalledWith(500);
  now = 1500;
  clock.abort(new DOMException("timeout", "TimeoutError"));
  expect(stop.aborted).toBe(true);
  expect((await selected).modelRef.id).toBe("main");
  late.resolve("small");
  await late.promise;
  expect(seen).toMatchObject([
    {
      rule: "timeout",
      calls: 1,
      destination: ref("main"),
      startedAt: 1000,
      deadlineAt: 1500,
      fallbackAt: 1500,
      abortedAt: 1500,
      gradedMs: 500,
    },
  ]);
  if (process.env.A2_RECEIPTS === "1")
    process.stdout.write(
      "A2_CLOCK " + JSON.stringify({ kind: "deterministic", ...seen[0] }) + "\n",
    );
  expect(p.grader!.reserve).toHaveBeenCalledOnce();
});
it("filters before manual selection and never switches silently", async () => {
  const p = plan();
  p.manual = ref("small");
  p.candidates = [{ ...candidate("small"), outbound: false }, candidate("main")];
  await expect(selectModel(ctx, "text", p, signal, vi.fn())).rejects.toThrow("手选");
  expect(p.grader!.grade).not.toHaveBeenCalled();
});
it("routes only unresolved tiers, rejecting invalid or revoked destinations", async () => {
  const p = plan();
  expect((await selectModel(ctx, "text", p, signal, vi.fn())).modelRef.id).toBe("small");
  p.grader!.grade = async () => ({ tier: "small", dispatch: true });
  expect((await selectModel(ctx, "text", p, signal, vi.fn())).modelRef.id).toBe("main");
  p.current = async () => false;
  await expect(selectModel(ctx, "text", p, signal, vi.fn())).rejects.toThrow("模型设置");
});
it("does not grade a unique eligible model or a role pin", async () => {
  for (const p of [
    { ...plan(), roleModel: ref("main") },
    { ...plan(), candidates: [candidate("main")] },
  ]) {
    expect((await selectModel(ctx, "text", p, signal, vi.fn())).modelRef.id).toBe("main");
    expect(p.grader!.reserve).not.toHaveBeenCalled();
  }
});
it("checks equipment, version, live permissions and mandatory skills even with slash selection", async () => {
  const read = skillPort(async (_, ref) => ({
    ref,
    active: true,
    equipped: true,
    permitted: true,
    body: ref.id,
    authEpoch: "1",
  }));
  expect(await loadStepSkills(ctx, [ref("a")], ref("b"), read, signal)).toMatchObject([
    { body: "a", trust: "approvedSkill" },
    { body: "b" },
  ]);
  await expect(read(ctx, ref("c"), signal)).rejects.toThrow();
  await expect(read({ ...ctx, authEpoch: "2" }, ref("a"), signal)).rejects.toThrow();
  await expect(
    read({ ...ctx, scope: { ...ctx.scope, channel: "supervision" } }, ref("a"), signal),
  ).rejects.toThrow();
});

it("checks a durable DM proof and the outbound gate before a single tool-free supervised dispatch", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  try {
    const { runTorchlingTurn } = await import("../../models/torchling-router/route.js");
    const { mountRouter, routePort, skillPort, windowPort, external } = runTorchlingTurn.intent;
    const live = ExecutionContextSchema.parse({
      ...ctx,
      scope: { ...ctx.scope, channel: "supervision" },
    });
    const sent: AgentRunRequest[] = [];
    const dispatchTimes: number[] = [];
    const deps = {
      runtime: {
        describe: () => ({ capabilities: { scripted: true } }),
        run: async function* (r: AgentRunRequest) {
          sent.push(r);
          dispatchTimes.push(performance.now());
          yield { type: "done", text: "answer" };
        },
      },
    } as unknown as Deps;
    const request: AgentRunRequest = {
      botId: "b",
      runId: "r",
      threadId: "t",
      model: { provider: "test", id: "main" },
      computerModel: { provider: "test", id: "screen" },
      history: [],
      prompt: "input",
      instructions: "",
      tools: [{ name: "message_bot", description: "transfer", inputSchema: {} }],
      executeTool: vi.fn(),
    };
    const scope = {
      userId: "u",
      spaceId: "space",
      botId: "b",
      taskId: "task",
      messageRef: "m",
      publicConversation: "t",
      dmHolder: "h",
      dmTurnId: "t",
      dmFence: "1",
    };
    let active = true,
      revoked = false;
    const reserve = vi.fn(async () => ref("hold"));
    const records: Observation[] = [];
    const observed = vi.fn(async (_ctx: typeof ctx, o: Observation) => {
      records.push(o);
    });
    const slow = plan(),
      late = deferred<string>();
    let gradeSignal: AbortSignal | undefined;
    slow.grader!.grade = async (_data, _hold, stop) => {
      gradeSignal = stop;
      return late.promise;
    };
    mountRouter({
      verifyDm: async (proof) => ({ ...proof, active }),
      ports: {
        selectModel: routePort(
          async () => (revoked ? { ...plan(), candidates: [candidate("main")] } : slow),
          observed,
        ),
        readSkill: skillPort(async () => undefined),
        fitWindow: windowPort(async (model) => {
          const version = { revision: "1", authEpoch: "1", cursor: "2", model };
          return {
            version,
            total: 10000,
            recent: 1,
            threshold: 0.7,
            current: async () => version,
            allowed: () => true,
            summarize: async () => "",
            commit: async () => false,
            measure: () => ({
              tokens: 100,
              currency: "CNY",
              costMicros: "0",
              slots: 0,
              steps: 1,
              calls: 1,
              elapsedMs: 1,
            }),
          };
        }),
        buildStepRequest: async (layers, names) => buildRegisteredStep(layers, names, new Map()),
        verifyOutbound: async () =>
          revoked
            ? { ...live.permission, allowed: false, decision: "deny", reason: "revoked" }
            : live.permission,
      },
      resolve: async () => ({
        ctx: live,
        tx: {} as StageATx,
        required: [],
        model: async () => request.model,
        toolSkill: async () => {
          throw Error("no tools");
        },
        assemble: async () => ({
          layers: StepLayersSchema.parse([
            "system",
            "identity",
            null,
            { goal: "goal", constraints: [], procedure: "", evidence: [] },
            [],
            [],
            [],
            [external("file", "input")],
          ]),
          reserveOut: 1000,
          toolNames: [],
        }),
        encode: (_, step) => step,
        reserve,
      }),
    });
    const run = async () => {
      const events = [];
      for await (const e of runTorchlingTurn(deps, scope, request, "input", { signal }))
        events.push(e);
      return events;
    };
    expect(await run()).toEqual([{ type: "done", text: "answer" }]);
    expect(sent).toMatchObject([{ tools: [], executeTool: undefined, fallbackModels: [] }]);
    expect(sent[0]?.computerModel).toBeUndefined();
    expect(observed).toHaveBeenCalledOnce();
    const first = records[0]!;
    expect(first.rule).toBe("timeout");
    expect(first.calls).toBe(1);
    expect(first.destination).toEqual(ref("main"));
    expect(first.deadlineAt! - first.startedAt!).toBeCloseTo(500, 6);
    expect(first.abortedAt).toBeDefined();
    expect(dispatchTimes[0]).toBeGreaterThanOrEqual(first.fallbackAt!);
    expect(sent[0]?.model.id).toBe("main");
    expect(first.fallbackAt!).toBeGreaterThanOrEqual(first.abortedAt!);
    expect(gradeSignal?.aborted).toBe(true);
    expect(gradeSignal?.reason.name).toBe("TimeoutError");
    const snapshot = structuredClone(first);
    late.resolve("small");
    await late.promise;
    expect(records).toEqual([snapshot]);
    expect(sent).toHaveLength(1);
    if (process.env.A2_RECEIPTS === "1")
      process.stdout.write(
        "A2_CLOCK " +
          JSON.stringify({
            kind: "monotonic-real",
            ...first,
            dispatches: sent.length,
            dispatchedAt: dispatchTimes[0],
            wallStartMs: performance.timeOrigin + first.startedAt!,
            wallFallbackMs: performance.timeOrigin + first.fallbackAt!,
            lateResultDiscarded: true,
            jitterMs: first.fallbackAt! - first.deadlineAt!,
          }) +
          "\n",
      );
    revoked = true;
    await expect(run()).rejects.toThrow("revoked");
    active = false;
    await expect(run()).rejects.toThrow("持有人");
    expect(reserve).toHaveBeenCalledOnce();
    expect(sent).toHaveLength(1);
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each(["access", "egress", "capability", "path", "purpose"] as const)(
  "records %s with the exact filtered model version",
  async (reason) => {
    const p = plan();
    const invalid = {
      ...candidate("small"),
      ...{
        access: { access: false },
        egress: { outbound: false },
        capability: { capabilities: [] },
        path: { paths: [] },
        purpose: { purposes: [] },
      }[reason],
    };
    const observed: Observation[] = [];
    p.candidates = [invalid, candidate("main")];
    const selected = await selectModel(ctx, "text", p, signal, async (row) => {
      observed.push(row);
    });
    expect(selected.modelRef).toEqual(ref("main"));
    if (process.env.A2_RECEIPTS === "1")
      process.stdout.write("A2_FILTER " + JSON.stringify(observed[0]) + "\n");
    expect(observed).toMatchObject([
      {
        filtered: [{ modelRef: ref("small"), reason }],
        eligible: [ref("main")],
        rule: "only",
        calls: 0,
      },
    ]);
  },
);
it.each([499, 500, 501])(
  "checks the monotonic boundary independently of delayed timer delivery at %i ms",
  async (delay) => {
    let now = 50;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const p = plan(),
      rows: Observation[] = [];
    let observed: AbortSignal | undefined;
    p.grader!.grade = async (_d, _r, s) => {
      observed = s;
      now += delay;
      return "small";
    };
    const result = await selectModel(ctx, "text", p, signal, async (o) => {
      rows.push(o);
    });
    expect(result.modelRef.id).toBe(delay < 500 ? "small" : "main");
    expect(rows).toMatchObject([
      {
        startedAt: 50,
        deadlineAt: 550,
        gradedMs: delay,
        rule: delay < 500 ? "tier" : "timeout",
        calls: 1,
      },
    ]);
    expect(rows[0]?.fallbackAt).toBe(delay < 500 ? undefined : now);
    expect(observed?.aborted).toBe(delay >= 500);
  },
);
it("aborts a slow reservation without starting a late grade", async () => {
  const clock = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(clock.signal);
  const ready = deferred<AbortSignal>(),
    late = deferred<ReturnType<typeof ref>>();
  const p = plan(),
    rows: Observation[] = [];
  p.grader!.reserve = async (stop) => {
    ready.resolve(stop);
    return late.promise;
  };
  const selected = selectModel(ctx, "text", p, signal, async (o) => {
    rows.push(o);
  });
  const stop = await ready.promise;
  clock.abort(new DOMException("timeout", "TimeoutError"));
  expect(stop.aborted).toBe(true);
  expect((await selected).modelRef).toEqual(ref("main"));
  late.resolve(ref("late"));
  await late.promise;
  expect(p.grader!.grade).not.toHaveBeenCalled();
  expect(rows).toMatchObject([{ calls: 0, rule: "timeout" }]);
});
