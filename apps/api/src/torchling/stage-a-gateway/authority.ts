import type {
  Lease,
  LocalRuntimeProtocol,
  Scope,
  StageAPorts,
  StageATx,
} from "@rakazo/contracts/stage-a";
import {
  createFailClosedStageAPorts,
  currentLeaseFor,
  DeviceFrameSchema,
  isWriteMode,
} from "@rakazo/contracts/stage-a";
import type { BootSnapshot } from "@rakazo/core/node/stage-a-boot";
import { assertCleanBoot, assertCleanBootSources } from "@rakazo/core/node/stage-a-preflight";
import type { Pool, PoolClient } from "@rakazo/db";
import {
  advanceOperation,
  liveSession,
  lockRuntimeTarget,
  persistEvent,
  profileDigest,
  RuntimeFailure,
  readProfile,
  readReceiptCursor,
  recordObservation,
  requireBindingRole,
  requireHome,
  runtimeDigest,
  runtimeScope,
  tenantKeys,
  transitionApproval,
} from "@rakazo/db/stage-a/runtime";
import { transact } from "../stage-a-composition/status.js";
import { ownedBots, ownedSpaces } from "./catalog.js";
import type { Authority, Gateway } from "./gateway.js";

export type Peer = Parameters<Authority["authenticate"]>[0] & {
  scope: Scope;
  sessionId: string;
  name: string;
  wss?: boolean;
};
export type RunFrame = Extract<LocalRuntimeProtocol, { runId: string }>;
export type Registered = {
  commandId: string;
  operationId: string;
  lease: Lease;
  profileDigest?: string;
  fullAccessRef?: string;
  factsDigest?: string;
  directory?: {
    workId: string;
    workspaceRef: string;
    scopeDigest: string;
    fence: string;
    expiresAt: string;
    writable: boolean;
    revoked: boolean;
    canonical: boolean;
  };
  lateReceipt?: boolean;
};
// Only a trusted execution service can register operations. A connection by itself
// conveys no authority to run a command, to approve it or to extend a lease.
export interface Operations {
  update?: Authority["update"];
  owner(tx: StageATx): PoolClient;
  released(peer: Peer, frame: { runId: string }, cursor: string): Promise<void>;
  install(ports: StageAPorts, signal: AbortSignal): void;
  verify(db: PoolClient, peer: Peer, frame: RunFrame): Promise<Registered>;
  receipt: Authority["receipt"];
  reserve(
    ...args: [...Parameters<Authority["reserve"]>, db?: PoolClient]
  ): ReturnType<Authority["reserve"]>;
  actor(tx: StageATx, scope: Scope, lease: Lease, signal: AbortSignal): Promise<Lease>;
  receive: StageAPorts["receiveFrame"];
  allowed(tx: StageATx, peer: Peer, frame: RunFrame, signal: AbortSignal): Promise<boolean>;
}

