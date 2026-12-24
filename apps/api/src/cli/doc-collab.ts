import type { BotApi } from "../doc-collab/ai-editor.js";
import type { NativeApi } from "../doc-collab/room.js";
import type { Snapshot } from "../doc-collab/schema.js";
import { createNativeServer, internalPath } from "../doc-collab/server.js";

function setting(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}
function origin(name: string) {
  const value = setting(name);
  const url = new URL(value);
  if (
    url.origin !== value ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    throw new Error(`Invalid ${name}`);
  return value;
}
const base = origin("DOC_COLLAB_API_ORIGIN");
const key = setting("DOC_COLLAB_API_KEY");
const controlKey = setting("DOC_COLLAB_CONTROL_KEY");
if (key.length < 32 || controlKey.length < 32 || controlKey === key)
  throw new Error("Invalid service keys");

async function call<T>(method: keyof NativeApi | keyof BotApi, body: unknown): Promise<T> {
  const response = await fetch(`${base + internalPath}/${method}`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok || !response.body) throw new Error("COLLAB_API_REFUSED");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > (method === "load" ? 12 * 1024 * 1024 : 16384)) {
      await reader.cancel();
      throw new Error("COLLAB_API_LIMIT");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
type WireSnapshot = Omit<Snapshot, "update" | "vector"> & { update: string; vector: string };
function wire({ stateSeq, globalEpoch, update, vector }: Snapshot): WireSnapshot {
  return {
    stateSeq,
    globalEpoch,
    update: Buffer.from(update).toString("base64"),
    vector: Buffer.from(vector).toString("base64"),
  };
}
const bots: BotApi = {
  async suggest(block) {
    const result = await call<{ saved: boolean }>("suggest", { block });
    if (result.saved !== true) throw new Error("SUGGESTION_REFUSED");
  },
  resolveRun: (run) => call("resolveRun", { run }),
  directPolicy: (batch) => call("directPolicy", { batch }),
  async patchPlan(batch) {
    const result = await call<{ allowed: boolean }>("patchPlan", { batch });
    return result.allowed === true;
  },
  async casBot(batch, next) {
    const result = await call<{ stateSeq: number }>("casBot", { batch, next: wire(next) });
    return result.stateSeq;
  },
};
const api: NativeApi = {
  authenticate: (roomId, credential) => call("authenticate", { roomId, credential }),
  verify: (binding) => call("verify", { binding }),
  async load(binding) {
    const { stateSeq, globalEpoch, update, vector } = await call<WireSnapshot>("load", { binding });
    return {
      stateSeq,
      globalEpoch,
      update: Buffer.from(update, "base64"),
      vector: Buffer.from(vector, "base64"),
    };
  },
  async cas(binding, next) {
    const saved = await call<{ stateSeq: number }>("cas", { binding, next: wire(next) });
    return saved.stateSeq;
  },
};
const server = createNativeServer(api, {
  origin: origin("DOC_COLLAB_PUBLIC_ORIGIN"),
  controlKey,
  bots,
});
server.http.once("listening", () => {
  const address = server.http.address();
  if (address && typeof address !== "string")
    process.send?.({ type: "listening", port: address.port });
});
server.http.listen(
  Number(process.env.DOC_COLLAB_PORT ?? "54136"),
  process.env.DOC_COLLAB_BIND ?? "127.0.0.1",
);
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void server.destroy());
