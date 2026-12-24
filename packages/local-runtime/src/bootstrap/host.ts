import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import type { AgentProbe, WorktreeReceipt } from "@rakazo/contracts/stage-a";
import {
  AgentProbeSchema,
  FullAccessGrantSchema,
  WorktreeReceiptSchema,
} from "@rakazo/contracts/stage-a";
import type { scanLocal } from "../discovery/probe-agents.js";
import { readonlyDiscovery, runtimeVersion } from "../discovery/probe-agents.js";
import { jobReference } from "../evidence/collect.js";
import { EnvelopeWindow, verifyEnvelope } from "../harness/envelope.js";
import type { GeminiPin } from "../harness/gemini-channel.js";
import { geminiChannel } from "../harness/gemini-channel.js";
import type { Inspection, WriteAuthorityV1 } from "../harness/inspection.js";
import { inspectWrites } from "../harness/inspection.js";
import { OutputStream, publicProgress } from "../harness/stream-dlp.js";
import { Turn, verifyWriteDecision } from "../harness/turn.js";
import type { NativeEngine, NativeScan } from "../platform/win32/full-access.js";
import type { verifyIsolation } from "../platform/win32/isolation.js";
import type { Dispatch, Frame, Identity, Proof } from "../transport/protocol.js";
import {
  digest,
  dispatchIdentity,
  PermitWindow,
  verify,
  writeGrant,
  writeMode,
} from "../transport/protocol.js";
import { checkRoot, readonlyRoot } from "../workspace/readonly.js";
import { preflightRepository, withJobVerifier } from "../workspace/repository-policy.js";
import { recoverWriteWorktree } from "../workspace/write-worktree.js";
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
type Launch = Awaited<ReturnType<Engine["launch"] | Verified["launchWrite"]>>;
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
  agent: AgentProbe;
  frame: Dispatch;
  identity: Identity;
  until: number;
  frozen: boolean;
  window: PermitWindow;
  cancel: AbortController;
  inspection?: Inspection;
  write?: WriteAuthorityV1;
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
  writeService?: WriteAuthorityV1,
  geminiPin?: GeminiPin,
): RuntimePorts {
  const attempts = new Map<string, Attempt>();
  const envelopes = new EnvelopeWindow();
  const multi = "initial" in source ? source : undefined;
  let current = multi?.initial;
  let running: Promise<Scan> | undefined;
  const single = "agent" in source ? source : undefined;
  function admitted(sandbox: Engine) {
    const { agent } = sandbox;
    const isolation = writeService?.isolation;
    if (!isolation || !("canWrite" in sandbox) || !sandbox.canWrite || agent.agentId !== "codex")
      return agent;
    if (Date.parse(isolation.expiresAt) <= Date.now()) throw Error("write_admission_expired");
    return AgentProbeSchema.parse({
      ...agent,
      isolation,
      supportedPermissionModes: [isolation.mode],
    });
  }
  function checked<T>(a: Attempt, run: () => T) {
    return a.write && "verifier" in a.sandbox ? withJobVerifier(a.sandbox.verifier, run) : run();
  }
  function get(run: string) {
    const a = attempts.get(run);
    if (!a) throw Error("missing authority");
    return a;
  }
  function freeze(a: Attempt) {
    if (a.frozen) return;
    a.frozen = true;
    a.inspection?.revoke();
    a.cancel.abort();
    clearTimeout(a.timer);
    observe?.(a.frame.runId, "frozen", 0);
    a.permit.resolve();
    const job = a.process?.task;
    if (job && a.write) {
      job.stdin.destroy();
      job.stdout.destroy();
    }
    if (job)
      void job.stop(
        job.processRef,
        async () => {
          await a.turn?.interrupt();
        },
        a.turn && !a.write && !("native" in a.sandbox) ? 300 : 0,
      );
  }
  function watch(a: Attempt) {
    clearTimeout(a.timer);
    a.timer = setTimeout(() => freeze(a), Math.ceil(a.window.remaining()));
  }
  return {
    preflight() {
      single?.check();
    },
    async discover(signal) {
      signal.throwIfAborted();
      if (single) {
        checkRoot(single.root);
        return readonlyDiscovery(admitted(single));
      }
      if (!multi || running) throw Error("missing scan");
      running = multi.refresh(signal).finally(() => {
        running = undefined;
      });
      const fresh = await running;
      signal.throwIfAborted();
      current = fresh;
      for (const attempt of attempts.values()) {
        const next = ("engines" in current ? current.engines : current.sandboxes).get(
          attempt.agent.agentId,
        );
        if (!next || digest(admitted(next)) !== digest(attempt.agent)) freeze(attempt);
      }
      if (!writeService || !("sandboxes" in fresh)) return fresh.discovery;
      return {
        ...fresh.discovery,
        agents: fresh.discovery.agents.map((agent) => {
          const sandbox = fresh.sandboxes.get(agent.agentId);
          return sandbox ? admitted(sandbox) : agent;
        }),
      };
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
      const agent = admitted(sandbox);
      const root = sandbox.root;
      const grant = writeGrant(f);
      if (p?.agentId === "gemini_cli" && !geminiPin) throw Error("harness_channel_unavailable");
      const write = grant ? writeService : undefined;
      if (
        writeMode(p?.permissionMode) &&
        (!grant ||
          native ||
          write?.version !== 1 ||
          !q ||
          !("isolation" in q) ||
          !agent.isolation ||
          digest(agent.isolation) !== digest(q.isolation) ||
          write.current(f) !== grant.policyDigest)
      )
        throw Error("write_authority_unavailable");
      const { accountRef, deviceId, installationId } = f.lease;
      if (
        !q ||
        !p ||
        p.agentId !== sandbox.agent.agentId ||
        !agent.supportedPermissionModes.includes(p.permissionMode) ||
        p.permissionMode !== (native ? "full_access" : (grant?.mode ?? "read_only")) ||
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
      const signed = verifyEnvelope(f, agent, runtimeVersion);
      const prior = attempts.get(f.runId);
      if (prior) {
        if (prior.frame.digest !== f.digest || prior.frozen) {
          freeze(prior);
          throw Error("harness_replay");
        }
        return;
      }
      if (!envelopes.accept(signed, f)) throw Error("harness_replay");
      preflightRepository(root, !!write, write?.trustedRules);
      const a: Attempt = {
        sandbox,
        agent,
        frame: f,
        identity,
        until: 0,
        permit: permitLatch(),
        frozen: false,
        write,
        window: new PermitWindow(),
        cancel: new AbortController(),
      };
      attempts.set(f.runId, a);
      watch(a);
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
        digest(f.lease) !== digest(a.frame.lease)
      ) {
        freeze(a);
        return;
      }
      try {
        const q = a.frame.grant;
        if (
          a.write &&
          (!q ||
            !("isolation" in q) ||
            !f.policy ||
            f.policy.permitUntil !== f.permitUntil ||
            f.policy.policyEpoch !== q.policy.policyEpoch ||
            f.policy.policyDigest !== q.policyDigest ||
            a.write.current(a.frame) !== q.policyDigest)
        )
          throw Error("policy revoked");
        if (!a.window.renew(until, Date.parse(f.lease.expiresAt))) return;
        a.inspection?.check();
        verifyEnvelope(a.frame, a.agent, runtimeVersion);
        verify(a.frame, a.frame.lease, a.identity, Date.now());
        checkRoot(a.sandbox.root);
        a.until = a.window.deadline();
        a.process?.task.permit(a.until);
        watch(a);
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
      const a = get(frame.runId);
      try {
        await checked(a, async () => {
          if (!a.turn || a.frozen || !a.window.valid() || (a.write && !a.inspection))
            throw Error("no running turn");
          if (a.inspection) {
            const kid = a.frame.harnessEnvelopeV1?.kid,
              key = process.env.TORCHLING_HARNESS_SPKI;
            if (
              !kid ||
              !key ||
              !frame.authorization ||
              !verifyWriteDecision(frame, kid, key, Date.now())
            )
              throw Error("invalid write decision");
            const { authorization, ...body } = frame;
            a.inspection.decide(body, {
              permitUntil: authorization.permitUntil,
              signature: (answer) => (answer === body ? authorization.detached : ""),
            });
          }
          await a.turn.decide(frame);
        });
      } catch (error) {
        freeze(a);
        throw error;
      }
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
      function report(
        code: "started" | "completed" | "stopped" | "failed",
        receipt?: WorktreeReceipt,
      ) {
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
          payload: jobReference(runId, frame.digest, code, receipt && digest(receipt)),
          ...(receipt ? { receipt } : {}),
        };
        event(e);
      }
      function authorized() {
        try {
          if (a.frozen || !a.window.valid() || Date.now() >= a.until) throw Error("permit expired");
          if (a.write && a.write.current(frame) !== writeGrant(frame)?.policyDigest)
            throw Error("policy revoked");
          checkRoot(root);
          guard();
        } catch (error) {
          freeze(a);
          throw error;
        }
      }
      async function run() {
        await a.permit.promise;
        const q = frame.grant,
          p = frame.profile;
        if (!q || !p || a.frozen) return false;
        authorized();
        preflightRepository(root, !!a.write, a.write?.trustedRules);
        const signed = verifyEnvelope(frame, a.agent, runtimeVersion);
        authorized();
        const launched =
          "native" in sandbox
            ? await sandbox.launch(() => (a.frozen ? 0 : a.until), p.modelId)
            : a.write
              ? await sandbox.launchWrite({
                  runId,
                  baseCommit: writeGrant(frame)!.baseCommit,
                  expiresAt: Math.min(signed.expires, Date.parse(lease.expiresAt)),
                  service: a.write,
                  signal: a.cancel.signal,
                  revoke: () => freeze(a),
                  until: () => (a.frozen || !a.window.valid() ? 0 : a.until),
                })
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
          if (
            a.write &&
            "isolation" in launched &&
            (launched.isolation.evidence.engineDigest !== a.agent.admission?.binaryDigest ||
              launched.isolation.evidence.hostDigest !== a.agent.admission?.hostDigest)
          )
            throw Error("isolation mismatch");
          const inspection =
            a.write && "isolation" in launched
              ? inspectWrites(frame, launched.isolation, a.write, authorized)
              : undefined;
          if (a.write && !inspection) throw Error("inspection unavailable");
          a.inspection = inspection;
          const turn = new Turn(
            ("driver" in launched ? launched.driver : sandbox.driver).createHarness(task, {
              work: workspace.work,
              state: "snapshot" in launched ? launched.snapshot.state : undefined,
              guard: authorized,
              inspection,
              gemini:
                p.agentId === "gemini_cli" && geminiPin
                  ? geminiChannel(frame, sandbox.agent, geminiPin, authorized)
                  : undefined,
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
              lock: inspection
                ? digest([workspace.job, inspection.isolationDigest])
                : digest(workspace.job),
              cursor: "0",
              authorization: withWorkspace(
                {
                  rootRef: root.ref,
                  workId: frame.workId,
                  fence: lease.fence,
                  expiresAt: q.expiresAt,
                  write: native || !!inspection,
                  isolationVerified: !native,
                  readOnlyVerified: !native && !inspection,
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
                  approvalVerified: !!inspection?.isolationDigest,
                  isolation: a.agent.isolation,
                  isolationDigest: inspection?.isolationDigest,
                },
                workspace.work,
              ),
            },
            {
              guard: authorized,
              inspect: inspection?.inspect,
              request(request) {
                authorized();
                if (!inspection) throw Error("inspection unavailable");
                inspection.request(request);
                approval(request);
              },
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
              revalidate: async (current) => {
                if (current.digest !== frame.digest) return false;
                inspection?.revalidate();
                verifyEnvelope(frame, a.agent, runtimeVersion);
                authorized();
                return true;
              },
              checkpoint(proof) {
                a.proof = { ...proof, session: digest(proof.session), turn: digest(proof.turn) };
                checkpoint(a.proof);
              },
              repositoryCheck() {
                const rules = preflightRepository(root, !!a.write, a.write?.trustedRules);
                if (
                  "isolation" in launched &&
                  digest(rules) !== launched.isolation.evidence.ruleDigest
                ) {
                  freeze(a);
                  throw Error("repository_policy_denied");
                }
              },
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
        let receipt: WorktreeReceipt | undefined;
        try {
          if (a.write && "isolation" in launched && "isolation" in q) {
            const { tree } = launched.isolation;
            const local = tree.receipt();
            if (status === "completed") {
              authorized();
              const recovered = recoverWriteWorktree(
                root,
                readonlyRoot(dirname(tree.folder)),
                local,
              );
              if (
                !exit.verified ||
                !a.inspection?.verifyReceipt(local) ||
                digest(recovered.receipt()) !== digest(local)
              )
                throw Error("unverified worktree");
              const candidate = WorktreeReceiptSchema.parse({
                baseCommit: local.baseCommit,
                patchDigest: local.patchDigest,
                changedFiles: local.changes.map((change) => change.target),
                cleanupRef: local.cleanupId,
                worktreeRef: q.isolation.worktreeRef,
                verification: "passed",
              });
              authorized();
              if (a.write.deliver(runId, structuredClone(local)) !== true)
                throw Error("delivery unconfirmed");
              authorized();
              if (digest(recovered.receipt()) !== digest(local)) throw Error("worktree drift");
              authorized();
              recovered.release(local.cleanupId);
              receipt = candidate;
            } else a.write.deliver(runId, local);
          }
        } catch {
          status = a.frozen ? "stopped" : "failed";
        } finally {
          clearTimeout(a.timer);
          a.frozen = true;
          a.inspection?.revoke();
          workspace.release();
        }
        observe?.(runId, "released", 0);
        report(status, receipt);
        return true;
      }
      a.done = checked(a, run).catch(() => {
        freeze(a);
        return false;
      });
      return a.done;
    },
  };
}
