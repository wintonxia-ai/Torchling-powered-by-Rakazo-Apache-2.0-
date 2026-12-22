import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import type { HarnessTarget, Ref } from "@rakazo/contracts/stage-a";
import type { Dispatch, Frame, Identity, Proof } from "../transport/protocol.js";
import { digest, verify } from "../transport/protocol.js";
import { inside } from "../workspace/attempt.js";
import { driverRegistry } from "./driver.js";
import type { Delta, Harness, Progress } from "./session.js";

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
  identity: Identity;
  lock: string;
  process: string;
  cursor: string;
  resume?: { threadId: string; verifiedInactive: boolean };
};
type Callbacks = {
  guard(): void;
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
  private pending = new Map<string, Frame<"approval">>();
  private api: Harness;
  private guard?: () => void;
  private recheck?: () => Promise<void>;
  constructor(api: Harness) {
    this.api = api;
  }
  decide(answer: Frame<"approval">) {
    const req = this.pending.get(answer.approvalId);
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
          this.api.respondPermission(answer.rpcId, true);
        },
        () => {
          if (this.guard === guard) this.api.respondPermission(answer.rpcId, false);
        },
      );
    }
    this.api.respondPermission(answer.rpcId, answer.decision === "allow");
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
      const thread = context.resume
        ? await api.resume(
            context.resume.threadId,
            context.cwd,
            context.resume.verifiedInactive,
            profile,
          )
        : await api.open(context.cwd, context.model, profile);
      await check();
      const events = api.events(stream.signal)[Symbol.asyncIterator]();
      let next = events.next();
      void next.catch(() => {});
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
            text: output.message,
            reasoning: output.thought,
            commandOutput: output.terminal,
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
        if (
          mode === "read_only" ||
          (mode === "workspace_write_approved" && e.effect === "command")
        ) {
          denied();
          next = events.next();
          continue;
        }
        if (native) {
          if (
            profile?.agentId === "codex" ||
            seen.has(e.rpcId) ||
            seen.size >= 64 ||
            (e.effect !== "command" && e.effect !== "file")
          )
            denied();
          else {
            seen.add(e.rpcId);
            await check();
            api.respondPermission(e.rpcId, true);
          }
          next = events.next();
          continue;
        }
        const details = await cb.inspect?.(e.itemId, e.requestDigest, e.effect);
        guard();
        let safe = false;
        if (details?.path) {
          try {
            const file = inside(context.cwd, details.path);
            safe =
              file !== context.cwd &&
              (e.path === undefined || inside(context.cwd, e.path) === file) &&
              !/(?:^|[\\/])(?:\.git|\.env[^\\/]*|\.ssh|\.npmrc|\.aws|\.codex|credentials?|id_rsa|[^\\/]+\.(?:pem|pfx|key))(?:[\\/]|$)/i.test(
                details.path,
              );
          } catch {
            safe = false;
          }
        }
        if (!details || !safe || !cb.request) denied();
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
          this.pending.set(approvalId, request);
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
