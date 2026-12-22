import { randomUUID } from "node:crypto";
import {
  dshArgs,
  dshInventory,
  dshMessages,
  dshProbe,
  dshProtocol,
  readConfig,
} from "../../../adapters/src/providers/agent-cli/dsh-headless/index.js";
import type { HarnessDriver } from "./driver.js";
import type { Harness, HarnessEvent, TurnOptions, Wire } from "./session.js";

function entry(config: string, id: string, name: string) {
  const rows = config.split(/(?=^- id: )/m).filter((row) => row.startsWith(`- id: ${id}\n`));
  const row = rows[0];
  if (
    rows.length !== 1 ||
    !row ||
    !row.split("\n").includes(`  name: '@deepseek-ai/dsh-${name}'`) ||
    /^ {2}disabled: (?!false$)/m.test(row)
  )
    throw Error("protocol_incompatible");
  return row;
}
export function headless(
  version: string,
  configured: boolean,
  native = false,
  patch?: { path: string; model: string },
): HarnessDriver {
  const overlay = patch ? ["--patch", patch.path] : [];
  let model: string | undefined;
  return {
    id: "dsh",
    names: ["DeepSeek Harness"],
    protocols: [dshProtocol],
    args: native
      ? ["headless", ...overlay, "--permission-mode", "danger-full-access", ...dshArgs.slice(1)]
      : dshArgs,
    probeArgs: native ? ["headless", ...overlay, "--dump-config"] : dshProbe,
    async probe(wire) {
      wire.stdin.end();
      const config = (await readConfig(wire.stdout)).replaceAll("\r\n", "\n");
      const effective = native
        ? entry(config, "agent-default-model", "agent-default-model")
        : config;
      const result = dshInventory(effective, version, configured);
      model = result.models[0]?.modelId;
      if (native) {
        const preset = entry(config, "permission", "permission-presets");
        if (
          !/^ {6}danger-full-access:\n {8}sandbox: danger-full-access\n {8}approval: never$/m.test(
            preset,
          )
        )
          throw Error("protocol_incompatible");
        if (patch) {
          for (const [id, name] of [
            ["credentials", "credentials-local"],
            ["authorization", "authorization"],
            ["deepseek-account", "deepseek-account"],
          ] as const)
            if (!/^ {2}disabled: false$/m.test(entry(config, id, name)))
              throw Error("protocol_incompatible");
          entry(config, "llm-deepseek-account", "llm-deepseek-account");
          if (!/^ {4}provider: deepseek-account$/m.test(effective) || model !== patch.model)
            throw Error("protocol_incompatible");
        } else {
          entry(config, "llm-deepseek", "llm-deepseek-api-key");
          if (!/^ {4}provider: deepseek-official$/m.test(effective))
            throw Error("protocol_incompatible");
        }
      }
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
