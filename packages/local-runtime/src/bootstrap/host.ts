import { randomUUID } from "node:crypto";
import { FullAccessGrantSchema } from "@rakazo/contracts/stage-a";
import type { scanLocal } from "../discovery/probe-agents.js";
import { readonlyDiscovery, runtimeVersion } from "../discovery/probe-agents.js";
import { jobReference } from "../evidence/collect.js";
import { EnvelopeWindow, verifyEnvelope } from "../harness/envelope.js";
import { OutputStream, publicProgress } from "../harness/stream-dlp.js";
import { Turn } from "../harness/turn.js";
import type { NativeEngine, NativeScan } from "../platform/win32/full-access.js";
import type { verifyIsolation } from "../platform/win32/isolation.js";
import type { Dispatch, Frame, Identity, Proof } from "../transport/protocol.js";
import { digest, dispatchIdentity, verify } from "../transport/protocol.js";
import { checkRoot } from "../workspace/readonly.js";
import { preflightRepository } from "../workspace/repository-policy.js";
import type { RuntimePorts } from "./index.js";

// Keep the raw directory confined to the turn context. The durable identity
// receives only the opaque reference.
function withWorkspace<T extends object>(fields: T, value: string) {
  const result = fields as T & { workspace: string };
  result.workspace = value;
  return result;
}
type Verified = NonNullable<Awaited<ReturnType<typeof verifyIsolation>>>;
type Engine = Verified | NativeEngine;
type Launch = Awaited<ReturnType<Engine["launch"]>>;
function permitLatch() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
type Scan = Awaited<ReturnType<typeof scanLocal>> | NativeScan;
type Attempt = {
  sandbox: Engine;
  frame: Dispatch;
  identity: Identity;
  until: number;
  frozen: boolean;
  permit: ReturnType<typeof permitLatch>;
  timer?: NodeJS.Timeout;
  process?: Launch;
  done?: Promise<boolean>;
  proof?: Proof;
  turn?: Turn;
};
type Observe = (
  run: string,
  code: "permit" | "frozen" | "started" | "denied" | "exit" | "released",
  value: number,
) => void;

