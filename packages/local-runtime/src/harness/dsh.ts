import { randomUUID } from "node:crypto";
import {
  dshArgs,
  dshInventory,
  dshMessages,
  dshProbe,
  dshProtocol,
  readConfig,
} from "../../../adapters/src/providers/agent-cli/dsh-headless/index.js";
import { AcpRpc, record } from "../discovery/acp-probe.js";
import type { HarnessDriver } from "./driver.js";
import type { Harness, HarnessEvent, TurnOptions, Wire } from "./session.js";

// DSH advertises the current selection even without a credential. Only a
// second catalog entry from the same provider can corroborate that selection.
export async function dshAccount(wire: Wire, cwd: string, model: string) {
  const rpc = new AcpRpc(
    wire,
    (message) => {
      if (message.id !== undefined)
        rpc.write({ id: message.id, error: { code: -32601, message: "discovery only" } });
    },
    () => {},
  );
  try {
    const init = await rpc.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "torchling", version: "1.0.0" },
    });
    if ((init.protocolVersion !== 1 && init.protocolVersion !== 2) || init.loggedIn === false)
      return false;
    const session = await rpc.request("session/new", { cwd, mcpServers: [] });
    if (!session.sessionId || session.loggedIn === false || !Array.isArray(session.configOptions))
      return false;
    for (const option of session.configOptions.slice(0, 64).map(record)) {
      if (option.id !== "model" || !Array.isArray(option.options)) continue;
      for (const group of option.options.slice(0, 64).map(record)) {
        if (group.group !== "deepseek-official" || !Array.isArray(group.options)) continue;
        const models = new Set<string>();
        for (const choice of group.options.slice(0, 64).map(record)) {
          if (typeof choice.value !== "string") continue;
          const pair = JSON.parse(choice.value);
          if (
            Array.isArray(pair) &&
            pair.length === 2 &&
            pair[0] === group.group &&
            typeof pair[1] === "string"
          )
            models.add(pair[1]);
        }
        return models.size > 1 && models.has(model);
      }
    }
    return false;
  } finally {
    await rpc.close();
  }
}
export function headless(version: string, configured: boolean, native = false): HarnessDriver {
  let model: string | undefined;
  return {
    id: "dsh",
    names: ["DeepSeek Harness"],
    protocols: [dshProtocol],
    args: native
      ? ["headless", "--permission-mode", "danger-full-access", ...dshArgs.slice(1)]
      : dshArgs,
    probeArgs: native ? ["headless", "--dump-config"] : dshProbe,
    async probe(wire) {
      wire.stdin.end();
      const config = await readConfig(wire.stdout);
      if (
        native &&
        !/danger-full-access:\s+sandbox:\s*danger-full-access\s+approval:\s*never/.test(config)
      )
        throw Error("protocol_incompatible");
      const effective = native
        ? config.match(/^- id: agent-default-model\s*[\s\S]*?(?=^- id:|^# ==|$(?![\s\S]))/m)?.[0]
        : config;
      if (!effective) throw Error("protocol_incompatible");
      const result = dshInventory(effective, version, configured);
      if (
        native &&
        (!/provider:\s*deepseek-official\s/.test(effective) ||
          !config.includes("@deepseek-ai/dsh-llm-deepseek-api-key"))
      )
        throw Error("protocol_incompatible");
      model = result.models[0]?.modelId;
      await wire.exit;
      return result;
    },
    createHarness(wire, scope) {
      return new Headless(wire, model, native && scope?.native ? scope : undefined);
    },
  };
}
export class Headless implements Harness {
  private threadId = randomUUID();
  private turnId = randomUUID();
  private opened = false;
  private started = false;
  constructor(
    private wire: Wire,
    private model?: string,
    private native?: { work: string; guard(): void; native?: { model: string } },
  ) {}
  async probe(model: string) {
    return { enabled: !!this.model && model === this.model };
  }
  async open(_cwd: string, model: string, options?: TurnOptions) {
    if (
      this.opened ||
      model !== this.model ||
      options?.permissionMode !== (this.native ? "full_access" : "read_only") ||
      (this.native && (this.native.work !== _cwd || this.native.native?.model !== model)) ||
      options.reasoningEffort !== "default"
    )
      throw Error("wrong DSH profile");
    this.opened = true;
    return this.threadId;
  }
  async prompt(text: string) {
    if (!this.opened || this.started || !text.trim()) throw Error("invalid DSH task");
    this.native?.guard();
    this.started = true;
    this.wire.stdin.end(text, "utf8");
    return { threadId: this.threadId, turnId: this.turnId };
  }
  async *events(signal: AbortSignal): AsyncIterable<HarnessEvent> {
    const ids = { threadId: this.threadId, turnId: this.turnId };
    for await (const text of dshMessages(this.wire.stdout, signal)) {
      if (!this.started) throw Error("premature DSH output");
      yield { ...ids, kind: "delta", channel: "message", itemId: "answer", text };
    }
    const exit = await this.wire.exit;
    if (!this.started || exit.signal || exit.code !== 0) throw Error("unclean DSH exit");
    yield { ...ids, kind: "terminal", status: "completed" };
  }
  respondPermission(): never {
    throw Error("read-only");
  }
  async resume(): Promise<never> {
    throw Error("new proof required");
  }
  async cancel() {
    if (!this.wire.terminate) throw Error("job control unavailable");
    await this.wire.terminate();
    return { status: "interrupted", exit: await this.wire.exit };
  }
  close() {
    return this.wire.exit;
  }
}
