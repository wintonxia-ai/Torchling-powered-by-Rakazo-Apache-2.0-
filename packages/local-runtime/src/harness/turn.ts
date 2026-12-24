import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import type { HarnessTarget, Ref } from "@rakazo/contracts/stage-a";
import type { Dispatch, Frame, Identity, Proof } from "../transport/protocol.js";
import { digest, verify } from "../transport/protocol.js";
import { safeWriteTarget } from "../workspace/repository-policy.js";
import { driverRegistry } from "./driver.js";
import type { Delta, Harness, Progress } from "./session.js";
import { redactOutput } from "./stream-dlp.js";

type Context = {
  cwd: string;
  profile?: HarnessTarget;
  authorization?: {
    workspace: string;
    rootRef?: string;
    workId: string;
    fence: string;
    expiresAt: string;
    native?: { jobVerified: boolean; authVerified: boolean; admissionDigest: string };
    write: boolean;
    isolationVerified: boolean;
    readOnlyVerified: boolean;
    approvalVerified: boolean;
  };
  model: string;
  input: string;
  developerInstructions?: string;
  identity: Identity;
  lock: string;
  process: string;
  cursor: string;
  resume?: { threadId: string; verifiedInactive: boolean };
};
type Callbacks = {
  guard(): void;
  repositoryCheck?(): void;
  revalidate?(frame: Dispatch): Promise<boolean>;
  refused?(rpcId: string): void;
  checkpoint(proof: Proof): void;
  progress?(event: Progress): void;
  delta?(event: Delta): void;
  request?(frame: Frame<"approval">): void;
  // Resolve and authorize the actual diff/command for this item locally.
  inspect?(
    item: string,
    requestDigest: string,
    action: "file" | "command",
  ): Promise<{
    path?: string;
    target: Ref;
    count: number;
    bytes: number;
    contentDigest: string;
  } | null>;
};
export class Turn {
  private activeSubagents = new Set<string>();
  private cancellable = new Set<string>();
  private stopping = new Set<string>();
  private frame?: Dispatch;
  async cancelSubagent(frame: Frame<"cancel_subagent">) {
    const current = this.frame,
      id = frame.subagentId;
    if (
      !current ||
      !this.guard ||
      !this.api.cancelSubagent ||
      current.commandId !== frame.commandId ||
      current.connectionId !== frame.connectionId ||
      current.deviceId !== frame.deviceId ||
      current.runId !== frame.runId ||
      digest(current.lease) !== digest(frame.lease) ||
      !this.activeSubagents.has(id) ||
      !this.cancellable.has(id) ||
      this.stopping.has(id)
    )
      throw Error("subagent unavailable");
    this.guard();
    this.stopping.add(id);
    try {
      await this.api.cancelSubagent(id);
    } catch (error) {
      this.stopping.delete(id);
      throw error;
    }
  }
  private pending = new Map<string, { request: Frame<"approval">; safe: () => boolean }>();
  private api: Harness;
  private guard?: () => void;
  private recheck?: () => Promise<void>;
  constructor(api: Harness) {
    this.api = api;
  }
  decide(answer: Frame<"approval">) {
    const pending = this.pending.get(answer.approvalId);
    const req = pending?.request;
    if (
      !req ||
      !this.guard ||
      answer.decision === "pending" ||
      req.runId !== answer.runId ||
      req.commandId !== answer.commandId ||
      req.rpcId !== answer.rpcId ||
      digest(req.lease) !== digest(answer.lease) ||
      req.connectionId !== answer.connectionId ||
      req.deviceId !== answer.deviceId ||
      req.lease.scopeDigest !== answer.lease.scopeDigest ||
      digest(req.effect) !== digest(answer.effect)
    )
      throw Error("approval conflict");
    this.guard();
    this.pending.delete(answer.approvalId);
    const guard = this.guard;
    if (this.recheck && answer.decision === "allow") {
      return this.recheck().then(
        () => {
          if (this.guard !== guard) throw Error("approval expired");
          guard();
          this.api.respondPermission(answer.rpcId, pending?.safe() === true);
        },
        () => {
          if (this.guard === guard) this.api.respondPermission(answer.rpcId, false);
        },
      );
    }
    this.api.respondPermission(answer.rpcId, false);
  }
  async run(frame: Dispatch, context: Context, cb: Callbacks) {
    if (this.guard) throw Error("turn occupied");
    const profile = frame.profile;
    const mode = profile?.permissionMode ?? "read_only";
    const native = mode === "full_access";
    const seen = new Set<string>();
    const guard = () => {
      cb.guard();
      if (!profile) {
        if (context.profile) throw Error("profile missing");
        return;
      }
      verify(frame, frame.lease, context.identity, Date.now());
      const grant = context.authorization;
      if (
        !context.profile ||
        digest(context.profile) !== digest(profile) ||
        profile.modelId !== context.model ||
        !driverRegistry.isAdmitted(profile.agentId) ||
        context.identity.engine !== profile.agentId ||
        frame.deviceId !== profile.deviceId ||
        !grant ||
        grant.fence !== frame.lease.fence ||
        grant.workId !== frame.workId ||
        !(Date.parse(grant.expiresAt) > Date.now()) ||
        realpathSync.native(context.cwd) !== grant.workspace ||
        context.identity.workspace !== (grant.rootRef ?? grant.workspace) ||
        (native &&
          (!grant.native?.authVerified ||
            !grant.native.jobVerified ||
            !grant.write ||
            grant.isolationVerified ||
            grant.readOnlyVerified ||
            grant.approvalVerified ||
            context.resume ||
            !context.process ||
            !context.lock ||
            frame.grant?.mode !== "full_access" ||
            frame.grant.rootRef !== grant.rootRef ||
            frame.grant.admissionDigest !== grant.native.admissionDigest ||
            frame.grant.expiresAt !== grant.expiresAt ||
            context.cwd !== grant.workspace)) ||
        (!native &&
          grant.rootRef !== undefined &&
          (grant.rootRef !== frame.grant?.rootRef || mode !== "read_only" || grant.write)) ||
        (!native &&
          (mode === "read_only"
            ? !grant.readOnlyVerified
            : !grant.isolationVerified || !grant.approvalVerified)) ||
        (mode === "workspace_write_approved" && !grant.write)
      )
        throw Error("local authority unavailable");
    };
    const check = async () => {
      guard();
      if (profile && !(await cb.revalidate?.(frame))) throw Error("start refused");
      guard();
    };
    this.guard = guard;
    this.frame = frame;
    if (profile) this.recheck = check;
    const { api } = this;
    const stream = new AbortController();
    try {
      await check();
      if (!(await api.probe(context.model, context.cwd)).enabled) throw Error("engine disabled");
      await check();
      if (frame.harnessEnvelopeV1 && (!context.developerInstructions || context.resume))
        throw Error("signed session required");
      const options =
        profile && context.developerInstructions
          ? { ...profile, developerInstructions: context.developerInstructions }
          : profile;
      const thread = context.resume
        ? await api.resume(
            context.resume.threadId,
            context.cwd,
            context.resume.verifiedInactive,
            profile,
          )
        : await api.open(context.cwd, context.model, options);
      await check();
      const events = api.events(stream.signal)[Symbol.asyncIterator]();
      let next = events.next();
      void next.catch(() => {});
      cb.repositoryCheck?.();
      guard();
      const turn = await api.prompt(context.input, profile);
      if (turn.threadId !== thread) throw Error("thread conflict");
      cb.checkpoint({
        identity: context.identity,
        session: thread,
        turn: turn.turnId,
        lock: context.lock,
        process: context.process,
        throughSeq: context.cursor,
        fence: frame.lease.fence,
        authorized: true,
      });
      const output = { message: "", thought: "", terminal: "" };
      const children = new Set<string>();
      for (;;) {
        const current = await next;
        if (current.done) throw Error("terminal unknown");
        const e = current.value;
        if (e.threadId !== thread || e.turnId !== turn.turnId) throw Error("event lineage");
        guard();
        if (e.kind === "terminal") {
          const exit = await api.close();
          guard();
          return {
            status: e.status,
            threadId: thread,
            turnId: e.turnId,
            exit,
            text: redactOutput(output.message),
            reasoning: redactOutput(output.thought),
            commandOutput: redactOutput(output.terminal),
          };
        }
        if (e.kind === "delta") {
          if (output[e.channel].length + e.text.length > 524288) throw Error("output limit");
          output[e.channel] += e.text;
          cb.delta?.({ kind: e.kind, itemId: e.itemId, channel: e.channel, text: e.text });
          next = events.next();
          continue;
        }
        if (e.kind !== "permission") {
          const { threadId: _thread, turnId: _turn, ...event } = e;
          const id = event.subagentId;
          if (event.kind === "subagent_spawn") {
            if (
              children.size >= 32 ||
              children.has(id) ||
              id === thread ||
              (event.parentSubagentId && !children.has(event.parentSubagentId))
            )
              throw Error("subagent lineage");
            children.add(id);
            this.activeSubagents.add(id);
          } else if (!this.activeSubagents.has(id)) {
            next = events.next();
            continue;
          }
          if (event.kind === "subagent_state" && event.status !== "running") {
            this.activeSubagents.delete(id);
            this.stopping.delete(id);
          }
          if (event.kind !== "subagent_step") {
            const allowed =
              !!this.api.cancelSubagent && this.activeSubagents.has(id) && event.canCancel;
            if (allowed) this.cancellable.add(id);
            else this.cancellable.delete(id);
            cb.progress?.({ ...event, canCancel: allowed });
          } else cb.progress?.(event);
          next = events.next();
          continue;
        }
        const denied = () => {
          api.respondPermission(e.rpcId, false);
          cb.refused?.(e.rpcId);
        };
        // An ACP path cannot bound a shell command. The isolated Codex review
        // protocol requires an independent local inspection and a one-use decision.
        if (
          native ||
          mode === "read_only" ||
          (e.effect !== "file" &&
            !(
              e.effect === "command" &&
              profile?.agentId === "codex" &&
              mode === "approve_writes"
            )) ||
          seen.has(e.rpcId) ||
          seen.size >= 1024 ||
          (e.path !== undefined && !safeWriteTarget(context.cwd, e.path))
        ) {
          denied();
          next = events.next();
          continue;
        }
        seen.add(e.rpcId);
        const details = await cb.inspect?.(e.itemId, e.requestDigest, e.effect);
        guard();
        const safe = () => {
          try {
            cb.repositoryCheck?.();
            return (
              !!details?.path &&
              (e.path === undefined || e.path === details.path) &&
              safeWriteTarget(context.cwd, details.path)
            );
          } catch {
            return false;
          }
        };
        if (
          !details ||
          !safe() ||
          !cb.request ||
          !context.authorization?.approvalVerified ||
          !cb.revalidate
        )
          denied();
        else {
          const approvalId = randomUUID();
          const request: Frame<"approval"> = {
            v: 1,
            kind: "approval",
            connectionId: frame.connectionId,
            deviceId: frame.deviceId,
            runId: frame.runId,
            commandId: frame.commandId,
            lease: frame.lease,
            decision: "pending",
            approvalId,
            rpcId: e.rpcId,
            effect: {
              target: details.target,
              count: details.count,
              bytes: details.bytes,
              contentDigest: details.contentDigest,
              operationId: randomUUID(),
              action: e.effect,
              reversible: false,
              approvalId,
            },
          };
          this.pending.set(approvalId, { request, safe });
          cb.request?.(request);
        }
        next = events.next();
      }
    } finally {
      this.frame = undefined;
      this.activeSubagents.clear();
      this.cancellable.clear();
      this.stopping.clear();
      this.pending.clear();
      stream.abort();
      this.guard = undefined;
      this.recheck = undefined;
    }
  }
  async interrupt() {
    return this.api.cancel();
  }
}
