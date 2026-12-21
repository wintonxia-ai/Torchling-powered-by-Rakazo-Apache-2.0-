import type { ExecutionContext, PositionPin } from "@rakazo/contracts/stage-a";
import { ExecutionContextSchema } from "@rakazo/contracts/stage-a";
import type { AccessTx } from "@rakazo/db";
import { commitAccessOnce, measurePosition, positionLabels, sixFields } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import {
  authorizeOperation,
  stageAHooks,
  wireGuard,
  withAuthorizedTurn,
} from "./dispatch-guard.js";
import {
  action,
  body,
  entry,
  facts,
  limit,
  model,
  ref,
  scope,
  signal,
  step,
  trace,
  tx,
} from "./fixture.js";
import {
  cleanHistory,
  guardSystem,
  PositionCache,
  renderPosition,
  selectPositions,
  systemSlot,
} from "./position.prompt.js";
import type { AccessSource } from "./resolve.js";
import { createAccess } from "./resolve.js";

const entries = [entry("A"), entry("B", "7", false)];
const activation = { required: true, aux: [{ role: "B", dutyIds: ["review"] }] };
it("selects default, specialty, single, explicit and composite duties without copying identities", async () => {
  expect(selectPositions(entries, { required: false })?.reason).toBe("default");
  expect(selectPositions(entries, { required: true, specialty: "B" })?.primary.id).toBe("B");
  expect(selectPositions(entries, { required: true, role: "A" })?.reason).toBe("explicit");
  expect(selectPositions([entry("B")], { required: true })?.reason).toBe("single");
  expect(selectPositions([], { required: false })).toBeNull();
  expect(() => selectPositions([], { required: true })).toThrow();
  expect(() => selectPositions([entry("A"), entry("B")], { required: true })).toThrow();
  const cache = new PositionCache();
  const read = vi.fn(async (r: { id: string; rev: string }) => body(r.id, r.rev));
  const pin = await cache.resolve(scope, entries, activation, "zh", limit, read);
  if (!pin) throw Error();
  expect(pin.six[1]).toEqual(["核对A", "交付A", "核对B"]);
  expect(pin.additions[0]?.dutyIds).toEqual(["review"]);
  expect(pin.six[0]).toBe("A7");
  const { text } = renderPosition(pin);
  expect(text).not.toContain("交付B");
  expect(text.match(/【.*?】/g)).toEqual(positionLabels.map((s) => `【${s}】`));
  expect(() => renderPosition({ ...pin, contentDigest: "a".repeat(64) })).toThrow();
  const measured = measurePosition(sixFields(body("🌕")), limit);
  expect(measured.length).toBe([...measured.text].length);
  expect(() => measurePosition(measured.six, measured.text.indexOf("严禁泄密"))).toThrow(
    "边界与禁区",
  );
  expect(() => measurePosition(measured.six, measured.text.indexOf("复核完成"))).toThrow(
    "交付与验收标准",
  );
  await cache.resolve(scope, entries, activation, "zh", limit, read);
  expect(read).toHaveBeenCalledTimes(2);
  cache.invalidate();
  await cache.resolve(scope, entries, activation, "zh", limit, read);
  expect(read).toHaveBeenCalledTimes(4);
});
async function scenario() {
  const cache = new PositionCache();
  const p = await cache.resolve(scope, entries, activation, "zh", limit, async (r) => body(r.id));
  if (!p) throw Error();
  const pin: PositionPin = { ...p, locked: true };
  const state = { revision: "7", withdraw: "", debug: true };
  const pause = vi.fn(async () => {});
  const source: AccessSource = {
    vector: async (_, t) => ({
      base: {
        identity: ref("identity"),
        purpose: t.workId ? "work" : "chat",
        basis: [],
        requiredEvidence: [],
        skills: [],
        eligibleModels: [model],
        selectedPath: "conversation",
        rootId: "root",
        ancestors: [],
        authEpoch: "1",
        ...(t.dispatchId
          ? {
              goal: ref("goal"),
              criteria: ref("criteria"),
              review: ref("review"),
              dispatchReceipt: ref("receipt"),
            }
          : {}),
      },
      entries: [entry("A", state.revision), entry("B", state.revision, false)],
      activation,
      limit,
      language: "zh",
      read: action("read"),
      ...(t.dispatchId ? { locked: pin, task: ref("task") } : {}),
    }),
    body: async (_, r) => body(r.id, r.rev),
    facts: async (_s, _t, e) => {
      const f = facts(e);
      if (!state.debug) f.revoked = ["debug"];
      if (e.action === "debug") f.domain = "debug";
      if (state.withdraw === "bot") f.enabled = false;
      if (state.withdraw === "ban") f.prohibited = true;
      if (state.withdraw === "appointment") f.appointments = [];
      if (state.withdraw === "tool" && e.action === "tool") f.grants = [];
      if (state.withdraw === "data") f.object.allowed = false;
      return f;
    },
    classifySend: async () => action("send"),
    pause,
  };
  const { ports } = createAccess(source);
  const get = async (id: string, old = true) => {
    const t = {
      ...trace,
      inferenceId: id,
      ...(old ? { workId: "work", dispatchId: "dispatch" } : {}),
    };
    const ctx = await ports.resolveExecutionContext(
      scope,
      t,
      signal,
      old ? ref("task") : undefined,
    );
    if ("code" in ctx) throw Error(ctx.reason);
    return ExecutionContextSchema.parse({ ...ctx, selectedModel: model });
  };
  return { ports, state, pause, get };
}
for (const timing of ["before", "after"])
  it(`keeps v7 for I2 when only debug is lost ${timing} tool return`, async () => {
    const { ports, state, get } = await scenario();
    const i1 = await get("I1");
    expect(await ports.verifyOutbound(i1, step(i1), signal)).toMatchObject({ allowed: true });
    state.revision = "8";
    if (timing === "before") state.debug = false;
    const receipts: string[] = [];
    await authorizeOperation(ports, i1, action("tool"), tx, signal, async () =>
      receipts.push("ok"),
    );
    if (timing === "after") state.debug = false;
    const i2 = await get("I2");
    expect(await ports.checkAction(i2, action("debug"), tx, signal)).toMatchObject({
      allowed: false,
    });
    expect(await ports.verifyOutbound(i2, step(i2, true), signal)).toMatchObject({ allowed: true });
    expect(i2.position?.primary.rev).toBe("7");
    expect(i2.position?.additions[0]?.position.rev).toBe("7");
    expect((await get("new", false)).position?.primary.rev).toBe("8");
    expect((await get("retry")).position?.primary.rev).toBe("7");
    expect(receipts).toEqual(["ok"]);
  });
