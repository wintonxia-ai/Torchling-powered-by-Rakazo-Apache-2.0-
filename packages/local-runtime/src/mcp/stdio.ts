import { once } from "node:events";
import { snapshotTools } from "./files.js";
import { tools } from "./readonly.tool-definition.js";

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export function readonlySession(root: string) {
  const call = snapshotTools(root);
  let initialized = false,
    ready = false;
  return (line: string) => {
    let request: unknown;
    try {
      request = JSON.parse(line);
    } catch {
      return { id: null, error: { code: -32700, message: "Parse error" } };
    }
    if (!object(request) || request.jsonrpc !== "2.0" || typeof request.method !== "string")
      return { id: null, error: { code: -32600, message: "Invalid request" } };
    const { id, method, params } = request;
    if (id === undefined) {
      if (method === "notifications/initialized" && initialized) ready = true;
      return;
    }
    if (typeof id !== "string" && !Number.isSafeInteger(id))
      return { id: null, error: { code: -32600, message: "Invalid ID" } };
    if (method === "initialize" && object(params)) {
      initialized = true;
      const version = params.protocolVersion;
      return {
        id,
        result: {
          protocolVersion:
            typeof version === "string" && versions.includes(version) ? version : versions[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "torchling_readonly", version: "1.0.0" },
        },
      };
    }
    if (method === "ping") return { id, result: {} };
    if (!ready) return { id, error: { code: -32600, message: "Initialization required" } };
    if (method === "tools/list") return { id, result: { tools } };
    if (method !== "tools/call")
      return { id, error: { code: -32601, message: "Method not found" } };
    if (
      !object(params) ||
      (params.arguments !== undefined && !object(params.arguments)) ||
      !tools.some((t) => t.name === params.name)
    )
      return { id, error: { code: -32602, message: "Invalid tool or arguments" } };
    try {
      const text = call(params.name, params.arguments ?? {});
      return { id, result: { content: [{ type: "text", text }] } };
    } catch {
      return {
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: "Invalid arguments or unavailable snapshot text." }],
        },
      };
    }
  };
}
export async function serveReadonly(root: string) {
  const handle = readonlySession(root);
  let pending = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop() ?? "";
    if (pending.length > 65536) throw Error("message too large");
    for (const line of lines) {
      if (line.length > 65536) throw Error("message too large");
      const reply = handle(line);
      if (reply && !process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...reply })}\n`))
        await once(process.stdout, "drain");
    }
  }
}
