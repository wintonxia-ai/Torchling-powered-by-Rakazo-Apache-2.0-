import type { SubagentProgress } from "@rakazo/contracts/stage-a";
import {
  OutputStream,
  publicProgress,
  redactOutput,
} from "../../../../../packages/local-runtime/src/harness/stream-dlp.js";

export { publicProgress };

// This instance belongs to one validated listener, never to a socket or a device.
// Updates aren't durable wire frames. Only these filtered changes enter thread history.
export class ReplyDlp {
  private readonly messages = new Map<string, string>();
  private readonly stream: OutputStream;
  private lastItem?: string;

  constructor(push: (delta: string) => void) {
    this.stream = new OutputStream((id, safe) => {
      this.messages.set(id, (this.messages.get(id) ?? "") + safe);
      // A live transcript also needs a boundary when two items interleave.
      const separator = this.lastItem !== undefined && this.lastItem !== id ? "\n\n" : "";
      this.lastItem = id;
      push(separator + safe);
    });
  }

  accept(itemId: string, text: string) {
    this.stream.push({ itemId, text, channel: "message" });
    if (!this.messages.has(itemId)) this.messages.set(itemId, "");
  }

  finish() {
    this.stream.finish();
    return redactOutput([...this.messages.values()].join("\n\n"));
  }
}

export function publicNode(node: SubagentProgress): SubagentProgress {
  return {
    ...node,
    task: redactOutput(node.task),
    name: redactOutput(node.name),
    summary: node.summary && redactOutput(node.summary),
    error: node.error && "[redacted:error]",
    steps: node.steps.map((step) => ({
      ...step,
      category: redactOutput(step.category),
      detail: redactOutput(step.detail),
    })),
  };
}
