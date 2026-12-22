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

export function headless(version: string, configured: boolean): HarnessDriver {
  let model: string | undefined;
  return {
    id: "dsh",
    names: ["DeepSeek Harness"],
    protocols: [dshProtocol],
    args: dshArgs,
    probeArgs: dshProbe,
    async probe(wire) {
      wire.stdin.end();
      const result = dshInventory(await readConfig(wire.stdout), version, configured);
      model = result.models[0]?.modelId;
      await wire.exit;
      return result;
    },
    createHarness(wire) {
      return new Headless(wire, model);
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
  ) {}
  async probe(model: string) {
    return { enabled: !!this.model && model === this.model };
  }
  async open(_cwd: string, model: string, options?: TurnOptions) {
    if (
      this.opened ||
      model !== this.model ||
      options?.permissionMode !== "read_only" ||
      options.reasoningEffort !== "default"
    )
      throw Error("wrong DSH profile");
    this.opened = true;
    return this.threadId;
  }
  async prompt(text: string) {
    if (!this.opened || this.started || !text.trim()) throw Error("invalid DSH task");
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