for (const key of ["tool", "data", "bot", "ban", "appointment"])
  it(`stops before a new side effect on withdrawal of ${key}`, async () => {
    const { ports, state, get, pause } = await scenario();
    const c = await get("I1");
    state.revision = "8";
    state.withdraw = key;
    const write = vi.fn(async () => true);
    await expect(authorizeOperation(ports, c, action("tool"), tx, signal, write)).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
    expect(pause).toHaveBeenCalledTimes(key === "appointment" ? 1 : 0);
  });
it("guards system, retries, history copies, channel and tool order at the wire", async () => {
  const { ports, state, get } = await scenario();
  const ctx = await get("I1");
  const raw = step(ctx);
  const initial = { step: raw, ctx, system: systemSlot(ctx, raw) };
  const target = { modelId: model.id, provider: "provider" };
  expect(() => guardSystem(initial.system, "身份")).toThrow("缺失");
  expect(() => guardSystem(initial.system, initial.system + initial.system)).toThrow("重复");
  const history = {
    role: "assistant",
    fragments: [{ source: "conversation", trust: "untrusted", body: "本轮岗位核对" }],
  } as const;
  const copied = step(ctx);
  const [a, b, c, d, e, f, , h] = copied.layers;
  const old: typeof copied = { ...copied, layers: [a, b, c, d, e, f, [history], h] };
  expect(() => systemSlot(ctx, old)).toThrow("重复");
  expect(cleanHistory(old)).toEqual(copied);
  const supervision: ExecutionContext = { ...ctx, scope: { ...scope, channel: "supervision" } };
  expect(() =>
    systemSlot(supervision, {
      ...raw,
      tools: [{ name: "send", description: "", inputSchema: {} }],
    }),
  ).toThrow("督导");
  await withAuthorizedTurn(
    {
      ports,
      initial,
      decode: async () => initial,
      classify: async () => {
        throw Error();
      },
      signal,
    },
    async () => {
      expect(stageAHooks.refreshSession?.({ runId: "r", instructions: "old" }, signal)).toBe(
        initial.system,
      );
      expect(
        stageAHooks.beforeOutbound?.(
          { runId: "r", systemPrompt: initial.system, ...target },
          signal,
        ),
      ).toBe(true);
      const check = wireGuard(target, false);
      if (!check) throw Error();
      const payload = JSON.stringify({ messages: [{ role: "system", content: initial.system }] });
      await expect(check("{}", signal)).rejects.toThrow("缺失");
      await expect(
        check(
          JSON.stringify({
            system: initial.system,
            messages: [{ role: "assistant", content: initial.system }],
          }),
          signal,
        ),
      ).rejects.toThrow("重复");
      await check(payload, signal);
      state.withdraw = "ban";
      await expect(check(payload, signal)).rejects.toThrow();
    },
  );
});

it("serializes effect receipts, denying changed arguments and a replay after revocation", async () => {
  const { ports, state, get } = await scenario();
  const c = await get("I1");
  const database = { $executeRaw: vi.fn(async () => 1) } as unknown as AccessTx;
  const key = { orgId: scope.orgId, actor: scope.userId, operationId: "op", action: "tool" };
  let receipt: { id: string; digest: string } | undefined;
  const ledger = {
    read: async () => receipt,
    record: vi.fn(async (_key: unknown, digest: string) => {
      receipt = { id: "intent", digest };
      return receipt;
    }),
  };
  const submit = (bytes: number) =>
    commitAccessOnce(
      database,
      c,
      key,
      async () => {
        const result = await ports.checkAction(c, { ...action("tool"), bytes }, tx, signal);
        if ("code" in result) throw Error(result.reason);
        return result;
      },
      ledger,
    );
  expect(await submit(1)).toEqual(await submit(1));
  await expect(submit(2)).rejects.toThrow("冲突");
  state.withdraw = "tool";
  await expect(submit(1)).rejects.toThrow();
  expect(ledger.record).toHaveBeenCalledTimes(1);
});