type Paired = { deviceId: string; userId: string; spaceId: string };
export function fullAccessHost(
  initial: NativeScan | undefined,
  refresh: (signal: AbortSignal) => Promise<NativeScan>,
  paired: Paired,
  observe?: Observe,
) {
  return readonlyHost({ initial, refresh, paired }, observe);
}
export function readonlyHost(
  source:
    | Verified
    | { initial: Scan | undefined; refresh(signal: AbortSignal): Promise<Scan>; paired?: Paired },
  observe?: Observe,
  treeFixture = false,
): RuntimePorts {
  const attempts = new Map<string, Attempt>();
  const envelopes = new EnvelopeWindow();
  const multi = "initial" in source ? source : undefined;
  let current = multi?.initial;
  let running: Promise<Scan> | undefined;
  const single = "agent" in source ? source : undefined;
  function get(run: string) {
    const a = attempts.get(run);
    if (!a) throw Error("missing authority");
    return a;
  }
  function freeze(a: Attempt) {
    if (a.frozen) return;
    a.frozen = true;
    clearTimeout(a.timer);
    observe?.(a.frame.runId, "frozen", 0);
    a.permit.resolve();
    const job = a.process?.task;
    if (job)
      void job.stop(
        job.processRef,
        async () => {
          await a.turn?.interrupt();
        },
        a.turn && !("native" in a.sandbox) ? 300 : 0,
      );
  }
  function watch(a: Attempt, until: number) {
    clearTimeout(a.timer);
    a.timer = setTimeout(() => freeze(a), Math.max(0, until - Date.now()));
  }
  return {
    preflight() {
      single?.check();
    },
    async discover(signal) {
      signal.throwIfAborted();
      if (single) {
        checkRoot(single.root);
        return readonlyDiscovery(single.agent);
      }
      if (!multi || running) throw Error("missing scan");
      running = multi.refresh(signal).finally(() => {
        running = undefined;
      });
      const fresh = await running;
      signal.throwIfAborted();
      current = fresh;
      for (const attempt of attempts.values()) {
        const agent = ("engines" in current ? current.engines : current.sandboxes).get(
          attempt.sandbox.agent.agentId,
        )?.agent;
        if (!agent || digest(agent) !== digest(attempt.sandbox.agent)) freeze(attempt);
      }
      return current.discovery;
    },
    prepare(f) {
      const q = f.grant,
        p = f.profile;
      const sandbox =
        single ??
        (p &&
          current &&
          ("engines" in current ? current.engines : current.sandboxes).get(p.agentId));
      if (!sandbox || running) throw Error("unverified engine");
      const native = "native" in sandbox;
      const root = sandbox.root;
      const { accountRef, deviceId, installationId } = f.lease;
      if (
        !q ||
        !p ||
        p.agentId !== sandbox.agent.agentId ||
        !sandbox.agent.supportedPermissionModes.includes(p.permissionMode) ||
        p.permissionMode !== (native ? "full_access" : "read_only") ||
        q.mode !== p.permissionMode ||
        p.deviceId !== deviceId ||
        q.userId !== accountRef ||
        q.rootRef !== root.ref ||
        q.runtimeVersion !== runtimeVersion ||
        Date.parse(q.expiresAt) < Date.parse(f.lease.expiresAt) ||
        !sandbox.agent.models.some(
          (m) => m.modelId === p.modelId && m.supportedReasoningEfforts.includes(p.reasoningEffort),
        )
      )
        throw Error("matching local grant required");
      checkRoot(root);
      if (native) {
        const proof = sandbox.agent.fullAccessAdmission,
          paired = multi?.paired;
        const grant = FullAccessGrantSchema.parse(q);
        if (
          !proof ||
          !paired?.spaceId ||
          paired.userId !== accountRef ||
          paired.deviceId !== deviceId ||
          installationId !== deviceId ||
          grant.workId !== f.workId ||
          grant.admissionDigest !== digest(proof) ||
          Date.parse(grant.expiresAt) > Date.now() + 120000 ||
          digest(dispatchIdentity(f)) !== f.lease.scopeDigest
        )
          throw Error("native grant rejected");
      }
      const identity = dispatchIdentity(f);
      verify(f, f.lease, identity, Date.now());
      const signed = verifyEnvelope(f, sandbox.agent, runtimeVersion);
      const prior = attempts.get(f.runId);
      if (prior) {
        if (prior.frame.digest !== f.digest || prior.frozen) {
          freeze(prior);
          throw Error("harness_replay");
        }
        return;
      }
      if (!envelopes.accept(signed, f)) throw Error("harness_replay");
      preflightRepository(root);
      const a = { sandbox, frame: f, identity, until: 0, permit: permitLatch(), frozen: false };
      attempts.set(f.runId, a);
      watch(a, Date.now() + 4000);
    },
    async resolve(run) {
      const a = get(run);
      return { live: a.frame.lease, identity: a.identity, authorized: !a.frozen };
    },
    async proof(run) {
      const a = get(run);
      if (!a.proof || a.frozen) throw Error("unverified attempt");
      return a.proof;
    },
    permit(f) {
      const a = get(f.runId);
      if (a.frozen) return;
      const until = Date.parse(f.permitUntil ?? "");
      if (
        f.deviceId !== a.frame.deviceId ||
        f.connectionId !== a.frame.connectionId ||
        digest(f.lease) !== digest(a.frame.lease) ||
        !(
          until > Date.now() &&
          until <= Date.now() + 4100 &&
          until <= Date.parse(f.lease.expiresAt)
        ) ||
        (a.until && Date.now() >= a.until)
      ) {
        freeze(a);
        return;
      }
      if (until <= a.until) return;
      try {
        verify(a.frame, a.frame.lease, a.identity, Date.now());
        checkRoot(a.sandbox.root);
        a.process?.task.permit(until);
        a.until = until;
        watch(a, until);
        observe?.(f.runId, "permit", until);
        a.permit.resolve();
      } catch {
        freeze(a);
      }
    },
    async interrupt(run) {
      const a = get(run);
      freeze(a);
      return a.done ?? false;
    },
    async decide(frame) {
      const turn = get(frame.runId).turn;
      if (!turn) throw Error("no running turn");
      await turn.decide(frame);
    },
    async cancelSubagent(frame) {
      const turn = get(frame.runId).turn;
      if (!turn) throw Error("no running turn");
      await turn.cancelSubagent(frame);
    },
    async start(frame, guard, checkpoint, event, approval, update) {
      const a = get(frame.runId);
      if (
        a.done ||
        a.frozen ||
        a.frame.digest !== frame.digest ||
        a.frame.connectionId !== frame.connectionId
      )
        throw Error("harness_replay");
      const { sandbox } = a;
      const root = sandbox.root;
      const { runId, deviceId, connectionId, lease } = frame;
      function report(code: "started" | "completed" | "stopped" | "failed") {
        const e: Frame<"event"> = {
          v: 1,
          kind: "event",
          connectionId,
          deviceId,
          runId,
          seq: code === "started" ? "1" : "2",
          eventId: randomUUID(),
          code,
          fence: lease.fence,
          payload: jobReference(runId, frame.digest, code),
        };
        event(e);
      }
      function authorized() {
        if (a.frozen || Date.now() >= a.until) throw Error("permit expired");
        checkRoot(root);
        guard();
      }
      async function run() {
        await a.permit.promise;
        const q = frame.grant,
          p = frame.profile;
        if (!q || !p || a.frozen) return false;
        authorized();
        preflightRepository(root);
        const signed = verifyEnvelope(frame, sandbox.agent, runtimeVersion);
        authorized();
        const launched =
          "native" in sandbox
            ? await sandbox.launch(() => (a.frozen ? 0 : a.until), p.modelId)
            : await sandbox.launch(() => (a.frozen ? 0 : a.until), treeFixture);
        a.process = launched;
        const { task } = launched;
        const native = "realRoot" in launched;
        const workspace = native ? launched.realRoot : launched.snapshot;
        let status: "completed" | "stopped" | "failed" = "failed";
        try {
          observe?.(runId, "started", task.pid);
          report("started");
          authorized();
          task.permit(a.until);
          const turn = new Turn(
            ("driver" in launched ? launched.driver : sandbox.driver).createHarness(task, {
              work: workspace.work,
              state: "snapshot" in launched ? launched.snapshot.state : undefined,
              guard: authorized,
              ...(native ? { native: { mode: "full_access" as const, model: p.modelId } } : {}),
            }),
          );
          a.turn = turn;
          const header = {
            v: 1 as const,
            deviceId,
            connectionId,
            runId,
            commandId: frame.commandId,
            fence: lease.fence,
          };
          const output = new OutputStream((itemId, text) => {
            for (let offset = 0; offset < text.length; ) {
              let end = Math.min(offset + 32768, text.length);
              if (end < text.length && /[\ud800-\udbff]/.test(text.charAt(end - 1))) end--;
              authorized();
              update({ ...header, kind: "reply_delta", itemId, text: text.slice(offset, end) });
              offset = end;
            }
          });
          const result = await turn.run(
            frame,
            {
              cwd: workspace.work,
              model: p.modelId,
              profile: p,
              identity: a.identity,
              input: signed.input,
              developerInstructions: signed.developerInstructions,
              process: digest(task.processRef),
              lock: digest(workspace.job),
              cursor: "0",
              authorization: withWorkspace(
                {
                  rootRef: root.ref,
                  workId: frame.workId,
                  fence: lease.fence,
                  expiresAt: q.expiresAt,
                  write: native,
                  isolationVerified: !native,
                  readOnlyVerified: !native,
                  ...(native
                    ? {
                        native: {
                          jobVerified: task.mode === "full_access",
                          authVerified:
                            sandbox.agent.fullAccessAdmission?.nativeAuthVerified === true,
                          admissionDigest: digest(sandbox.agent.fullAccessAdmission),
                        },
                      }
                    : {}),
                  approvalVerified: false,
                },
                workspace.work,
              ),
            },
            {
              guard: authorized,
              request: approval,
              progress(value) {
                authorized();
                update({ ...publicProgress(value), ...header });
              },
              delta({ channel, itemId, text }) {
                authorized();
                // Reasoning and tool output stay on the local device.
                if (channel !== "message") return;
                output.push({ itemId, channel, text });
              },
              revalidate: async () => {
                verifyEnvelope(frame, sandbox.agent, runtimeVersion);
                authorized();
                return true;
              },
              checkpoint(proof) {
                a.proof = { ...proof, session: digest(proof.session), turn: digest(proof.turn) };
                checkpoint(a.proof);
              },
              repositoryCheck: () => preflightRepository(root),
              refused() {
                observe?.(runId, "denied", 1);
              },
            },
          );
          if (result.status === "completed" && (await task.exit).code === 0) {
            output.finish();
            status = "completed";
          }
        } catch {
          status = "failed";
        }
        {
          const outcome = await task.stop(task.processRef, async () => {}, 0);
          if (outcome !== "exited") {
            freeze(a);
            throw Error("unknown process tree");
          }
        }
        a.turn = undefined;
        const exit = await task.exit;
        observe?.(runId, "exit", exit.peak);
        if (a.frozen) status = "stopped";
        clearTimeout(a.timer);
        a.frozen = true;
        workspace.release();
        observe?.(runId, "released", 0);
        report(status);
        return true;
      }
      a.done = run().catch(() => {
        freeze(a);
        return false;
      });
      return a.done;
    },
  };
}
