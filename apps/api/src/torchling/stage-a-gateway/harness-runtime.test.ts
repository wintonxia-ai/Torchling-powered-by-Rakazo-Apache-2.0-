import { randomUUID } from "node:crypto";
import type { HarnessTarget } from "@rakazo/contracts/stage-a";
import { createPool } from "@rakazo/db";
import { profileDigest, runtimeDigest } from "@rakazo/db/stage-a/runtime";
import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";
import type { Mount } from "../stage-a-composition/status.js";
import { transact } from "../stage-a-composition/status.js";
import { mountRuntime } from "./bind.js";
import { Gateway } from "./gateway.js";
import { runtimeService } from "./runtime.js";

it("scopes a revocation sweep before reading the owner's home and then the devices", async () => {
  const controller = new AbortController();
  let scope: unknown[] = [];
  const db = {
    release() {},
    async query(sql: string, values: unknown[] = []) {
      if (sql.includes("set_config('app.org_id'")) scope = values;
      if (sql.includes("FROM torchling_governance.personal_workspaces")) {
        expect(scope).toEqual(["org", "", "owner"]);
        return { rows: [{ space: "home" }] };
      }
      if (sql.includes("FROM public.user_devices")) {
        expect(scope).toEqual(["org", "home", "owner"]);
        return { rows: [{ id: "revoked" }] };
      }
      return { rows: [], rowCount: 1 };
    },
  };
  const pool = { connect: async () => db };
  const service = runtimeService(
    ...([
      pool,
      "org",
      {},
      {},
      controller.signal,
      { env: {} },
      undefined,
      pool,
    ] as unknown as Parameters<typeof runtimeService>),
  );
  try {
    const changed = vi.fn();
    service.watchers.add(changed);
    await service.sweep("owner");
    expect(changed).toHaveBeenCalledWith("owner");
  } finally {
    controller.abort();
  }
});

