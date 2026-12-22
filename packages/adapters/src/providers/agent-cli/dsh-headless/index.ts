import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { IdSchema, RuntimeModelSchema } from "@rakazo/contracts/stage-a";

export const dshProtocol = "dsh-headless-jsonl/v1";
export const dshArgs = ["headless", "--approval-policy", "never", "--json", "-"];
export const dshProbe = ["headless", "--dump-default-config"];
export function dshInventory(text: string, version: string, configured: boolean) {
  const match = /^\s*model:\s*['"]?([a-zA-Z0-9._:/-]+)['"]?\s*$/m.exec(text);
  const model = RuntimeModelSchema.safeParse({
    modelId: match?.[1],
    label: match?.[1],
    supportedReasoningEfforts: ["default"],
    defaultReasoningEffort: "default",
  });
  return {
    protocolVersion: dshProtocol,
    userAgent: version,
    models: model.success ? [model.data] : [],
    loggedIn: configured && /^\s*apiKeyEnv:\s*DEEPSEEK_API_KEY\s*$/m.test(text),
  };
}
export async function readConfig(stdout: Readable) {
  let text = "";
  stdout.setEncoding("utf8");
  for await (const chunk of stdout) {
    text += chunk;
    if (text.length > 2 * 1024 * 1024) throw Error("invalid profile");
  }
  return text;
}
// DSH creates an opaque session for a new task. --session-id only adopts
// an existing session and may not be supplied by the network.
export async function* dshMessages(stdout: Readable, signal: AbortSignal) {
  let session: string | undefined;
  let terminal = false;
  let sent = false;
  const lines = createInterface({ input: stdout, signal });
  try {
    for await (const line of lines) {
      if (signal.aborted || terminal || Buffer.byteLength(line) > 1048576)
        throw Error("invalid DSH frame");
      const item = JSON.parse(line);
      if (item.type === "session") {
        if (session) throw Error("duplicate DSH session");
        session = IdSchema.parse(item.sessionId);
        continue;
      }
      if (
        !session ||
        (item.sessionId !== undefined && item.sessionId !== session) ||
        item.type === "error"
      )
        throw Error("unverified DSH session");
      if (item.type === "text") {
        if (typeof item.text !== "string" || item.truncated) throw Error("invalid DSH message");
        if (item.text) {
          sent = true;
          yield item.text as string;
        }
      } else if (item.type === "final") {
        if (
          item.sessionId !== session ||
          item.reason?.kind !== "completed" ||
          typeof item.text !== "string"
        )
          throw Error("DSH failed");
        terminal = true;
        if (!sent && item.text) yield item.text as string;
      }
    }
    if (!terminal || signal.aborted) throw Error("missing DSH completion");
  } finally {
    lines.close();
  }
}
