import type { MessageBlock } from "@rakazo/contracts";
import type {
  LocalRuntimeProtocol,
  ReadonlyRegistration,
  SubagentProgress,
} from "@rakazo/contracts/stage-a";
import type { Lookup } from "./delivery.js";
import { publicNode, publicProgress, ReplyDlp } from "./reply-dlp.js";

export type Update = Extract<
  LocalRuntimeProtocol,
  { kind: "subagent_state" | "subagent_spawn" | "subagent_step" | "reply_delta" }
>;
type Change = { type: "thread.progress" | "thread.subagent"; payload: Record<string, unknown> };
type Listener = {
  input: ReadonlyRegistration;
  agent: Map<string, SubagentProgress>;
  output: ReplyDlp;
  finish: (success: boolean) => void;
  push: (change: Change) => void;
  active: () => Promise<boolean>;
  closed: boolean;
  stopping: Set<string>;
  frames: number;
};
function treeBlock(l: Listener, finished = false): MessageBlock {
  const { scope, dispatch: f } = l.input;
  const nodes = Array.from(l.agent.values(), (node) => {
    const a = publicNode(node);
    return finished
      ? { ...a, canCancel: false, status: a.status === "running" ? "stopped" : a.status }
      : a;
  });
  // The shared thread schema retains progress and result strings across live/saved rows.
  const data = JSON.stringify({ spaceId: scope.spaceId, runId: f.runId, nodes });
  return {
    kind: "subagent",
    agentId: `runtime:${f.runId}`,
    name: "本地子智能体",
    task: nodes[0]?.task ?? "",
    status: finished ? "completed" : "running",
    ...(finished ? { result: data } : { progress: data }),
  };
}
export class RuntimeReplies {
  private listeners = new Map<string, Listener>();
  constructor(
    private find: Lookup,
    private admitted?: (input: ReadonlyRegistration["dispatch"]) => boolean,
  ) {}
  async listen(
    input: ReadonlyRegistration,
    execute: () => Promise<boolean>,
    push: (change: Change) => Promise<unknown>,
    active: () => Promise<boolean>,
  ) {
    const { dispatch: f } = input;
    if (this.listeners.has(f.runId)) throw Error("duplicate conversation");
    let resolve = (_ok: boolean) => {};
    const result = new Promise<boolean>((done) => {
      resolve = done;
    });
    let chain = Promise.resolve(),
      buffer = "",
      last = 0,
      failed = false;
    const append = (change: Change) => {
      chain = chain
        .then(async () => {
          await push(change);
        })
        .catch(() => {
          failed = true;
          resolve(false);
        });
    };
    const flush = () => {
      if (!buffer) return;
      append({ type: "thread.progress", payload: { delta: buffer } });
      buffer = "";
      last = Date.now();
    };
    const listener: Listener = {
      input,
      finish: resolve,
      active,
      agent: new Map(),
      output: new ReplyDlp((delta) =>
        listener.push({ type: "thread.progress", payload: { delta } }),
      ),
      closed: false,
      frames: 0,
      stopping: new Set(),
      push(change) {
        if (change.type === "thread.progress") {
          buffer += String(change.payload.delta);
          if (Date.now() - last >= 100 || buffer.length > 4096) flush();
        } else append(change);
      },
    };
    this.listeners.set(f.runId, listener);
    const timer = setTimeout(
      () => resolve(false),
      Math.max(0, Date.parse(f.lease.expiresAt) - Date.now()),
    );
    try {
      if (!(await execute())) throw Error("dispatch unavailable");
      const ok = await result;
      if (!ok) throw Error("local execution failed");
      const text = listener.output.finish();
      flush();
      await chain;
      if (failed || !(await active())) throw Error("inactive conversation");
      if (!text.trim()) throw Error("empty reply");
      const blocks: MessageBlock[] = [];
      if (listener.agent.size) blocks.push(treeBlock(listener, true));
      blocks.push({ kind: "text", text });
      return blocks;
    } finally {
      clearTimeout(timer);
      this.listeners.delete(f.runId);
    }
  }
  async active(runId: string, required = false, digest?: string) {
    const l = this.listeners.get(runId);
    return l ? (!digest || l.input.dispatch.digest === digest) && l.active() : !required;
  }
  finish(runId: string, ok: boolean) {
    const listener = this.listeners.get(runId);
    if (listener) {
      listener.closed = true;
      listener.finish(ok);
    }
  }
  update(e: Update) {
    const l = this.listeners.get(e.runId);
    if (!l || l.closed) return;
    const f = l.input.dispatch;
    if (
      (this.admitted && !this.admitted(f)) ||
      e.commandId !== f.commandId ||
      e.fence !== f.lease.fence ||
      e.connectionId !== f.connectionId ||
      e.deviceId !== f.deviceId ||
      Date.parse(f.lease.expiresAt) <= Date.now() ||
      this.find(e.deviceId)?.peer.connectionId !== e.connectionId
    )
      throw Error("wrong reply");
    if (++l.frames > 32768) throw Error("frame limit");
    if (e.kind === "reply_delta") {
      l.output.accept(e.itemId, e.text);
      return;
    }
    const progress = publicProgress(e);
    const id = progress.subagentId,
      agent = l.agent.get(id);
    if (progress.kind === "subagent_spawn") {
      if (
        agent ||
        l.agent.size >= 32 ||
        (progress.parentSubagentId && !l.agent.has(progress.parentSubagentId))
      )
        throw Error("invalid child");
      const { subagentId, parentSubagentId, task, name, model, canCancel } = progress;
      l.agent.set(id, {
        subagentId,
        parentSubagentId,
        task,
        name,
        model,
        canCancel,
        status: "running",
        steps: [],
      });
    } else if (agent?.status === "running") {
      if (progress.kind === "subagent_step") {
        const { stepId, category, detail, status } = progress;
        const steps = agent.steps.filter((x) => x.stepId !== stepId);
        steps.push({ stepId, category, detail, status });
        agent.steps = steps.slice(-32);
      } else {
        agent.status = progress.status;
        agent.canCancel = progress.status === "running" && progress.canCancel;
        agent.summary = progress.summary;
        agent.error = progress.error;
      }
    } else return;
    const payload = treeBlock(l);
    if (JSON.stringify(payload).length > 65536) throw Error("subagent limit");
    l.push({ type: "thread.subagent", payload });
  }
  async cancel(userId: string, spaceId: string, runId: string, subagentId: string) {
    const l = this.listeners.get(runId);
    const agent = l?.agent.get(subagentId);
    if (
      !l ||
      l.input.scope.userId !== userId ||
      l.input.scope.spaceId !== spaceId ||
      !agent?.canCancel ||
      agent.status !== "running" ||
      l.stopping.has(subagentId)
    )
      throw Error("child unavailable");
    const { deviceId, connectionId, commandId, lease } = l.input.dispatch;
    const slot = this.find(deviceId);
    if (
      Date.parse(lease.expiresAt) <= Date.now() ||
      !slot ||
      slot.peer.userId !== userId ||
      slot.peer.connectionId !== connectionId
    )
      throw Error("offline");
    l.stopping.add(subagentId);
    try {
      if (!(await l.active())) throw Error("expired run");
      await slot.gateway.deliver({
        v: 1,
        kind: "cancel_subagent",
        deviceId,
        connectionId,
        runId,
        commandId,
        lease,
        subagentId,
      });
    } catch (error) {
      l.stopping.delete(subagentId);
      throw error;
    }
  }
}