const inventory = {
  v: 1,
  kind: "inventory",
  connectionId: "6f3e2d10-1111-4000-8000-000000000001",
  deviceId: "dev_win_local_01",
  probeRequestId: "7a4b5c60-2222-4000-8000-000000000002",
  nodeKind: "local",
  os: { platform: "win32", release: "10.0.26100", arch: "x64" },
  runtimeVersion: "3.0.1-stage-a",
  hostname: "WORKSTATION-WIN11",
  isolationVerified: true,
  probedAt: "2026-12-18T04:05:59.000Z",
  capabilitiesDigest: "9285965afedf0e1fb22242d2b16a5db8db10dc601173e038920c66d174834d10",
  agents: [
    {
      agentId: "codex",
      status: "available",
      binaryVersion: "0.177.4",
      protocolVersion: "app-server/stdio",
      reason: null,
      models: [
        {
          modelId: "gpt-5.3-codex",
          label: "GPT-5.3 Codex",
          supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
          defaultReasoningEffort: "medium",
        },
      ],
      supportedPermissionModes: ["read_only", "approve_writes", "workspace_write_approved"],
    },
  ],
};
const ack = {
  v: 1,
  kind: "inventory_ack",
  connectionId: "6f3e2d10-1111-4000-8000-000000000001",
  deviceId: "dev_win_local_01",
  probeRequestId: "7a4b5c60-2222-4000-8000-000000000003",
  probedAt: "2026-12-18T04:06:00.000Z",
  capabilitiesDigest: "9285965afedf0e1fb22242d2b16a5db8db10dc601173e038920c66d174834d10",
};
const { deviceId, connectionId } = inventory;
const peer = {
  deviceId,
  connectionId,
  userId: "u",
  installationId: deviceId,
  v: 1 as const,
  capabilities: ["runtime.v1"],
};
async function fixture() {
  const send = vi.fn(),
    observe = vi.fn(async () => true);
  let clock = Date.parse(ack.probedAt);
  const gateway = new Gateway(
    peer,
    {
      authenticate: async () => true,
      reconcile: async () => [],
      observe,
      current: vi.fn(),
      commit: vi.fn(),
      receipt: vi.fn(),
      reserve: vi.fn(),
    },
    send,
    () => clock,
  );
  await gateway.receive({
    deviceId,
    connectionId,
    installationId: deviceId,
    v: 1,
    kind: "hello",
    cursors: [],
  });
  return {
    gateway,
    send,
    observe,
    advance(ms: number) {
      clock += ms;
    },
  };
}
afterEach(() => {
  vi.useRealTimers();
});
it("requires inventory on each connection and loses online status at 45s", async () => {
  const { gateway, advance } = await fixture();
  expect(gateway.readyForDispatch()).toBe(false);
  await gateway.receive(inventory);
  advance(44999);
  expect(gateway.readyForDispatch()).toBe(true);
  advance(1);
  expect(gateway.online()).toBe(false);
});
it("does not count inventory as a heartbeat", async () => {
  const { gateway, advance } = await fixture();
  advance(30000);
  await gateway.receive(inventory);
  advance(15000);
  expect(gateway.online()).toBe(false);
});
it.each([
  ["inventory_out_of_order", inventory],
  ["inventory_challenge_invalid", { ...ack, connectionId: randomUUID() }],
  ["inventory_clock_skew", { ...ack, probedAt: "2026-12-18T04:04:59.999Z" }],
  ["inventory_clock_skew", { ...ack, probedAt: "2026-12-18T04:07:00.001Z" }],
] as const)("rejects %s explicitly and disables dispatch", async (reason, frame) => {
  const { gateway, observe, send } = await fixture();
  await gateway.receive(inventory);
  await gateway.receive(ack);
  await expect(gateway.receive(frame)).rejects.toThrow(reason);
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: "inventory_rejected", reason }),
  );
  expect(gateway.readyForDispatch()).toBe(false);
  expect(observe).toHaveBeenCalledTimes(2);
});
it("refuses a digest-only first report", async () => {
  const { gateway, send, observe } = await fixture();
  await expect(gateway.receive(ack)).rejects.toThrow("inventory_digest_invalid");
  expect(observe).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "inventory_rejected", reason: "inventory_digest_invalid" }),
  );
  expect(gateway.readyForDispatch()).toBe(false);
});
it("resolves only the requested probe after persisting the matching digest", async () => {
  const { gateway, send } = await fixture();
  await gateway.receive(inventory);
  const p = gateway.requestProbe(ack.probeRequestId);
  await gateway.receive({
    ...ack,
    probedAt: "2026-12-18T04:05:59.999Z",
    probeRequestId: randomUUID(),
  });
  expect(() => gateway.requestProbe(ack.probeRequestId)).toThrow();
  await gateway.receive(ack);
  await expect(p).resolves.toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
});
it("fails the pending probe on disconnect", async () => {
  const { gateway } = await fixture();
  const p = gateway.requestProbe(randomUUID());
  gateway.disconnect();
  await expect(p).rejects.toMatchObject({ code: "NODE_OFFLINE" });
});
it("returns a bounded timeout after 15s", async () => {
  vi.useFakeTimers();
  const { gateway } = await fixture();
  const p = gateway.requestProbe(randomUUID());
  vi.advanceTimersByTime(15000);
  await expect(p).rejects.toMatchObject({ code: "PROBE_TIMEOUT", status: 504 });
});
it("rejects additive fields and expansion of the native protocol", async () => {
  const { gateway, observe } = await fixture();
  await expect(gateway.receive({ ...inventory, token: "not-allowed" })).rejects.toThrow();
  await expect(gateway.receive({ ...inventory, kind: "shell" })).rejects.toThrow();
  expect(observe).not.toHaveBeenCalled();
});

const choice: HarnessTarget = {
  deviceId: "dev",
  agentId: "codex",
  modelId: "gpt-5.3-codex",
  reasoningEffort: "medium",
  permissionMode: "read_only",
};

