import type { Readable, Writable } from "node:stream";
import type { Delta, Progress } from "@rakazo/contracts/node/stream-dlp";
import type { PermissionMode, ReasoningEffort } from "@rakazo/contracts/stage-a";

export type { Delta, Progress };
export type TurnOptions = {
  developerInstructions?: string;
  permissionMode: PermissionMode;
  reasoningEffort: ReasoningEffort;
};

import type { Identity } from "../transport/protocol.js";
import { digest } from "../transport/protocol.js";
export class Sessions {
  private occupied = new Map<string, string>();
  private disabled = new Set<string>();
  suspend(engine: string) {
    this.disabled.add(engine);
  }
  restore(engine: string, verified: boolean) {
    if (!verified) throw Error("unverified rollback");
    this.disabled.delete(engine);
  }
  async append<T>(
    id: string,
    bound: Identity,
    current: Identity,
    write: () => Promise<T>,
    released: () => Promise<boolean>,
  ) {
    if (
      this.disabled.has(current.engine) ||
      digest(bound) !== digest(current) ||
      this.occupied.has(id)
    )
      throw Error("session unavailable");
    this.occupied.set(id, current.engine);
    try {
      return await write();
    } finally {
      if (await released()) this.occupied.delete(id);
    }
  }
}
export type Wire = {
  terminate?(): Promise<void>;
  stdout: Readable;
  stdin: Writable;
  exit: Promise<{ code: number | null; signal: string | null }>;
};
export type HarnessEvent = (
  | Progress
  | Delta
  | { kind: "terminal"; status: string }
  | {
      kind: "permission";
      effect: "file" | "command";
      itemId: string;
      rpcId: string;
      requestDigest: string;
      path?: string;
    }
) & { threadId: string; turnId: string };
export type Harness = {
  probe(model: string, cwd?: string): Promise<{ enabled: boolean }>;
  open(cwd: string, model: string, options?: TurnOptions): Promise<string>;
  prompt(text: string, options?: TurnOptions): Promise<{ threadId: string; turnId: string }>;
  events(signal: AbortSignal): AsyncIterable<HarnessEvent>;
  cancelSubagent?(subagentId: string): Promise<void>;
  respondPermission(id: string, allow: boolean): void;
  cancel(): Promise<{ status: string; exit: unknown }>;
  resume(
    thread: string,
    cwd: string,
    verifiedInactive: boolean,
    options?: TurnOptions,
  ): Promise<string>;
  close(): Promise<unknown>;
};
