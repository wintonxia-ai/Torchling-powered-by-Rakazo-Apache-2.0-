import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, expect, it } from "vitest";
import { drivers } from "./driver.js";

const options = { permissionMode: "read_only", reasoningEffort: "low" } as const;
let work: string;
beforeEach(() => {
  work = mkdtempSync(join(realpathSync.native(tmpdir()), "tool-snapshot-"));
  writeFileSync(join(work, "inventory.txt"), "LOT-652-A 17 units\nLOT-652-B 31 units\n");
});
afterEach(() => rmSync(work, { recursive: true, maxRetries: 3 }));

async function session(
  policy: object = {
    cwd: work,
    approvalPolicy: "never",
    sandbox: { type: "readOnly", networkAccess: false },
  },
  settings: object = { developer_instructions: "trusted", project_doc_max_bytes: 2400 },
) {
  const stdin = new PassThrough(),
    stdout = new PassThrough();
  const exit = once(stdin, "finish").then(() => {
    stdout.end();
    return { code: 0, signal: null };
  });
  let authorized = true;
  const api = drivers.codex.createHarness(
    { stdin, stdout, exit },
    {
      work,
      state: join(work, "state"),
      guard() {
        if (!authorized) throw Error("expired");
      },
    },
  );
  const calls = new Map<string, Record<string, unknown>>();
  const replies = new Map<
    number,
    { success: boolean; contentItems: { type: string; text: string }[] }
  >();
  const respond = (data: object) =>
    stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...data })}\n`);
  const results: Record<string, object> = {
    initialize: {},
    "account/read": { account: {} },
    "model/list": { data: [{ id: "test" }] },
    "config/batchWrite": {
      filePath: join(work, "state", "config.toml"),
      status: "ok",
      overriddenMetadata: null,
    },
    "config/read": { config: settings },
    "thread/start": { thread: { id: "thread" }, model: "test", ...policy },
    "turn/start": { turn: { id: "turn" } },
  };
  let seq = 0;
  function call(overrides: object = {}) {
    const id = ++seq;
    respond({
      id,
      method: "item/tool/call",
      params: {
        threadId: "thread",
        turnId: "turn",
        callId: String(id),
        namespace: null,
        tool: "read_file",
        arguments: { path: "inventory.txt" },
        ...overrides,
      },
    });
    return replies.get(id);
  }
  stdin.on("data", (line) => {
    const msg = JSON.parse(line.toString());
    if (msg.method) {
      calls.set(msg.method, msg.params);
      if (results[msg.method]) respond({ id: msg.id, result: results[msg.method] });
    } else replies.set(msg.id, msg.result);
  });
  await api.probe("test");
  return {
    api,
    calls,
    call,
    revoke() {
      authorized = false;
    },
    finish() {
      respond({
        method: "turn/completed",
        params: { threadId: "thread", turn: { id: "turn", status: "completed" } },
      });
    },
  };
}
it("advertises the three eager functions and returns inventory as app-server inputText", async () => {
  const { api, calls, call } = await session();
  try {
    await api.open(work, "test", options);
    expect(calls.get("initialize")).toMatchObject({ capabilities: { experimentalApi: true } });
    expect(calls.get("thread/start")).toMatchObject({
      cwd: work,
      approvalPolicy: "never",
      sandbox: "read-only",
      config: { "features.shell_tool": false, "features.unified_exec": false },
      dynamicTools: ["list_files", "read_file", "search_text"].map((name) => ({
        type: "function",
        name,
        deferLoading: false,
        inputSchema: { type: "object" },
      })),
    });
    await api.prompt("read", options);
    const reply = call({ supportedResultFormat: "structuredContent" });
    expect(reply).toEqual({
      success: true,
      contentItems: [{ type: "inputText", text: "LOT-652-A 17 units\nLOT-652-B 31 units\n" }],
    });
    const counts = reply?.contentItems[0]?.text
      .trim()
      .split("\n")
      .map((row) => Number(row.split(" ")[1]));
    expect(counts?.reduce((a, b) => a + b, 0)).toBe(48);
    expect(call({ tool: "list_files", arguments: {} })?.contentItems[0]?.text).toBe(
      "inventory.txt",
    );
    expect(
      call({ tool: "search_text", arguments: { query: "lot-652-b" } })?.contentItems[0]?.text,
    ).toContain("inventory.txt:2: LOT-652-B");
  } finally {
    await api.close();
  }
});

it("denies traversal, wrong lineage, replay and requests outside the authorized turn", async () => {
  const { api, call, finish } = await session();
  try {
    await api.open(work, "test", options);
    expect(call()?.success).toBe(false);
    await api.prompt("read", options);
    expect(call({ callId: "first" })?.success).toBe(true);
    for (const override of [
      { callId: "first" },
      { threadId: "foreign" },
      { turnId: "stale" },
      { namespace: "other" },
      { tool: "write_file" },
      { arguments: { path: "../state/auth.json" } },
      { arguments: { path: join(work, "inventory.txt") } },
      { arguments: { path: "inventory.txt", root: work } },
    ]) {
      const result = call(override);
      expect(result?.success).toBe(false);
      expect(JSON.stringify(result)).not.toContain("LOT-652");
    }
    finish();
    expect(call()?.success).toBe(false);
  } finally {
    await api.close();
  }
});

it("rechecks the permit before disclosing text", async () => {
  const { api, call, revoke } = await session();
  try {
    await api.open(work, "test", options);
    await api.prompt("read", options);
    revoke();
    expect(call()?.success).toBe(false);
  } finally {
    await api.close();
  }
});
it("refuses a different root, write profile or network-enabled sandbox", async () => {
  const { api, calls } = await session({
    cwd: work,
    approvalPolicy: "never",
    sandbox: { type: "readOnly", networkAccess: true },
  });
  try {
    await expect(api.open(tmpdir(), "test", options)).rejects.toThrow();
    await expect(
      api.open(work, "test", { ...options, permissionMode: "workspace_write_approved" }),
    ).rejects.toThrow();
    expect(calls.has("thread/start")).toBe(false);
    await expect(api.open(work, "test", options)).rejects.toThrow("unverified snapshot sandbox");
  } finally {
    await api.close();
  }
});

it("withholds local files when a peer omits the sandbox confirmation", async () => {
  const { api, call } = await session({});
  try {
    await api.open(work, "test", options);
    await api.prompt("read", options);
    expect(call()?.success).toBe(false);
  } finally {
    await api.close();
  }
});

it("pins the effective Codex configuration and sends the prefix only on the developer channel", async () => {
  const { api, calls } = await session();
  try {
    await api.open(work, "test", { ...options, developerInstructions: "trusted" });
    expect(calls.get("thread/start")).toMatchObject({
      developerInstructions: "trusted",
      config: { project_doc_max_bytes: 2400 },
      sandbox: "read-only",
      ephemeral: true,
    });
    expect(calls.get("config/read")).toMatchObject({ cwd: work });
    await api.prompt("history and user", options);
    expect(JSON.stringify(calls.get("turn/start"))).not.toContain("trusted");
  } finally {
    await api.close();
  }
});
it.each([
  {},
  { developer_instructions: "wrong", project_doc_max_bytes: 2400 },
  { developer_instructions: "trusted", project_doc_max_bytes: 4096 },
])("stops before a turn if Codex configuration differs", async (settings) => {
  const { api, calls } = await session(undefined, settings);
  await expect(
    api.open(work, "test", { ...options, developerInstructions: "trusted" }),
  ).rejects.toThrow();
  expect(calls.has("turn/start")).toBe(false);
});
it("rejects a signed turn without thread sandbox confirmation", async () => {
  const { api, calls } = await session({});
  await expect(
    api.open(work, "test", { ...options, developerInstructions: "trusted" }),
  ).rejects.toThrow("unverified thread policy");
  expect(calls.has("turn/start")).toBe(false);
});
