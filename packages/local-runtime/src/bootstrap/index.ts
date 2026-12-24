import type { Lease, LocalRuntimeProtocol, RuntimeDiscovery } from "@rakazo/contracts/stage-a";
import { acquire } from "../cli/lock.js";
import { Queue } from "../queue/store.js";
import type { Dispatch, Frame, Identity, Proof } from "../transport/protocol.js";
import { digest } from "../transport/protocol.js";
import type { Disconnect } from "../transport/reconnect.js";
import { reconnect } from "../transport/reconnect.js";
import { connect } from "../transport/socket.js";

export type LiveUpdate = Frame<
  "reply_delta" | "subagent_spawn" | "subagent_step" | "subagent_state"
>;
type Run = { live: Lease; identity: Identity; authorized: boolean };
export interface RuntimePorts {
  prepare?(frame: Dispatch): void;
  permit?(frame: Frame<"renew">): void;
  discover?(signal: AbortSignal): Promise<RuntimeDiscovery>;
  preflight(): void;
  resolve(run: string): Promise<Run>;
  proof(run: string): Promise<Proof>;
  authorizeLateReceipt?(run: string, lease: Lease): Promise<boolean>;
  // Hold the workspace lock until both tree and port release have been proved.
  start(
    frame: Dispatch,
    guard: () => void,
    checkpoint: (proof: Proof) => void,
    event: (e: Frame<"event">) => void,
    approval: (e: Frame<"approval">) => void,
    update: (frame: LiveUpdate) => void,
  ): Promise<boolean>;
  cancelSubagent?(frame: Frame<"cancel_subagent">): Promise<void>;
  interrupt(run: string): Promise<boolean>;
  decide(frame: Frame<"approval">): Promise<void>;
}
export function boot(
  path: string,
  origin: string,
  peer: { connectionId: string; deviceId: string; installationId: string },
  ports: RuntimePorts,
  dial: (url: string, connectionId: string, previous?: string) => WebSocket,
  state?: (state: "online" | "retrying" | "stopped", failure?: Disconnect, delay?: number) => void,
) {
  ports.preflight();
  const release = path === ":memory:" ? () => {} : acquire(`${path}.lock`);
  let queue: Queue;
  try {
    queue = new Queue(path);
  } catch (error) {
    release();
    throw error;
  }
  let currentId = peer.connectionId;
  let ended = false;
  const ensureCurrent = (id: string) => {
    if (id !== currentId || ended) throw Error("stale connection");
  };
  const link = {
    send(f: LocalRuntimeProtocol) {
      const live = controller.current;
      if (!live) throw Error("offline");
      live.send(f);
    },
    online() {
      return controller.current?.online() === true;
    },
  };
  const timers = new Map<string, NodeJS.Timeout>();
  const ready = new Set<string>();
  const verifiedReceipts = new Set<string>();
  const leases = new Map<string, Lease>();
  async function stop(run: string) {
    queue.stop(run);
    verifiedReceipts.delete(run);
    ready.delete(run);
    clearTimeout(timers.get(run));
    if (["cancelled", "finished"].includes(queue.status(run))) return;
    try {
      queue.finish(run, await ports.interrupt(run));
    } catch {
      queue.finish(run, false);
    }
  }
  function watch(run: string, lease: Lease) {
    leases.set(run, lease);
    clearTimeout(timers.get(run));
    const remaining = Date.parse(lease.expiresAt) - Date.now();
    timers.set(
      run,
      setTimeout(
        () => {
          if (remaining > 2147483647) watch(run, lease);
          else void stop(run);
        },
        Math.max(0, Math.min(remaining, 2147483647)),
      ),
    );
  }
  function event(frame: Frame<"event">) {
    const durable = queue.append(frame);
    try {
      link.send(durable);
    } catch {
      ready.delete(frame.runId);
    }
  }
  async function receive(frame: LocalRuntimeProtocol) {
    if (!("runId" in frame)) throw Error("unexpected direction");
    const run = frame.runId;
    const check = () => ensureCurrent(frame.connectionId);
    check();
    if (frame.kind === "gap" && !queue.hasTail(run, frame.fromSeq)) return;
    if (
      frame.kind === "dispatch" &&
      frame.profile?.permissionMode === "full_access" &&
      (!ports.permit || !ports.prepare)
    )
      throw Error("native control unavailable");
    if (ports.permit) {
      if (frame.kind === "revoked") {
        if (queue.savedLease(run).fence !== frame.fence) throw Error("wrong revocation");
        void stop(run);
        return;
      }
      if (frame.kind === "renew") {
        if (ready.has(run) && queue.status(run) === "running") ports.permit(frame);
        return;
      }
      // A finished outbox can replay only immutable, already recorded receipts.
      // Reopening it after a crash never gives the new process an execution lease.
      if ((frame.kind === "gap" || frame.kind === "ack") && queue.status(run) === "finished") {
        for (const e of queue.replay(frame)) link.send(e);
        return;
      }
      if (frame.kind === "dispatch") ports.prepare?.(frame);
    }
    if (frame.kind === "cancel_subagent") {
      // Stale or repeated child controls never tear down the parent transport.
      try {
        if (!ready.has(run) || queue.status(run) !== "running" || !ports.cancelSubagent) return;
        const state = await ports.resolve(run);
        check();
        if (
          !state.authorized ||
          state.live.deviceId !== peer.deviceId ||
          state.live.installationId !== peer.installationId
        )
          return;
        queue.control(frame, state.live, state.identity);
        await ports.cancelSubagent(frame);
      } catch {
        return;
      }
      return;
    }
    const { live, identity, authorized } = await ports.resolve(run);
    check();
    if (
      !authorized ||
      live.installationId !== peer.installationId ||
      live.deviceId !== peer.deviceId
    ) {
      if (queue.active().includes(run)) await stop(run);
      throw Error("authorization revoked");
    }
    if (frame.kind === "dispatch") {
      if (ports.discover && !frame.profile) throw Error("profile missing");
      const answer = queue.accept(frame, live, identity);
      link.send(answer.accepted);
      if (answer.replay && queue.status(run) !== "queued") return;
      ready.add(run);
      watch(run, live);
      if (!queue.claim(run)) return;
      const guard = () => {
        const current = leases.get(run);
        if (
          frame.connectionId !== currentId ||
          !link.online() ||
          !current ||
          Date.parse(current.expiresAt) <= Date.now() ||
          !ready.has(run) ||
          queue.status(run) !== "running"
        )
          throw Error("writes disabled");
      };
      guard();
      void ports
        .start(
          frame,
          guard,
          (p) => {
            guard();
            queue.checkpoint(run, p);
          },
          event,
          (request) => {
            guard();
            if (
              request.kind !== "approval" ||
              request.decision !== "pending" ||
              request.runId !== run ||
              request.commandId !== frame.commandId
            )
              throw Error("wrong request");
            const lease = leases.get(run);
            if (!lease) throw Error("no lease");
            queue.expectApproval({ ...request, lease });
            link.send({ ...request, lease });
          },
          (update) => {
            guard();
            if (
              update.runId !== run ||
              update.commandId !== frame.commandId ||
              update.fence !== frame.lease.fence
            )
              throw Error("wrong stream");
            link.send(update);
          },
        )
        .then(
          (exited) => {
            if (ended) return;
            queue.finish(run, exited);
            if (exited) clearTimeout(timers.get(run));
          },
          () => (ended ? undefined : stop(run)),
        );
      return;
    }
    if (frame.kind === "cancel") {
      queue.control(frame, live, identity);
      await stop(run);
      return;
    }
    if (frame.kind === "gap" || frame.kind === "ack") {
      // Receipt recovery never restores the ability to write or extends a lease.
      if (digest(queue.savedLease(run)) !== digest(live) || live.scopeDigest !== digest(identity))
        throw Error("stale receipt");
      const late = Date.parse(live.expiresAt) <= Date.now();
      if (
        late &&
        (queue.status(run) !== "finished" || !(await ports.authorizeLateReceipt?.(run, live)))
      )
        throw Error("late evidence not authorized");
      check();
      if (!ready.has(run) && !verifiedReceipts.has(run)) {
        const proof = await ports.proof(run);
        check();
        if (!queue.reconcile(run, proof, live, Date.now(), late))
          throw Error("hold for reconciliation");
        verifiedReceipts.add(run);
      }
      for (const e of queue.replay(frame)) link.send(e);
      return;
    }
    if (!ready.has(run)) {
      const proof = await ports.proof(run);
      check();
      if (!queue.reconcile(run, proof, live)) throw Error("hold for reconciliation");
      ready.add(run);
      if (queue.status(run) === "running") watch(run, live);
    }
    const control = queue.control(frame, live, identity);
    if (control.kind === "renew") watch(run, live);
    else if (control.kind === "approval") await ports.decide(control);
  }
  let draining: Promise<void> | undefined;
  function shutdown(hardStop: boolean) {
    ended = true;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    leases.clear();
    const finish = () => {
      try {
        if (hardStop || state) queue.close();
      } finally {
        release();
      }
    };
    const jobs = queue.active().map(stop);
    if (jobs.length) draining = Promise.allSettled(jobs).then(finish);
    else finish();
  }
  for (const run of queue.active()) {
    // A restart cannot rely on the previous process's timer or assume that it exited.
    if (ports.permit) {
      queue.stop(run);
      queue.finish(run, false);
    } else watch(run, queue.savedLease(run));
  }
  let scans = Promise.resolve();
  const discover = ports.discover?.bind(ports);
  function serializedScan(signal: AbortSignal) {
    const task = scans.then(() => {
      signal.throwIfAborted();
      if (!discover) throw Error("no discovery port");
      return discover(signal);
    });
    // The caller handles errors. Reconnects wait for cancellation and cleanup,
    // never for a cached inventory from an earlier connection.
    scans = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  const controller = reconnect(
    peer.connectionId,
    (connectionId, previous, lost, online) => {
      currentId = connectionId;
      return connect(
        origin,
        { ...peer, connectionId },
        queue,
        receive,
        (url) => dial(url, connectionId, previous),
        discover ? serializedScan : undefined,
        lost,
        online,
      );
    },
    (phase, failure, delay) => {
      if (phase !== "online") {
        currentId = "";
        if (ports.permit && phase === "retrying") for (const run of ready) void stop(run);
        ready.clear();
        verifiedReceipts.clear();
      }
      // Publish the final status before releasing the device lock. Logout waits
      // for this lock before removing the last status file.
      try {
        state?.(phase, failure, delay);
      } finally {
        if (phase === "stopped") shutdown(failure?.reason !== "stopped");
      }
    },
  );
  return {
    queue,
    disconnect: () => {
      controller.close();
      return draining;
    },
    stop,
    online: link.online,
  };
}
export type { ProbeOptions } from "../discovery/probe-agents.js";
export { probeLocalAgents } from "../discovery/probe-agents.js";
export { collect, snapshot, stillValid } from "../evidence/collect.js";
export { Sessions } from "../harness/session.js";
export { Turn } from "../harness/turn.js";
export { launchJob } from "../platform/win32/job.js";
export { digest, dispatchDigest } from "../transport/protocol.js";
export { createAttempt } from "../workspace/attempt.js";
export { connect, Queue };
