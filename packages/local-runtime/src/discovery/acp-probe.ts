import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import type { AgentProbe } from "@rakazo/contracts/stage-a";
import { IdSchema, RuntimeModelSchema } from "@rakazo/contracts/stage-a";
import type { Wire } from "../harness/session.js";

export type Json = Record<string, unknown>;
export function record(value: unknown): Json {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("invalid ACP object");
  return value as Json;
}

export class AcpRpc {
  private sequence = 0;
  private closed = false;
  private pending = new Map<number, { ok: (r: Json) => void; fail: (e: Error) => void }>();
  constructor(
    private wire: Wire,
    private receive: (m: Json) => void,
    private ended: () => void,
  ) {
    const reader = createInterface({ input: wire.stdout });
    const stop = (message = "ACP disconnected") => {
      if (this.closed) return;
      this.closed = true;
      reader.close();
      for (const request of this.pending.values()) request.fail(Error(message));
      this.pending.clear();
      this.ended();
    };
    const disconnect = () => stop();
    wire.stdin.on("error", disconnect);
    wire.exit.then(disconnect, disconnect);
    reader.on("error", disconnect);
    reader.on("line", (line) => {
      try {
        if (Buffer.byteLength(line) > 1048576) throw Error("oversize ACP frame");
        const m = record(JSON.parse(line));
        if (m.jsonrpc !== "2.0") throw Error("invalid ACP version");
        if (typeof m.method === "string") {
          this.receive(m);
          return;
        }
        if (typeof m.id !== "number") throw Error("missing ACP id");
        const pending = this.pending.get(m.id);
        if (!pending) return;
        if (m.error) {
          const code = record(m.error).code;
          pending.fail(
            Error(
              code === -32601
                ? "ACP method unavailable"
                : code === -32000
                  ? "login_required"
                  : "ACP rejected",
            ),
          );
        } else pending.ok(record(m.result));
        this.pending.delete(m.id);
      } catch {
        stop("protocol_incompatible");
      }
    });
  }
  write(frame: Json) {
    if (this.closed) throw Error("ACP disconnected");
    this.wire.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...frame })}\n`);
  }
  async request(method: string, params: Json, timeout = 8000) {
    const id = ++this.sequence;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await new Promise<Json>((ok, fail) => {
        this.pending.set(id, { ok, fail });
        timer = setTimeout(() => fail(Error("ACP deadline")), timeout);
        timer.unref();
        this.write({ id, method, params });
      });
    } finally {
      clearTimeout(timer);
      this.pending.delete(id);
    }
  }
  async close() {
    this.wire.stdin.end();
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.wire.exit,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error("ACP exit unknown")), 3000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function initialize(rpc: AcpRpc, cwd?: string, opened?: (session: Json) => void) {
  const init = await rpc.request(
    "initialize",
    {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "torchling", version: "1.0.0" },
    },
    15000,
  );
  if (init.protocolVersion !== 1 && init.protocolVersion !== 2)
    throw Error("protocol_incompatible");
  // agentInfo is optional in ACP v1. The installed version comes from --version.
  const protocolVersion = "acp-v" + init.protocolVersion;
  const userAgent = IdSchema.safeParse(record(init.agentInfo ?? {}).version).data ?? "";
  const models: AgentProbe["models"] = [];
  if (init.loggedIn === false) return { models, protocolVersion, userAgent, loggedIn: false };
  // list_models is an extension. Never open a session outside the caller's disposable cwd.
  const page = await rpc
    .request("session/list_models", {})
    .catch(async (error) => {
      if (!cwd || !(error instanceof Error) || error.message !== "ACP method unavailable")
        throw error;
      const session = await rpc.request("session/new", { cwd, mcpServers: [] });
      if (session.loggedIn === false) throw Error("login_required");
      if (!IdSchema.safeParse(session.sessionId).success) throw Error("models_unavailable");
      opened?.(session);
      return session;
    })
    .catch((error) => {
      if (error instanceof Error && error.message === "login_required") throw error;
      throw Error(
        error instanceof Error && error.message === "ACP deadline"
          ? "models_timeout"
          : "models_unavailable",
      );
    });
  const nested =
    page.models && typeof page.models === "object" && !Array.isArray(page.models)
      ? record(page.models)
      : undefined;
  if (page.loggedIn === false || nested?.loggedIn === false) throw Error("login_required");
  const rows = nested?.availableModels ?? nested?.models ?? page.availableModels ?? page.models;
  if (!Array.isArray(rows)) throw Error("models_unavailable");
  for (const entry of rows.slice(0, 64)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const model = record(entry);
    const value = RuntimeModelSchema.safeParse({
      modelId: model.modelId ?? model.id,
      label: model.name ?? model.label ?? model.modelId ?? model.id,
      supportedReasoningEfforts: ["default"],
      defaultReasoningEffort: "default",
    });
    if (value.success && !models.some((x) => x.modelId === value.data.modelId))
      models.push(value.data);
  }
  if (rows.length && !models.length) throw Error("models_unavailable");
  return {
    models,
    protocolVersion,
    userAgent,
    loggedIn:
      page.loggedIn === true ||
      nested?.loggedIn === true ||
      init.loggedIn === true ||
      models.length > 0,
  };
}
export async function discoverAcp(wire: Wire, cwd?: string) {
  const rpc = new AcpRpc(
    wire,
    (m) => {
      if (m.id !== undefined)
        rpc.write({ id: m.id, error: { code: -32601, message: "unsupported during discovery" } });
    },
    () => {},
  );
  const result = await initialize(rpc, cwd).catch(async (error) => {
    await rpc.close().catch(() => {});
    throw error;
  });
  const exit = await rpc.close();
  if (exit.code !== 0 || exit.signal) throw Error("unclean ACP probe");
  return result;
}
export async function probeAcp(
  binary: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
) {
  if (/\.(?:cmd|ps1|bat)$/i.test(binary)) throw Error("native ACP executable required");
  const { CODEX_HOME: _codex, ...clean } = env;
  const child = spawn(binary, args, {
    env: clean,
    cwd,
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
    timeout: 35000,
    killSignal: "SIGKILL",
  });
  const exit = once(child, "close").then(([code, signal]) => ({
    code: code as number | null,
    signal: signal as string | null,
  }));
  try {
    return await discoverAcp({ stdin: child.stdin, stdout: child.stdout, exit }, cwd);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    await exit.catch(() => {});
  }
}