function bindingApi(botId: string, real?: ReturnType<typeof createPool>) {
  const app = new Hono(),
    origin = "https://test.invalid";
  const scope = {
    orgId: "o",
    spaceId: "s",
    userId: "u",
    botId,
    channel: "local" as const,
    threadId: "runtime",
  };

  const state = {
    full: false,
    bound: true,
    engine: choice.agentId as HarnessTarget["agentId"],
    mode: null as HarnessTarget["permissionMode"] | null,
    orders: [] as { state: string; showcase_archived_at: Date | null }[],
    run: null as { state: string; lockReleased: boolean } | null,
    onTargetLock: () => {},
    writes: 0,
  };
  const fullFacts = {
    os: inventory.os,
    runtimeVersion: "3.0.4",
    isolationVerified: false,
    agents: inventory.agents.map((a) => ({
      ...a,
      supportedPermissionModes: ["full_access"],
      fullAccessAdmission: {
        rootRef: "1".repeat(64),
        binaryDigest: "2".repeat(64),
        hostDigest: "3".repeat(64),
        companionDigest: "4".repeat(64),
        jobVerified: true,
        nativeAuthVerified: true,
        capabilityVersion: 1,
        installationKind: "native",
      },
    })),
  };
  const fullAccessRef = "d".repeat(64);
  const peer = { scope, userId: "u", sessionId: "sid", connectionId, wss: true };
  const tickets = new Map<string, string>();
  const previous = {
    id: "binding",
    device_id: "old",
    proof_ref: "proof",
    binding_version: "1",
    revision: "1",
    owned: true,
  };

  const db = {
    release() {},
    async query(q: string, args: unknown[] = []) {
      const rows = (...data: object[]) => ({ rows: data, rowCount: data.length });
      if (/^(INSERT|UPDATE|DELETE)/.test(q)) {
        state.writes++;
        if (q.includes("INSERT INTO torchling_governance.bot_device_binding"))
          return rows({ id: "next" });
        if (q.includes("INSERT INTO torchling_governance.harness_requests")) {
          const confirmation = randomUUID();
          tickets.set(String(args[2]), confirmation);
          return rows({ confirmation, expires: new Date() });
        }
        return rows({});
      }
      if (q.includes("FROM torchling_governance.ai_organizations WHERE")) return rows();
      if (q.includes("FROM torchling_governance.harness_requests")) {
        const confirmation = tickets.get(String(args[2]));
        return confirmation ? rows({ confirmation, valid: true, matches: true }) : rows();
      }
      if (q.includes("FROM torchling_governance.bot_device_binding"))
        return state.bound ? rows(previous) : rows();
      if (q.includes("FROM torchling_governance.device_binding_events"))
        return state.bound
          ? rows({ version: "1", revision: "1", new_id: "binding" })
          : rows({ revision: "0" });
      if (q.includes("FROM torchling_governance.work_orders")) {
        expect(args).toEqual(["o", "s", botId]);
        expect(q).toContain("org=$1 AND space_id=$2 AND (lead_bot_id=$3 OR default_bot_id=$3)");
        expect(q).toContain("state<>'approved'");
        expect(q).toContain("showcase_archived_at IS NULL");
        return rows(
          ...state.orders.filter((o) => o.state !== "approved" && !o.showcase_archived_at),
        );
      }
      if (q.includes("FROM torchling_governance.a_local_run")) {
        expect(args).toEqual(["o", "s", "u", botId]);
        expect(q).toContain("org=$1 AND space_id=$2 AND user_id=$3 AND bot_id=$4");
        expect(q).toContain(
          "state NOT IN ('stopped','failed','completed') OR lock_released_at IS NULL",
        );
        const run = state.run;
        if (!run) return rows();
        const stopped = ["stopped", "failed", "completed"].includes(run.state);
        return stopped && run.lockReleased ? rows() : rows(run);
      }
      if (q.includes("FROM torchling_governance.a_bot_harness_profiles")) {
        if (!state.mode) return rows();
        if (q.includes("SELECT full_access_ref")) return rows({ full_access_ref: fullAccessRef });
        const target = { ...choice, deviceId: previous.device_id, permissionMode: state.mode };
        return rows({ ...target, profile_digest: profileDigest(target) });
      }
      if (q.includes("FROM public.user_devices"))
        return rows({
          sessionId: "sid",
          platform: "win32",
          name: "test",
          proof: "proof",
          proof_ref: "next",
        });
      if (q.includes("FROM torchling_governance.a_runtime_nodes")) {
        state.onTargetLock();
        if (state.full)
          return rows({
            enabled: true,
            fresh: true,
            os_platform: "win32",
            node_kind: "local",
            isolation_verified: false,
            capabilities_digest: runtimeDigest(fullFacts),
            capabilities_snapshot: fullFacts,
          });
        const { os, runtimeVersion, isolationVerified } = inventory;
        const agents = inventory.agents.map((a) => ({
          ...a,
          agentId: state.engine,
          protocolVersion:
            state.engine === "codex"
              ? "app-server/stdio"
              : state.engine === "dsh"
                ? "dsh-headless-jsonl/v1"
                : "acp-v1",
          admission: {
            rootRef: "a".repeat(64),
            binaryDigest: "b".repeat(64),
            hostDigest: "c".repeat(64),
          },
          supportedPermissionModes: ["read_only"],
        }));
        const capabilitiesDigest = runtimeDigest({ os, runtimeVersion, isolationVerified, agents });
        return rows({
          enabled: true,
          fresh: true,
          os_platform: "win32",
          isolation_verified: true,
          capabilities_digest: capabilitiesDigest,
          capabilities_snapshot: { os, runtimeVersion, isolationVerified, agents },
        });
      }
      return rows({ botId });
    },
  };

  const pool = real ?? { connect: async () => db };
  const native = {
    operations: {
      fullAccess: () =>
        state.full
          ? {
              peer,
              fullAccessRef,
              factsDigest: runtimeDigest(fullFacts),
              expiresAt: "2099-01-01T00:00:00.000Z",
              rootRef: "1".repeat(64),
            }
          : undefined,
    },
    admitted: (_device: string, agentId: HarnessTarget["agentId"]) => agentId === state.engine,
    changed() {},
    find: () => ({
      gateway: { online: () => true, readyForDispatch: () => true },
      peer,
    }),
  };
  mountRuntime(app, {
    origin,
    org: "o",
    pool,
    live: { native, nativeDb: pool },
    session: async () => ({ sessionId: "sid", actor: scope }),
  } as unknown as Mount);
  const post = (suffix: string, body: object) =>
    app.request(`${origin}/api/v1/torchling/stage-a/runtime/bindings/${suffix}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "sid=test",
        origin,
        "x-rakazo-space-id": "s",
      },
      body: JSON.stringify(body),
    });

  return { post, scope, state };
}
const openOrder = { state: "open", showcase_archived_at: null };
const archivedOrder = { state: "returned", showcase_archived_at: new Date(0) };

it("requires explicit full access consent on the preview ticket and rechecks authorization", async () => {
  const { post, state } = bindingApi("bot");
  state.bound = false;
  state.full = true;
  const input = {
    botId: "bot",
    expectedRevision: 0,
    requestId: randomUUID(),
    target: { ...choice, permissionMode: "full_access" },
  };
  const preview = await post("preview", input);
  expect(preview.status).toBe(200);
  const ticket = (await preview.json()) as { confirmationId: string };
  expect(ticket).toMatchObject({
    riskVersion: 1,
    fullAccessRef: "d".repeat(64),
    rootAlias: expect.stringMatching(/^授权目录 · /),
  });
  expect(JSON.stringify(ticket)).not.toContain("1".repeat(64));
  const commit = { ...input, confirmationId: ticket.confirmationId };
  const writes = state.writes;
  expect((await post("commit", commit)).ok).toBe(false);
  const accept = () => post("commit", { ...commit, confirmFullAccess: true });
  state.full = false;
  expect((await accept()).status).toBe(403);
  expect(state.writes).toBe(writes);
  state.full = true;
  expect((await accept()).status).toBe(200);
});
it("allows a revoked full access profile to be unbound only after release", async () => {
  const { post, state } = bindingApi("bot");
  state.mode = "full_access";
  state.orders = [openOrder];
  const input = { botId: "bot", expectedRevision: 1, requestId: randomUUID() };
  state.run = { state: "completed", lockReleased: false };
  expect((await post("preview", { ...input, target: null })).status).toBe(409);
  state.run.lockReleased = true;
  const preview = await post("preview", { ...input, target: null });
  expect(preview.status).toBe(200);
  const { confirmationId } = (await preview.json()) as { confirmationId: string };
  expect((await post("unbind", { ...input, confirmationId })).status).toBe(200);
});
it.each(["bind", "replace", "unbind"])(
  "allows read-only %s with open and archived work only when runs are terminal and released",
  async (action) => {
    const { post, state } = bindingApi("bot");
    state.bound = action !== "bind";
    if (state.bound) state.mode = "read_only";
    state.orders = [openOrder, archivedOrder, { ...openOrder, state: "returned" }];
    const input = {
      botId: "bot",
      expectedRevision: state.bound ? 1 : 0,
      requestId: randomUUID(),
      target: action === "unbind" ? null : choice,
    };
    const preview = await post("preview", input);
    expect(preview.status).toBe(200);
    const ticket = (await preview.json()) as { confirmationId: string };
    expect(ticket).toMatchObject({ action, activeWorkCount: 0, blockingRuns: [] });
    const confirm = () =>
      post(input.target ? "commit" : "unbind", {
        ...input,
        target: input.target ?? undefined,
        confirmationId: ticket.confirmationId,
      });
    const writes = state.writes;
    for (const run of [
      { state: "running", lockReleased: false },
      { state: "running", lockReleased: true },
      { state: "completed", lockReleased: false },
    ]) {
      state.run = run;
      for (const response of [
        await post("preview", { ...input, requestId: randomUUID() }),
        await confirm(),
      ]) {
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ code: "BINDING_IN_USE" });
      }
      expect(state.writes).toBe(writes);
    }
    state.run = state.bound ? { state: "completed", lockReleased: true } : null;
    expect((await post("preview", input)).status).toBe(200);
    const result = await confirm();
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({
      revision: input.expectedRevision + 1,
      result: action === "bind" ? "bound" : action === "replace" ? "replaced" : "unbound",
    });
  },
);

it("rechecks run locks after locking the target and before consuming confirmation", async () => {
  const { post, state } = bindingApi("bot");
  state.mode = "read_only";
  const input = { botId: "bot", expectedRevision: 1, requestId: randomUUID(), target: choice };
  const preview = await post("preview", input);
  expect(preview.status).toBe(200);
  const { confirmationId } = (await preview.json()) as { confirmationId: string };
  const writes = state.writes;
  state.onTargetLock = () => {
    state.run = { state: "frozen", lockReleased: false };
  };
  const response = await post("commit", { ...input, confirmationId });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "BINDING_IN_USE" });
  expect(state.writes).toBe(writes);
});

it.each([null, "workspace_write_approved"] as const)(
  "keeps the unarchived work guard for a previous %s profile",
  async (mode) => {
    const { post, state } = bindingApi("bot");
    state.mode = mode;
    state.orders = [archivedOrder, { ...openOrder, state: "approved" }];
    const input = { botId: "bot", expectedRevision: 1, requestId: randomUUID(), target: choice };
    const preview = await post("preview", input);
    expect(preview.status).toBe(200);
    const { confirmationId } = (await preview.json()) as { confirmationId: string };
    state.orders.push(openOrder);
    const writes = state.writes;
    for (const response of [
      await post("commit", { ...input, confirmationId }),
      await post("preview", { ...input, requestId: randomUUID(), target: null }),
    ]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "BINDING_IN_USE" });
    }
    expect(state.writes).toBe(writes);
  },
);

it.each(["commit", "unbind"])(
  "blocks %s after work approval and writer exit until lock release",
  async (action) => {
    const port = Number(process.env.HRA_LOCK_TEST_PORT);
    const botId = port
      ? `b${Number(process.env.HRA_LOCK_TEST_OFFSET) + (action === "commit" ? 1 : 2)}`
      : "bot";
    if (port) expect(port >= 48100 && port <= 48999).toBe(true);
    const real = port
      ? createPool(`postgresql://tl_runtime_binding@127.0.0.1:${port}/postgres`, {
          poolMax: 2,
          applicationName: "lock-regression",
        })
      : undefined;
    const { post, scope, state } = bindingApi(botId, real);
    const input = {
      botId,
      expectedRevision: 1,
      requestId: randomUUID(),
      target: action === "commit" ? choice : null,
    };
    const run = randomUUID();
    const snapshot = async () =>
      real
        ? transact(
            real,
            scope,
            async (c) =>
              (
                await c.query(
                  `SELECT
 (SELECT jsonb_agg(t) FROM torchling_governance.harness_requests t WHERE bot=$1) tickets,
 (SELECT jsonb_agg(t) FROM torchling_governance.bot_device_binding t WHERE bot_id=$1) bindings,
 (SELECT jsonb_agg(t) FROM torchling_governance.device_binding_events t WHERE bot_id=$1) events,
 (SELECT jsonb_agg(t) FROM torchling_governance.a_bot_harness_profiles t WHERE bot_id=$1) profiles`,
                  [botId],
                )
              ).rows,
          )
        : state.writes;
    try {
      if (real)
        expect(
          (await real.query("SELECT current_setting('hra.fixture',true) fixture")).rows[0].fixture,
        ).toBe("hr-a-rev2");
      const pre = await post("preview", input);
      expect(pre.status).toBe(200);
      state.run = { state: "stopped", lockReleased: false };
      const ticket = (await pre.json()) as { confirmationId: string };
      if (real)
        await transact(real, scope, async (c) => {
          const result = await c.query(
            `INSERT INTO torchling_governance.a_local_run(run_id,org,space_id,user_id,bot_id,work_id,dispatch_id,command_id,binding_id,binding_revision,installation_id,account_ref,engine_ref,workspace_ref,base_sha,state)
 SELECT $1,b.org,b.space_id,b.user_id,b.bot_id,w.id,$1,$1,b.id,b.binding_version,b.device_id,'u','codex','workspace',repeat('a',40),'stopped'
 FROM torchling_governance.bot_device_binding b JOIN torchling_governance.work_orders w ON w.lead_bot_id=b.bot_id
 WHERE b.bot_id=$2 AND w.state='approved' AND b.ends_at IS NULL`,
            [run, botId],
          );
          expect(result.rowCount).toBe(1);
        });
      const body = {
        ...input,
        target: input.target ?? undefined,
        confirmationId: ticket.confirmationId,
      };
      const before = await snapshot();
      for (const response of [
        await post(action, body),
        await post("preview", { ...input, requestId: randomUUID() }),
      ]) {
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ code: "BINDING_IN_USE" });
      }
      expect(await snapshot()).toEqual(before);
      if (real)
        await transact(real, scope, async (c) => {
          expect(
            (
              await c.query(
                "UPDATE torchling_governance.a_local_run SET lock_released_at=clock_timestamp() WHERE run_id=$1 AND state='stopped' AND installation_id='old'",
                [run],
              )
            ).rowCount,
          ).toBe(1);
        });
      state.run.lockReleased = true;
      const retry = await post(action, body);
      expect(retry.status).toBe(200);
      expect(await retry.json()).toMatchObject({
        revision: 2,
        result: action === "commit" ? "replaced" : "unbound",
      });
      expect(await snapshot()).not.toEqual(before);
    } finally {
      await real?.end();
    }
  },
);

it.each(["xiaomi", "dsh", "cursor"] as const)(
  "previews and binds an individually admitted %s",
  async (agentId) => {
    const { post, state } = bindingApi("bot");
    state.bound = false;
    state.engine = agentId;
    const input = {
      botId: "bot",
      expectedRevision: 0,
      requestId: randomUUID(),
      target: { ...choice, agentId },
    };
    const preview = await post("preview", input);
    expect(preview.status).toBe(200);
    const { confirmationId } = (await preview.json()) as { confirmationId: string };
    state.engine = "codex";
    expect((await post("commit", { ...input, confirmationId })).ok).toBe(false);
    state.engine = agentId;
    expect((await post("commit", { ...input, confirmationId })).status).toBe(200);
  },
);
