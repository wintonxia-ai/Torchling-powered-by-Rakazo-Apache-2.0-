import { randomUUID } from "node:crypto";
import { EventEmitter, on } from "node:events";
import { IdSchema, LocalRuntimeProtocolSchema } from "@rakazo/contracts/stage-a";
import type { Json } from "../discovery/acp-probe.js";
import { AcpRpc, initialize, record } from "../discovery/acp-probe.js";
import { digest } from "../transport/protocol.js";
import type { GeminiChannel } from "./gemini-channel.js";
import { channelUnavailable } from "./gemini-channel.js";
import type { Harness, HarnessEvent, Progress, TurnOptions, Wire } from "./session.js";

const channels = new Map([
  ["agent_message_chunk", "message"],
  ["agent_thought_chunk", "thought"],
  ["terminal_output_chunk", "terminal"],
] as const);
function progress(update: Json): Progress {
  const { sessionUpdate: kind, ...data } = update;
  const frame = LocalRuntimeProtocolSchema.parse({
    ...data,
    kind,
    v: 1,
    connectionId: "local",
    deviceId: "local",
    runId: "local",
    commandId: "local",
    fence: "1",
  });
  if (
    frame.kind !== "subagent_spawn" &&
    frame.kind !== "subagent_step" &&
    frame.kind !== "subagent_state"
  )
    throw Error("invalid subagent event");
  const {
    v: _v,
    connectionId: _c,
    deviceId: _d,
    runId: _r,
    commandId: _id,
    fence: _f,
    ...rest
  } = frame;
  return rest;
}
export class AcpDriver implements Harness {
  private rpc: AcpRpc;
  private stream = new EventEmitter();
  private session?: string;
  private model?: string;
  private turn?: string;
  private settled = false;
  private used = new Set<string>();
  private permissions = new Map<string, { id: unknown; optionId?: string }>();
  constructor(
    wire: Wire,
    private cursor = false,
    private native?: { work: string; guard(): void; native?: { model: string } },
    private gemini?: GeminiChannel,
  ) {
    this.rpc = new AcpRpc(
      wire,
      (m) => this.receive(m),
      () => this.stream.emit("end"),
    );
  }
  private probedCwd?: string;
  private deferred = false;
  async probe(model: string, cwd?: string) {
    this.probedCwd = cwd;
    this.model = undefined;
    this.deferred = false;
    const info = await initialize(
      this.rpc,
      cwd,
      false,
      this.cursor,
      undefined,
      !!this.gemini,
      this.gemini?.handshake,
    ).catch((error) => {
      if (
        this.cursor &&
        cwd &&
        !this.native &&
        error instanceof Error &&
        error.message === "cursor_model_deferred"
      )
        return;
      throw error;
    });
    if (!info) {
      this.model = IdSchema.parse(model);
      this.deferred = true;
      return { enabled: true };
    }
    const enabled = info.loggedIn && info.models.some((m) => m.modelId === model);
    this.model = enabled ? model : undefined;
    return { enabled };
  }
  async open(cwd: string, model: string, options?: TurnOptions) {
    if (this.gemini) {
      if (!options?.developerInstructions || options.permissionMode !== "read_only")
        channelUnavailable();
    } else if (options?.developerInstructions !== undefined) channelUnavailable();
    if (this.native || options?.permissionMode === "full_access")
      throw Error("native_approval_unavailable");
    if (this.model !== model || this.session || options?.reasoningEffort !== "default")
      throw Error("unverified ACP model");
    if (this.probedCwd && this.probedCwd !== cwd) throw Error("wrong workspace");
    const result = await this.rpc.request("session/new", { cwd, mcpServers: [] });
    if (result.loggedIn === false) throw Error("login_required");
    const sessionId = IdSchema.parse(result.sessionId);
    const models = result.models && !Array.isArray(result.models) ? record(result.models) : {};
    if (
      this.deferred &&
      (options.permissionMode !== "read_only" ||
        models.currentModelId !== model ||
        !Array.isArray(models.availableModels) ||
        !models.availableModels.some((m) => record(m).modelId === model))
    )
      throw Error("unverified ACP model");
    if (models.currentModelId !== model) {
      const picked = await this.rpc.request("session/set_model", { sessionId, modelId: model });
      if (picked.currentModelId !== undefined && picked.currentModelId !== model)
        throw Error("wrong ACP model");
    }
    if (this.gemini)
      await this.gemini.install(this.rpc, sessionId, model, options.developerInstructions!);
    this.session = sessionId;
    return sessionId;
  }
  async resume(): Promise<string> {
    throw Error("ACP resume requires a new proof");
  }
  async prompt(text: string) {
    if (!this.session || this.turn) throw Error("ACP occupied");
    this.native?.guard();
    if (this.gemini) await this.gemini.beforePrompt(this.rpc, this.session, text);
    const turnId = randomUUID();
    this.turn = turnId;
    void this.rpc
      .request(
        "session/prompt",
        { sessionId: this.session, prompt: [{ type: "text", text }] },
        120000,
      )
      .then(
        (r) =>
          this.finish(
            r.stopReason === "end_turn"
              ? "completed"
              : r.stopReason === "cancelled"
                ? "interrupted"
                : "failed",
          ),
        () => this.finish("failed"),
      );
    return { threadId: this.session, turnId };
  }
  private finish(status: string) {
    if (!this.session || !this.turn || this.settled) return;
    this.settled = true;
    this.permissions.clear();
    this.stream.emit("event", {
      kind: "terminal",
      threadId: this.session,
      turnId: this.turn,
      status,
    });
  }
  private receive(m: Json) {
    const p = record(m.params ?? {});
    const session = this.session,
      turn = this.turn;
    const denied = () =>
      this.rpc.write({ id: m.id, result: { outcome: { outcome: "cancelled" } } });
    if (m.id !== undefined) {
      if (m.method !== "session/request_permission") {
        this.rpc.write({ id: m.id, error: { code: -32601, message: "unsupported capability" } });
        return;
      }
      if (
        !session ||
        !turn ||
        p.sessionId !== session ||
        this.settled ||
        (!Number.isSafeInteger(m.id) && typeof m.id !== "string")
      )
        return denied();
      const tool = record(p.toolCall);
      const effect = tool.kind === "edit" ? "file" : tool.kind === "execute" ? "command" : null;
      const options = Array.isArray(p.options) ? p.options.map(record) : [];
      const allow = options.find((o) => o.kind === "allow_once");
      const rpcId = IdSchema.parse(`${typeof m.id}:${String(m.id)}`);
      if (this.native || this.used.has(rpcId) || this.used.size >= 1024) {
        this.permissions.delete(rpcId);
        return denied();
      }
      this.used.add(rpcId);
      if (
        !effect ||
        !allow ||
        options.length > 32 ||
        options.filter((o) => o.kind === "allow_once").length !== 1 ||
        new Set(options.map((o) => o.optionId)).size !== options.length ||
        (p.turnId !== undefined && p.turnId !== turn) ||
        this.permissions.has(rpcId) ||
        this.permissions.size >= 32
      )
        return denied();
      const raw = tool.rawInput ? record(tool.rawInput) : {};
      const locations = Array.isArray(tool.locations) ? tool.locations.map(record) : [];
      const paths = new Set(
        [raw.path, raw.file_path, ...locations.map((loc) => loc.path)].filter(
          (x) => x !== undefined,
        ),
      );
      if (paths.size > 1) return denied();
      const [path] = paths;
      if (effect !== "file" || typeof path !== "string" || !path) return denied();
      this.permissions.set(rpcId, { id: m.id, optionId: IdSchema.parse(allow.optionId) });
      this.stream.emit("event", {
        kind: "permission",
        threadId: session,
        turnId: turn,
        effect,
        rpcId,
        itemId: IdSchema.parse(tool.toolCallId),
        requestDigest: digest(p),
        path,
      });
      return;
    }
    if (
      m.method !== "session/update" ||
      !session ||
      !turn ||
      p.sessionId !== session ||
      this.settled
    )
      return;
    const update = record(p.update),
      kind = update.sessionUpdate;
    const ids = { threadId: session, turnId: turn };
    if (kind === "state_update" && update.state === "idle") {
      this.finish(update.status === "failed" ? "failed" : "completed");
      return;
    }
    if (kind === "subagent_spawn" || kind === "subagent_state" || kind === "subagent_step") {
      const event = progress(update);
      if (event.subagentId !== session) this.stream.emit("event", { ...ids, ...event });
      return;
    }
    for (const [name, channel] of channels)
      if (kind === name) {
        const content = update.content ? record(update.content) : {};
        const text = content.text ?? update.text ?? update.output;
        if (typeof text === "string" && text)
          this.stream.emit("event", {
            ...ids,
            kind: "delta",
            channel,
            itemId: IdSchema.parse(update.itemId ?? update.toolCallId ?? channel),
            text,
          });
      }
  }
  async *events(signal: AbortSignal) {
    for await (const [event] of on(this.stream, "event", { signal, close: ["end"] }))
      yield event as HarnessEvent;
  }
  respondPermission(rpcId: string, allow: boolean) {
    const item = this.permissions.get(rpcId);
    if (!item || this.settled) throw Error("unknown approval");
    if (allow && this.native) throw Error("native_approval_unavailable");
    this.permissions.delete(rpcId);
    this.rpc.write({
      id: item.id,
      result: {
        outcome: allow
          ? { outcome: "selected", optionId: item.optionId }
          : { outcome: "cancelled" },
      },
    });
  }
  async cancelSubagent(sessionId: string) {
    if (!this.turn || this.settled || sessionId === this.session) throw Error("wrong subagent");
    this.rpc.write({ method: "session/cancel", params: { sessionId } });
  }
  async cancel() {
    if (!this.session || !this.turn || this.settled) throw Error("no active session");
    this.rpc.write({ method: "session/cancel", params: { sessionId: this.session } });
    return { status: "interrupted", exit: await this.close() };
  }
  close() {
    return this.rpc.close();
  }
}