export async function deviceState(db: PoolClient, peer: Peer) {
  const { scope, deviceId, userId, sessionId } = peer;
  await requireHome(db, scope);
  const {
    rows: [d],
  } = await db.query(
    `SELECT d."sessionId",d."revokedAt" IS NULL alive
 FROM public.user_devices d WHERE id=$1 AND "userId"=$2 AND kind='computer' AND platform IN ('win32','darwin','linux')`,
    [deviceId, userId],
  );
  if (d?.alive && d.sessionId !== sessionId) return "replaced";
  return d?.alive && (await liveSession(db, userId, sessionId)) ? "active" : "expired";
}
export function authority(
  pool: Pool,
  peer: Peer,
  ops?: Operations,
  nativeDb?: Pool,
  current: () => boolean = () => false,
  publish: () => void = () => {},
  connected: () => boolean = () => true,
): Authority {
  const { scope, deviceId, installationId } = peer;
  const app = <T>(fn: (db: PoolClient) => Promise<T>) => transact(pool, scope, fn);
  const restricted = <T>(fn: (db: PoolClient) => Promise<T>) => {
    if (!nativeDb) throw new RuntimeFailure("RUNTIME_UNAVAILABLE");
    return transact(nativeDb, scope, async (db) => {
      await requireBindingRole(db);
      return fn(db);
    });
  };
  // Tenant keys are obtained from server-owned workspace membership, never a device-supplied run space.
  async function lockedRun(db: PoolClient, runId: string, restrictedRole = false) {
    const spaces = restrictedRole
      ? await app((directory) => ownedSpaces(directory, scope))
      : await ownedSpaces(db, scope);
    for (const space of spaces) {
      const s = { ...scope, spaceId: space.id };
      await runtimeScope(db, s);
      const {
        rows: [row],
      } = await db.query<{
        command_id: string;
        bot_id: string;
        binding_id: string;
        binding_revision: string;
        account_ref: string;
        work_id: string;
        workspace_ref: string;
        engine_ref: string;
        dispatch_id: string;
        state: string;
        release_pending: boolean;
        native_grant: boolean;
      }>(
        `SELECT command_id,bot_id,binding_id,binding_revision,account_ref,work_id,workspace_ref,engine_ref,dispatch_id,state,checkpoint_ref::jsonb->'grant'->>'mode'<>'read_only' AS native_grant,(lock_released_at IS NULL AND turn_ref IN ('accepted','sent','cancelled')) release_pending
 FROM torchling_governance.a_local_run WHERE org=$1 AND space_id=$2 AND user_id=$3 AND installation_id=$4 AND run_id=$5 AND state<>'frozen' FOR UPDATE`,
        [...tenantKeys(s), installationId, runId],
      );
      if (!row) continue;
      if (row.account_ref !== peer.userId) throw Error("account mismatch");
      return {
        row,
        s: { ...s, botId: row.bot_id },
        org: s.orgId,
        spaceId: s.spaceId,
        userId: s.userId,
        commandId: row.command_id,
        installationId,
        bindingId: row.binding_id,
        revision: row.binding_revision,
      };
    }
    throw Error("run not authorized");
  }
  async function verify(db: PoolClient, frame: RunFrame, restrictedRole = true) {
    if (
      !ops ||
      !connected() ||
      frame.connectionId !== peer.connectionId ||
      frame.deviceId !== deviceId
    )
      throw Error("no operation authority");
    const run = await lockedRun(db, frame.runId, restrictedRole);
    const { row, s } = run;
    const start =
      frame.kind === "dispatch" ||
      frame.kind === "renew" ||
      (frame.kind === "accepted" && row.native_grant) ||
      frame.kind === "cancel_subagent" ||
      frame.kind === "approval";
    let digest: string | undefined,
      write = false,
      proof: string | undefined;
    let target: NonNullable<Awaited<ReturnType<typeof readProfile>>>["target"] | undefined;
    let fullAccessRef: string | undefined;
    if (start) {
      if (!current() || !["queued", "running"].includes(row.state)) throw Error("not dispatchable");
      const {
        rows: [binding],
      } = await db.query(
        `SELECT id,binding_version,bot_id,device_id,proof_ref FROM torchling_governance.bot_device_binding
 WHERE org=$1 AND space_id=$2 AND user_id=$3 AND id=$4 AND binding_version=$5 AND bot_id=$6 AND device_id=$7
 AND starts_at<=clock_timestamp() AND ends_at IS NULL AND harness_host_id IS NULL AND harness_bot_id IS NULL
 AND instance_key IS NULL AND orca_bot_key IS NULL FOR SHARE`,
        [...tenantKeys(s), run.bindingId, run.revision, s.botId, deviceId],
      );
      if (
        !binding ||
        (await transact(pool, s, (directory) => ownedBots(directory, s, s.botId))).length !== 1
      )
        throw new RuntimeFailure("FORBIDDEN");
      const stored = await readProfile(db, s, s.botId, run.bindingId, run.revision, deviceId);
      target = stored?.target;
      fullAccessRef = stored?.fullAccessRef;
      if (!target || target.agentId !== row.engine_ref)
        throw new RuntimeFailure("AGENT_NOT_DISPATCHABLE");
      digest = profileDigest(target);
      if (
        frame.kind === "dispatch" &&
        (!frame.profile ||
          profileDigest(frame.profile) !== digest ||
          frame.dispatchId !== row.dispatch_id ||
          frame.workId !== row.work_id)
      )
        throw Error("dispatch mismatch");
      write = isWriteMode(target.permissionMode) || target.permissionMode === "full_access";
      proof = binding.proof_ref;
      if (
        !(
          await db.query(
            `SELECT 1 FROM torchling_governance.work_orders WHERE org=$1 AND space_id=$2 AND id=$3 AND lead_bot_id=$4 AND state IN ('open','returned') AND showcase_archived_at IS NULL`,
            [s.orgId, s.spaceId, row.work_id, s.botId],
          )
        ).rowCount
      )
        throw Error("no active work");
    }
    // verify reads the trusted operation and per-work authorization on this connection.
    const registered = await ops.verify(db, { ...peer, scope: s }, frame);
    const { commandId, operationId, lease, directory } = registered;
    if (
      !operationId ||
      commandId !== run.commandId ||
      ("commandId" in frame && frame.commandId !== commandId) ||
      lease.bindingId !== run.bindingId ||
      lease.bindingRevision !== run.revision ||
      lease.deviceId !== deviceId ||
      lease.installationId !== installationId ||
      lease.accountRef !== peer.userId ||
      ("fence" in frame && frame.fence !== lease.fence) ||
      (frame.kind === "dispatch" && frame.operationId !== operationId)
    )
      throw Error("operation mismatch");
    if (
      !(
        frame.kind === "cancel" ||
        frame.kind === "gap" ||
        (frame.kind === "event" && registered.lateReceipt === true)
      )
    )
      currentLeaseFor(lease, new Date().toISOString()).parse(
        "lease" in frame ? frame.lease : lease,
      );
    if (start) {
      if (digest !== registered.profileDigest || !proof) throw Error("profile mismatch");
      if (
        !directory ||
        directory.workId !== row.work_id ||
        directory.workspaceRef !== row.workspace_ref ||
        directory.scopeDigest !== lease.scopeDigest ||
        directory.fence !== lease.fence ||
        directory.revoked !== false ||
        directory.canonical !== true ||
        !(Date.parse(directory.expiresAt) > Date.now()) ||
        (write && !directory.writable)
      )
        throw new RuntimeFailure("DIRECTORY_FORBIDDEN");
      if (!target || profileDigest(target) !== digest) throw Error("invalid profile");
      const locked = await lockRuntimeTarget(db, scope, target, peer, proof);
      if (
        target.permissionMode === "full_access" &&
        (!peer.wss ||
          !fullAccessRef ||
          fullAccessRef !== registered.fullAccessRef ||
          runtimeDigest(locked.facts) !== registered.factsDigest)
      )
        throw new RuntimeFailure("DIRECTORY_FORBIDDEN");
      if (
        isWriteMode(target.permissionMode) &&
        (!peer.wss || !directory.writable || runtimeDigest(locked.facts) !== registered.factsDigest)
      )
        throw new RuntimeFailure("DIRECTORY_FORBIDDEN");
      await runtimeScope(db, s);
      currentLeaseFor(lease, new Date().toISOString()).parse(lease);
      if (!current()) throw Error("stale connection");
    }
    return { ...run, operationId, lease };
  }
  return {
    update: ops?.update,
    authenticate: () => app(async (db) => (await deviceState(db, peer)) === "active"),
    observe: async (frame) => {
      const saved = await app(async (db) => {
        if ((await deviceState(db, peer)) !== "active") return false;
        if (!connected()) return false;
        const valid = await recordObservation(db, scope, frame);
        if (!connected()) throw Error("stale observation");
        return valid;
      });
      if (saved && frame.kind !== "heartbeat") publish();
      return saved;
    },
    async reconcile(_, cursors) {
      const pending: { scope: Scope; runId: string }[] = [];
      const settled = await app(async (db) => {
        const answer = [];
        for (const { runId } of cursors) {
          const run = await lockedRun(db, runId);
          const cursor = await readReceiptCursor(db, runId, run);
          if (run.row.release_pending && cursor.ack === "2") pending.push({ scope: run.s, runId });
          answer.push(cursor);
        }
        return answer;
      });
      // Complete an interrupted role handoff before acknowledging the terminal receipt.
      for (const item of pending) await ops?.released({ ...peer, scope: item.scope }, item, "2");
      return settled;
    },
    current: (_, frame) =>
      restricted(async (db) => {
        if (!("runId" in frame)) throw Error("missing run");
        return (await verify(db, frame)).lease;
      }),
    async transmit(frame, send) {
      await restricted(async (db) => {
        const run = await verify(db, frame);
        if (frame.kind === "approval") await transitionApproval(db, run.s, frame, true);
        if (frame.kind === "dispatch")
          await advanceOperation(db, frame.runId, "reserved", "sent", "running");
        if (!current() || !connected() || Date.parse(frame.lease.expiresAt) <= Date.now())
          throw Error("expired dispatch");
        if (
          frame.kind === "renew" &&
          (!frame.permitUntil || Date.parse(frame.permitUntil) <= Date.now())
        )
          throw Error("expired renewal");
        if (frame.kind !== "approval") send();
      });
      if (frame.kind === "approval") {
        if (!connected() || !current()) throw Error("stale connection");
        send();
      }
    },
    async commit(_, frame) {
      let authorized = peer;
      const result = await persistEvent(
        app,
        async (db, f) => {
          const run = await verify(db, f, false);
          authorized = { ...peer, scope: run.s };
          return run;
        },
        frame,
      );
      if (!result.conflict && !result.gap && ops)
        await ops.released(authorized, frame, result.throughSeq);
      return result;
    },
    async receipt(_, frame) {
      if (!ops) throw Error("receipt unavailable");
      const run = await restricted((db) => verify(db, frame));
      await ops.receipt({ ...peer, scope: run.s } as Peer, frame);
    },
    async reserve(tx, frame, signal) {
      signal.throwIfAborted();
      if (!ops || !(await ops.allowed(tx, peer, frame, signal)))
        throw Error("operation unavailable");
      // Only the owner of this opaque transaction may reserve. A second
      // connection cannot see its writes or participate in its rollback.
      const db = ops.owner(tx);
      await requireBindingRole(db);
      await runtimeScope(db, scope);
      await verify(db, frame);
      signal.throwIfAborted();
      const ref = await ops.reserve(tx, frame, signal, db);
      if (!current()) throw Error("stale connection");
      signal.throwIfAborted();
      return ref;
    },
  };
}
export function runtimePorts(
  find: (id: string) => { peer: Peer; gateway: Gateway } | undefined,
  boot: BootSnapshot,
  ops?: Operations,
) {
  const closed = createFailClosedStageAPorts();
  function route(f: LocalRuntimeProtocol) {
    const live = find(f.deviceId);
    return live?.gateway.online() && live.peer.connectionId === f.connectionId ? live : undefined;
  }
  const ports: StageAPorts = {
    ...closed,
    async assertCleanBoot(profile, resolved, sources, signal) {
      try {
        signal.throwIfAborted();
        const { provenance, resolved: input } = boot;
        assertCleanBootSources(profile, provenance);
        const matches = (s: typeof sources) =>
          s.database === input.dataSource &&
          s.storage === input.storage &&
          s.queue === input.queue &&
          s.model === input.modelConnector &&
          s.keyDomain === input.keyTrustDomain;
        if (profile !== boot.profile || !matches(resolved) || !matches(sources))
          throw Error("unverified source");
        assertCleanBoot(profile, input, provenance);
        return true as const;
      } catch {
        return closed.assertCleanBoot(profile, resolved, sources, signal);
      }
    },
    async checkLease(scope, lease, tx, signal) {
      try {
        signal.throwIfAborted();
        if (ops) {
          currentLeaseFor(
            await ops.actor(tx, scope, lease, signal),
            new Date().toISOString(),
          ).parse(lease);
          return true as const;
        }
      } catch {
        return closed.checkLease(scope, lease, tx, signal);
      }
      return closed.checkLease(scope, lease, tx, signal);
    },
    async receiveFrame(f, tx, signal) {
      const live = route(f);
      if (
        ops &&
        live &&
        !signal.aborted &&
        "runId" in f &&
        DeviceFrameSchema.safeParse(f).success &&
        (await ops.allowed(tx, live.peer, f, signal))
      )
        return ops.receive(f, tx, signal);
      return closed.receiveFrame(f, tx, signal);
    },
    dispatch: (f, tx, signal) => (route(f)?.gateway.ports() ?? closed).dispatch(f, tx, signal),
    cancel: (f, tx, signal) => (route(f)?.gateway.ports() ?? closed).cancel(f, tx, signal),
  };
  return Object.freeze(ports);
}
