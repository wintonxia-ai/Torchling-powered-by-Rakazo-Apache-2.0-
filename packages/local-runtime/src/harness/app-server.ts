import { EventEmitter, on } from "node:events";
import { createInterface } from "node:readline";
import { IdSchema } from "@rakazo/contracts/stage-a";
import { AppServer as ManagedServer } from "../../../adapters/src/providers/agent-cli/codex-app-server/index.js";
import { snapshotTools } from "../mcp/files.js";
import { tools } from "../mcp/readonly.tool-definition.js";
import type { GeminiChannel } from "./gemini-channel.js";
import type { Inspection } from "./inspection.js";
import type { Delta, Harness, HarnessEvent, Wire } from "./session.js";

const channels = new Map<string, Delta["channel"]>([
  ["item/agentMessage/delta", "message"],
  ["item/reasoning/summaryTextDelta", "thought"],
  ["item/reasoning/textDelta", "thought"],
  ["item/commandExecution/outputDelta", "terminal"],
]);

export type SnapshotScope = {
  work: string;
  state?: string;
  inspection?: Inspection;
  gemini?: GeminiChannel;
  guard(): void;
  native?: { mode: "full_access"; model: string };
};

// The managed adapter owns the main turn, permissions and terminal validation.
// Only child interrupts use a separate, nonnumeric request id.
export function appServer(wire: Wire, snapshot?: SnapshotScope): Harness {
  // Bind the host-selected snapshot once. RPC arguments can only select a relative path.
  const read = snapshot && !snapshot.native && snapshotTools(snapshot.work);
  const rpc = new ManagedServer(
    wire,
    snapshot && read
      ? {
          cwd: snapshot.work,
          state: snapshot.state,
          inspection: snapshot.inspection,
          definitions: tools,
          invoke(name, args) {
            snapshot.guard();
            const text = read(name, args);
            snapshot.guard();
            return text;
          },
        }
      : undefined,
    snapshot?.native
      ? { ...snapshot.native, cwd: snapshot.work, guard: snapshot.guard }
      : undefined,
  );
  const events = new EventEmitter();
  const seen = new Set<string>();
  const reader = createInterface({ input: wire.stdout });
  const emit = (event: HarnessEvent) => events.emit("frame", event);
  let root: { threadId: string; turnId: string } | undefined;
  let opening: Promise<NonNullable<typeof root>> | undefined;
  const children = new Map<string, { turnId?: string; finished: boolean }>();
  // Only children linked by a spawn from this turn can be interrupted. A thread
  // id alone is insufficient because a child can already have started a new turn.
  const finishChild = (subagentId: string, status: string) => {
    const child = children.get(subagentId);
    if (!root || !child || child.finished) return;
    const result =
      status === "completed"
        ? "completed"
        : status === "shutdown" || status === "interrupted"
          ? "stopped"
          : status === "failed" || status === "errored" || status === "notFound"
            ? "failed"
            : undefined;
    if (!result) return;
    child.finished = true;
    emit({ ...root, kind: "subagent_state", subagentId, status: result, canCancel: false });
  };
  const extra = (message: Record<string, unknown>) => {
    const { method, params } = message;
    if (!root || !params || typeof params !== "object") return false;
    const p = params as {
      threadId?: string;
      turnId?: string;
      thread?: {
        id: string;
        source?: { subAgent?: { thread_spawn?: { parent_thread_id: string } } };
      };
      turn?: { id: string; status: string };
      item?: {
        id: string;
        type: string;
        tool?: string;
        senderThreadId?: string;
        receiverThreadIds?: string[];
        agentsStates?: Record<string, { status: string }>;
      };
    };
    const parent = p.threadId,
      item = p.item;
    function spawn(sender: string | undefined, id: string) {
      if (
        !root ||
        !sender ||
        id === root.threadId ||
        children.has(id) ||
        children.size >= 32 ||
        (sender !== root.threadId && (!children.has(sender) || children.get(sender)?.finished))
      )
        return;
      const subagentId = IdSchema.parse(id);
      children.set(subagentId, { finished: false });
      emit({
        ...root,
        kind: "subagent_spawn",
        subagentId,
        parentSubagentId: sender === root.threadId ? undefined : sender,
        name: `Codex 助手 ${children.size}`,
        task: "协助处理当前请求",
        canCancel: false,
      });
    }
    if (method === "thread/started" && p.thread) {
      spawn(p.thread.source?.subAgent?.thread_spawn?.parent_thread_id, p.thread.id);
      return true;
    }
    if (!parent) return false;
    if (
      (method === "item/started" || method === "item/completed") &&
      item?.type === "collabAgentToolCall" &&
      item.senderThreadId === parent &&
      (parent === root.threadId
        ? p.turnId === root.turnId
        : children.get(parent)?.turnId === p.turnId)
    ) {
      if (item.tool === "spawnAgent")
        for (const id of item.receiverThreadIds ?? []) spawn(parent, id);
      for (const [id, state] of Object.entries(item.agentsStates ?? {}))
        finishChild(id, state.status);
    }
    if (parent === root.threadId) return false;
    const child = children.get(parent);
    if (!child || child.finished) return true;
    const subagentId = parent;
    if (method === "turn/started" && p.turn) {
      child.turnId = IdSchema.parse(p.turn.id);
      emit({ ...root, kind: "subagent_state", subagentId, canCancel: true, status: "running" });
    } else if (method === "turn/completed" && p.turn && p.turn.id === child.turnId) {
      finishChild(parent, p.turn.status);
    } else if (
      (method === "item/started" || method === "item/completed") &&
      item &&
      child.turnId &&
      p.turnId === child.turnId
    ) {
      const categories = new Map([
        ["agentMessage", "撰写回复"],
        ["commandExecution", "运行命令"],
        ["fileChange", "处理文件"],
        ["webSearch", "检索资料"],
        ["collabAgentToolCall", "协调子任务"],
      ]);
      const category = categories.get(item.type);
      if (category)
        emit({
          ...root,
          kind: "subagent_step",
          subagentId,
          category,
          stepId: IdSchema.parse(item.id),
          detail: method === "item/started" ? "正在处理" : "处理结束",
          status: method === "item/started" ? "running" : "completed",
        });
    }
    return true;
  };
  const queued: string[] = [];
  const invalid = () => {
    reader.close();
    events.emit("end");
    wire.stdin.end();
  };
  reader.on("error", invalid);
  const consume = (line: string) => {
    try {
      const message = JSON.parse(line);
      if (message.id !== undefined || !message.params || extra(message)) return;
      const { method, params: p } = message;
      const channel = channels.get(method);
      if (!channel && method !== "item/completed" && method !== "turn/completed") return;
      const delta = (kind: Delta["channel"], id: unknown, text: unknown, turn: unknown) => {
        if (typeof text !== "string" || !text) return;
        const itemId = IdSchema.parse(id),
          threadId = IdSchema.parse(p.threadId),
          turnId = IdSchema.parse(turn);
        const key = JSON.stringify([threadId, turnId, itemId, kind]);
        if (!channel && seen.has(key)) return;
        if (seen.size >= 2048) throw Error("too many items");
        seen.add(key);
        emit({ kind: "delta", itemId, threadId, turnId, channel: kind, text });
      };
      if (channel) delta(channel, p.itemId, p.delta, p.turnId);
      else {
        const items = method === "item/completed" ? [p.item] : p.turn?.items;
        if (!Array.isArray(items)) return;
        for (const item of items) {
          if (item?.type === "agentMessage")
            delta("message", item.id, item.text, p.turn?.id ?? p.turnId);
          if (item?.type === "commandExecution")
            delta("terminal", item.id, item.aggregatedOutput, p.turn?.id ?? p.turnId);
        }
      }
    } catch {
      invalid();
    }
  };
  reader.on("line", (line) => {
    if (!opening) return;
    if (root) consume(line);
    else if (queued.length >= 512 || line.length > 1048576) invalid();
    else queued.push(line);
  });
  return {
    probe: rpc.probe.bind(rpc),
    open: rpc.open.bind(rpc),
    resume: rpc.resume.bind(rpc),
    async prompt(text, options) {
      opening = rpc.prompt(text, options);
      root = await opening;
      for (const line of queued.splice(0)) consume(line);
      return root;
    },
    async cancelSubagent(threadId) {
      const child = children.get(threadId);
      if (!root || threadId === root.threadId || child?.finished || !child?.turnId)
        throw Error("no active child");
      const params = { threadId, turnId: child.turnId };
      wire.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: `child-${threadId}-${child.turnId}`, method: "turn/interrupt", params })}\n`,
      );
    },
    cancel: rpc.cancel.bind(rpc),
    respondPermission: rpc.respondPermission.bind(rpc),
    close: () => {
      reader.close();
      return rpc.close();
    },
    async *events(signal) {
      const frames = on(events, "frame", { signal, close: ["end"] });
      const pump = async () => {
        try {
          for await (const e of rpc.events(signal)) {
            if (opening && !root) await opening;
            emit(e);
          }
        } finally {
          events.emit("end");
        }
      };
      void pump().catch(() => events.emit("end"));
      try {
        for await (const [event] of frames) yield event as HarnessEvent;
      } finally {
        reader.close();
      }
    },
  };
}
