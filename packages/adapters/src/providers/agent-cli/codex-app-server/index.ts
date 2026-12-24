import { createHash } from "node:crypto";
import { EventEmitter, on, once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

import type { Id, PermissionMode, ReasoningEffort } from "@rakazo/contracts/stage-a";
import { discoverCodexProtocol, IdSchema } from "@rakazo/contracts/stage-a";

type Options = {
  developerInstructions?: string;
  permissionMode: PermissionMode;
  reasoningEffort: ReasoningEffort;
};
export type NativeScope = { mode: "full_access"; cwd: string; model: string; guard(): void };
function safety(options?: Options) {
  if (options?.permissionMode === "full_access") throw Error("native_approval_unavailable");
  if (!options) return { approvalPolicy: "on-request", sandbox: "read-only" };
  if (options.permissionMode !== "read_only") throw Error("write_broker_required");
  return {
    approvalPolicy: "never",
    sandbox: "read-only",
    config: {
      ...(options.developerInstructions !== undefined ? { project_doc_max_bytes: 2400 } : {}),
      "features.shell_tool": false,
      "features.unified_exec": false,
      ...(options.reasoningEffort === "default"
        ? {}
        : { model_reasoning_effort: options.reasoningEffort }),
    },
  };
}
type Wire = {
  stdin: Writable;
  stdout: Readable;
  exit: Promise<{ code: number | null; signal: string | null }>;
};
type Json = Record<string, unknown>;
type SnapshotTools = {
  state?: string;
  inspection?: {
    isolationDigest: string;
    check(): void;
    stage(input: {
      itemId: string;
      rpcId: string;
      requestDigest: string;
      path: string;
      text: string;
    }): void;
    respond(id: string, allow: boolean): void;
  };
  cwd: string;
  definitions: readonly { name: string; description: string; inputSchema: object }[];
  invoke(name: string, args: Json): string;
};
function object(v: unknown): Json {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("invalid RPC response");
  return v as Json;
}
export const serverArgs = ["app-server", "--listen", "stdio://"];
type Feature =
  | { state: "supported"; enabled: true }
  | { state: "unsupported" | "unknown"; enabled: false; reason: string };
export function capabilities(
  installed: boolean,
  login: boolean | null,
  model: boolean | null,
): Feature {
  if (!installed) return { state: "unsupported", enabled: false, reason: "请安装 Codex CLI" };
  if (login !== true)
    return {
      state: login === false ? "unsupported" : "unknown",
      enabled: false,
      reason: "请在本机确认 Codex 登录",
    };
  if (model !== true)
    return {
      state: model === false ? "unsupported" : "unknown",
      enabled: false,
      reason: "请选择已授权的执行模型",
    };
  return { state: "supported", enabled: true };
}
type Signal =
  | {
      kind: "permission";
      rpcId: string;
      effect: "file" | "command";
      threadId: Id;
      turnId: Id;
      itemId: Id;
      requestDigest: string;
    }
  | { kind: "terminal"; threadId: Id; turnId: Id; status: string };
export class AppServer {
  private wire: Wire;
  private snapshot?: SnapshotTools;
  private snapshotVerified = false;
  private activeToolTurn?: string;
  private toolCalls = new Set<string>();
  private next = 0;
  private replies = new Map<
    number,
    { method: string; resolve: (r: Json) => void; reject: (e: Error) => void }
  >();
  private permissions = new Map<string, { id: number | string; turnId: string }>();
  private stream = new EventEmitter();
  private terminal = new Map<string, string>();
  private threadId?: string;
  private turnId?: string;
  private busy = false;
  private ready = false;
  private validatedModel?: string;
  private closed = false;
  constructor(
    wire: Wire,
    snapshot?: SnapshotTools,
    private native?: NativeScope,
  ) {
    if (native && snapshot) throw Error("conflicting native scope");
    this.wire = wire;
    this.snapshot = snapshot;
    const reader = createInterface({ input: wire.stdout });
    reader.on("line", (line) => {
      try {
        this.receive(object(JSON.parse(line)));
      } catch {
        this.fail();
        reader.close();
      }
    });
    reader.on("error", () => this.fail());
    wire.stdin.on("error", () => this.fail());
    wire.exit.then(
      () => this.fail(),
      () => this.fail(),
    );
  }
  private fail() {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    for (const reply of this.replies.values()) reply.reject(Error("server unavailable"));
    this.replies.clear();
    this.permissions.clear();
    this.stream.emit("end");
    this.wire.stdin.end();
  }
  private write(data: Json) {
    if (this.closed) throw Error("server closed");
    this.wire.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...data })}\n`);
  }
  private async rpc(method: string, params: Json) {
    const id = ++this.next;
    const promise = new Promise<Json>((resolve, reject) =>
      this.replies.set(id, { method, resolve, reject }),
    );
    try {
      this.write({ id, method, params });
      return await Promise.race([
        promise,
        once(AbortSignal.timeout(30000), "abort").then(() => {
          throw Error("rpc timeout");
        }),
      ]);
    } finally {
      this.replies.delete(id);
    }
  }
  private callSnapshotTool(p: Json) {
    const snapshot = this.snapshot;
    const { threadId, turnId, callId, tool, namespace } = p;
    try {
      if (
        !snapshot ||
        this.closed ||
        !this.activeToolTurn ||
        threadId !== this.threadId ||
        turnId !== this.activeToolTurn ||
        this.terminal.has(this.activeToolTurn) ||
        (namespace !== null && namespace !== undefined) ||
        typeof callId !== "string" ||
        !callId ||
        this.toolCalls.has(callId) ||
        typeof tool !== "string" ||
        !snapshot.definitions.some((t) => t.name === tool)
      )
        throw Error("unavailable tool");
      this.toolCalls.add(callId);
      const text = snapshot.invoke(tool, object(p.arguments));
      return { success: true, contentItems: [{ type: "inputText", text }] };
    } catch {
      return {
        success: false,
        contentItems: [
          { type: "inputText", text: "Snapshot tool request denied or text unavailable." },
        ],
      };
    }
  }
  private receive(msg: Json) {
    if (!msg.method) {
      const reply = this.replies.get(Number(msg.id));
      if (!reply) return;
      if (msg.error) reply.reject(Error("server rejected request"));
      else {
        const value = object(msg.result ?? {});
        // A tool request can share the stdio chunk containing the turn/start reply.
        if (reply.method === "turn/start" && this.snapshotVerified) {
          this.activeToolTurn = IdSchema.parse(object(value.turn).id);
          this.toolCalls.clear();
        }
        reply.resolve(value);
      }
      this.replies.delete(Number(msg.id));
      return;
    }
    const p = object(msg.params ?? {});
    if (msg.method === "turn/completed") {
      const t = object(p.turn);
      const turnId = IdSchema.parse(t.id),
        threadId = IdSchema.parse(p.threadId);
      if (threadId !== this.threadId) return;
      if (!["completed", "failed", "interrupted"].includes(String(t.status)))
        throw Error("missing terminal");
      this.terminal.set(turnId, String(t.status));
      for (const [key, item] of this.permissions)
        if (item.turnId === turnId) this.permissions.delete(key);
      this.stream.emit("event", { kind: "terminal", threadId, turnId, status: t.status });
      this.stream.emit(`done:${turnId}`, t.status);
      return;
    }
    if (msg.id === undefined) return;
    const id = msg.id;
    if (typeof id !== "string" && !Number.isSafeInteger(id)) throw Error("bad id");
    if (msg.method === "item/tool/call" && this.snapshot) {
      this.write({ id, result: this.callSnapshotTool(p) });
      return;
    }
    const effect =
      msg.method === "item/fileChange/requestApproval"
        ? "file"
        : msg.method === "item/commandExecution/requestApproval"
          ? "command"
          : null;
    if (!effect) {
      this.write({ id, error: { code: -32601, message: "not supported" } });
      return;
    }
    const threadId = IdSchema.parse(p.threadId),
      turnId = IdSchema.parse(p.turnId);
    const rpcId = IdSchema.parse(`${typeof id}:${String(id)}`);
    if (
      this.permissions.has(rpcId) ||
      threadId !== this.threadId ||
      this.terminal.has(turnId) ||
      (!this.busy && turnId !== this.turnId)
    ) {
      this.write({ id, result: { decision: "decline" } });
      return;
    }
    const requestDigest = createHash("sha256").update(JSON.stringify(p)).digest("hex");
    const inspector = this.snapshot?.inspection;
    if (inspector) {
      if (
        effect !== "file" ||
        p.isolationDigest !== inspector.isolationDigest ||
        typeof p.path !== "string" ||
        typeof p.text !== "string" ||
        p.operation !== "replace_file_v1" ||
        turnId !== this.activeToolTurn
      ) {
        this.write({ id, result: { decision: "decline" } });
        return;
      }
      inspector.stage({
        rpcId,
        itemId: IdSchema.parse(p.itemId),
        requestDigest,
        path: p.path,
        text: p.text,
      });
    }
    this.permissions.set(rpcId, { id: id as string | number, turnId });
    this.stream.emit("event", {
      kind: "permission",
      rpcId,
      effect,
      threadId,
      turnId,
      itemId: IdSchema.parse(p.itemId),
      requestDigest,
    });
  }
  private checkScope(cwd: string, options?: Options) {
    if (this.native || options?.permissionMode === "full_access")
      throw Error("native_approval_unavailable");
    if (this.snapshot?.inspection) {
      this.snapshot.inspection.check();
      if (
        !options?.developerInstructions ||
        this.snapshot.cwd !== cwd ||
        !["approve_writes", "workspace_write_approved"].includes(options.permissionMode)
      )
        throw Error("brokered scope missing");
      return;
    }
    if (options && options.permissionMode !== "read_only") throw Error("write_broker_required");
    if (this.snapshot && (options?.permissionMode !== "read_only" || this.snapshot.cwd !== cwd))
      throw Error("snapshot requires read-only scope");
  }
  private checkThread(response: Json, selected: string) {
    if (
      typeof response.model !== "string" ||
      !selected.trim() ||
      response.model !== selected ||
      selected !== this.validatedModel
    ) {
      this.validatedModel = undefined;
      this.fail();
      throw Error("MODEL_MISMATCH 请重新选择已授权的执行模型，线程返回的模型不一致或无法核实");
    }
    if (this.snapshot) {
      const sandbox = response.sandbox === undefined ? undefined : object(response.sandbox);
      const { cwd, approvalPolicy } = response;
      if (
        (cwd !== undefined && cwd !== this.snapshot.cwd) ||
        (approvalPolicy !== undefined && approvalPolicy !== "never") ||
        (sandbox && (sandbox.type !== "readOnly" || sandbox.networkAccess !== false))
      ) {
        this.fail();
        throw Error("unverified snapshot sandbox");
      }
      // Legacy peers may omit policy metadata. Never serve a host read without all three confirmations.
      this.snapshotVerified = cwd === this.snapshot.cwd && approvalPolicy === "never" && !!sandbox;
    }
  }
  // Discovery has its own short-lived stdio process. Never open a thread or start a turn.
  async discover() {
    if (this.closed || this.busy || this.threadId || this.ready)
      throw Error("discovery unavailable");
    this.busy = true;
    let completed = false;
    try {
      const facts = await discoverCodexProtocol(
        (method, params) => this.rpc(method, params),
        () => this.write({ method: "initialized" }),
      );
      completed = true;
      return facts;
    } finally {
      const exit = await this.close();
      if (completed) this.verifyExit(exit);
    }
  }
  private verifyExit(exit: { code: number | null; signal: string | null }) {
    if (exit.code !== 0 || exit.signal) {
      throw Error("unclean discovery exit");
    }
  }
  async probe(model: string) {
    if (this.closed || this.threadId || this.ready || this.busy || !model.trim())
      throw Error("unavailable");
    await this.rpc("initialize", {
      clientInfo: { name: "torchling", version: "1.0.0" },
      ...(this.snapshot
        ? { capabilities: { experimentalApi: true, requestAttestation: false } }
        : {}),
    });
    this.write({ method: "initialized" });
    const account = await this.rpc("account/read", { refreshToken: false });
    if (!account.account) return capabilities(true, false, null);
    const models = await this.rpc("model/list", {});
    this.ready =
      Array.isArray(models.data) && models.data.some((m) => m.id === model || m.model === model);
    this.validatedModel = this.ready ? model : undefined;
    return capabilities(true, true, this.ready);
  }
  // Only the job's disposable CODEX_HOME may receive these settings. A
  // thread/start success by itself does not report effective instructions.
  private async configureSnapshot(cwd: string, instructions: string) {
    const state = this.snapshot?.state;
    if (!state || !instructions.trim() || Buffer.byteLength(instructions) > 3100)
      throw Error("unverified instruction scope");
    const filePath = join(state, "config.toml");
    const receipt = await this.rpc("config/batchWrite", {
      filePath,
      edits: [
        { keyPath: "developer_instructions", value: instructions, mergeStrategy: "replace" },
        { keyPath: "project_doc_max_bytes", value: 2400, mergeStrategy: "replace" },
      ],
    });
    if (
      receipt.status !== "ok" ||
      receipt.filePath !== filePath ||
      receipt.overriddenMetadata != null
    )
      throw Error("instruction settings refused");
    await this.confirmSnapshot(cwd, instructions);
  }
  private async confirmSnapshot(cwd: string, instructions: string) {
    const read = await this.rpc("config/read", { cwd, includeLayers: false });
    const config = object(read.config);
    if (config.developer_instructions !== instructions || config.project_doc_max_bytes !== 2400)
      throw Error("unverified instruction settings");
  }
  async open(cwd: string, model: string, options?: Options) {
    if (!this.ready || this.busy || this.threadId || this.validatedModel !== model)
      throw Error("unavailable");
    this.checkScope(cwd, options);
    this.busy = true;
    try {
      const developerInstructions = options?.developerInstructions;
      if (developerInstructions !== undefined)
        await this.configureSnapshot(cwd, developerInstructions);
      const r = await this.rpc("thread/start", {
        ...(developerInstructions !== undefined ? { developerInstructions } : {}),
        cwd,
        model,
        ...safety(
          this.snapshot?.inspection && options
            ? { ...options, permissionMode: "read_only" }
            : options,
        ),
        ...(this.snapshot?.inspection
          ? {
              torchlingWriteV1: {
                isolationDigest: this.snapshot.inspection.isolationDigest,
                operation: "replace_file_v1",
              },
            }
          : {}),
        ...(this.snapshot
          ? {
              dynamicTools: this.snapshot.definitions.map(({ name, description, inputSchema }) => ({
                type: "function",
                name,
                description,
                inputSchema,
                deferLoading: false,
              })),
            }
          : {}),
        ephemeral: developerInstructions !== undefined,
      });
      this.checkThread(r, model);
      if (this.snapshot?.inspection) {
        const proof = object(r.torchlingWriteV1);
        if (
          proof.isolationDigest !== this.snapshot.inspection.isolationDigest ||
          proof.operation !== "replace_file_v1" ||
          !this.snapshotVerified
        )
          throw Error("unverified write policy");
        this.snapshot.inspection.check();
      }
      if (developerInstructions !== undefined) {
        if (
          !this.snapshotVerified ||
          (r.developerInstructions !== undefined &&
            r.developerInstructions !== developerInstructions) ||
          (r.config !== undefined && object(r.config).project_doc_max_bytes !== 2400)
        )
          throw Error("unverified thread policy");
        await this.confirmSnapshot(cwd, developerInstructions);
      }
      this.threadId = IdSchema.parse(object(r.thread).id);
      return this.threadId;
    } catch (error) {
      this.fail();
      throw error;
    } finally {
      this.busy = false;
    }
  }
  async prompt(text: string, options?: Options) {
    this.snapshot?.inspection?.check();
    if (this.native || options?.permissionMode === "full_access")
      this.checkScope(this.native?.cwd ?? "", options);
    if (
      !this.ready ||
      !this.validatedModel ||
      !this.threadId ||
      this.busy ||
      (this.turnId && !this.terminal.has(this.turnId))
    )
      throw Error("turn occupied");
    this.busy = true;
    try {
      const r = await this.rpc("turn/start", {
        threadId: this.threadId,
        model: this.validatedModel,
        ...(options && options.reasoningEffort !== "default"
          ? { effort: options.reasoningEffort }
          : {}),
        input: [{ type: "text", text, text_elements: [] }],
      });
      this.turnId = IdSchema.parse(object(r.turn).id);
      return { threadId: this.threadId, turnId: this.turnId };
    } catch (e) {
      this.ready = false;
      this.fail();
      throw e;
    } finally {
      this.busy = false;
    }
  }
  async *events(signal: AbortSignal): AsyncGenerator<Signal> {
    if (this.closed) return;
    for await (const [event] of on(this.stream, "event", { signal, close: ["end"] }))
      yield event as Signal;
  }
  respondPermission(rpcId: string, allow: boolean) {
    const pending = this.permissions.get(rpcId);
    if (!pending || pending.turnId !== this.turnId || this.terminal.has(pending.turnId))
      throw Error("unknown approval");
    this.permissions.delete(rpcId);
    const inspector = this.snapshot?.inspection;
    if (inspector) inspector.respond(rpcId, allow);
    this.write({
      id: pending.id,
      result: { decision: allow ? (inspector ? "applied_by_host" : "accept") : "decline" },
    });
  }
  async cancel() {
    this.activeToolTurn = undefined;
    const turnId = this.turnId;
    if (!turnId || !this.threadId) throw Error("no active turn");
    if (!this.terminal.has(turnId))
      await this.rpc("turn/interrupt", { threadId: this.threadId, turnId });
    const status =
      this.terminal.get(turnId) ??
      (await Promise.race([
        new Promise<string>((resolve) => this.stream.once(`done:${turnId}`, resolve)),
        once(AbortSignal.timeout(10000), "abort").then(() => "unknown"),
      ]));
    if (status === "unknown") throw Error("terminal unknown");
    const exit = await this.close();
    return { status, exit };
  }
  async resume(threadId: string, cwd: string, verifiedInactive: boolean, options?: Options) {
    if (
      this.native ||
      this.snapshot?.inspection ||
      options?.permissionMode === "full_access" ||
      options?.developerInstructions !== undefined
    )
      throw Error("native history disabled");
    const model = this.validatedModel;
    this.checkScope(cwd, options);
    if (!this.ready || !model || !verifiedInactive || this.threadId || this.busy)
      throw Error("session occupied");
    const check = (r: Json) => {
      const t = object(r.thread);
      if (
        t.id !== threadId ||
        t.cwd !== cwd ||
        !Array.isArray(t.turns) ||
        t.turns.some((turn) => !["completed", "interrupted", "failed"].includes(turn.status)) ||
        !["idle", "notLoaded"].includes(String(object(t.status).type))
      )
        throw Error("unsettled session");
    };
    this.busy = true;
    try {
      check(await this.rpc("thread/read", { threadId, includeTurns: true }));
      const resumed = await this.rpc("thread/resume", {
        threadId,
        cwd,
        model,
        ...safety(options),
      });
      this.checkThread(resumed, model);
      check(resumed);
      this.threadId = threadId;
      return threadId;
    } finally {
      this.busy = false;
    }
  }
  async close() {
    this.activeToolTurn = undefined;
    this.wire.stdin.end();
    const exit = await Promise.race([
      this.wire.exit,
      once(AbortSignal.timeout(5000), "abort").then(() => null),
    ]);
    if (!exit) throw Error("exit unknown");
    return exit;
  }
}
