import { realpathSync } from "node:fs";
import { PassThrough } from "node:stream";
import type { HarnessTarget } from "@rakazo/contracts/stage-a";
import { DeviceFrameSchema } from "@rakazo/contracts/stage-a";
import { expect, it, vi } from "vitest";
import { discoverAcp, probeAcp } from "../discovery/acp-probe.js";
import { agentProbe, diagnosis } from "../discovery/probe-agents.js";
import { command, header, identity, live } from "../queue/fixtures.js";
import type { Frame } from "../transport/protocol.js";
import { digest } from "../transport/protocol.js";
import { AcpDriver } from "./acp-driver.js";
import { appServer } from "./app-server.js";
import type { Harness, Wire } from "./session.js";
import { Turn } from "./turn.js";

function stdio() {
  const stdin = new PassThrough(),
    stdout = new PassThrough();
  const exit = new Promise<{ code: number; signal: null }>((done) =>
    stdin.on("finish", () => done({ code: 0, signal: null })),
  );
  const send = (frame: object) => stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...frame })}\n`);
  const calls: Record<string, unknown>[] = [];
  const wire: Wire = { stdin, stdout, exit };
  return {
    wire,
    send,
    calls,
    listen(fn: (method: string, id: number) => void) {
      stdin.on("data", (line) => {
        const m = JSON.parse(String(line));
        calls.push(m);
        if (m.method) queueMicrotask(() => fn(m.method, m.id));
      });
    },
  };
}
function acp(protocolVersion = 1, loggedIn = true) {
  const s = stdio();
  let pending = 0;
  s.listen((method, id) => {
    const results: Record<string, object> = {
      initialize: { protocolVersion, agentInfo: { version: "1.2.3" }, loggedIn },
      "session/list_models": { models: [{ modelId: "test" }] },
      "session/new": { sessionId: "main", models: { currentModelId: "test" } },
    };
    if (method === "session/prompt") pending = id;
    if (results[method]) s.send({ id, result: results[method] });
  });
  return {
    ...s,
    finish: () => s.send({ id: pending, result: { stopReason: "end_turn" } }),
    update: (sessionUpdate: string, data: object, sessionId = "main") =>
      s.send({
        method: "session/update",
        params: { sessionId, update: { sessionUpdate, ...data } },
      }),
  };
}
function task(
  api: Harness,
  agentId: HarnessTarget["agentId"],
  permissionMode: HarnessTarget["permissionMode"] = "read_only",
) {
  const cwd = realpathSync.native(process.cwd());
  const who = { ...identity, engine: agentId, workspace: cwd };
  const profile: HarnessTarget = {
    deviceId: identity.deviceId,
    agentId,
    permissionMode,
    reasoningEffort: "default",
    modelId: "test",
  };
  const frame = command({ profile, lease: { ...live, scopeDigest: digest(who) } });
  const turn = new Turn(api);
  const request = vi.fn<(answer: Frame<"approval">) => void>(),
    progress = vi.fn(),
    checkpoint = vi.fn();
  const run = turn.run(
    frame,
    {
      cwd,
      identity: who,
      input: "task",
      profile,
      model: "test",
      lock: "lock",
      process: "proc",
      cursor: "0",
      authorization: {
        workspace: cwd,
        workId: frame.workId,
        fence: live.fence,
        expiresAt: live.expiresAt,
        write: true,
        isolationVerified: true,
        readOnlyVerified: true,
        approvalVerified: true,
      },
    },
    {
      guard() {},
      request,
      progress,
      checkpoint,
      revalidate: async () => true,
      inspect: async (item) => ({
        path: item,
        target: frame.spec,
        count: 1,
        bytes: 1,
        contentDigest: digest(item),
      }),
    },
  );
  return { turn, run, frame, request, progress, checkpoint };
}
it("reads ACP facts without opening a session, and requires a separate job proof", async () => {
  const fixture = acp();
  const info = await discoverAcp(fixture.wire);
  expect(fixture.calls.map((m) => m.method)).toEqual(["initialize", "session/list_models"]);
  const proof = {
    readOnly: true,
    job: true,
    worktree: true,
    fileApproval: false,
    commandApproval: false,
  };
  expect(agentProbe("gemini_cli", "1", info, proof).supportedPermissionModes).toEqual([
    "read_only",
  ]);
  expect(agentProbe("claude_code", "1", info, { ...proof, job: false }).status).toBe("unavailable");
  expect(agentProbe("claude_code", "1", await discoverAcp(acp(1, false).wire)).status).toBe(
    "not_logged_in",
  );
  await expect(discoverAcp(acp(99).wire)).rejects.toThrow("protocol_incompatible");
  await expect(probeAcp("unsafe & shim.cmd", [], {}, process.cwd())).rejects.toThrow("native ACP");
});
it("distinguishes a missing ACP inventory from an authenticated empty list", async () => {
  function peer(result: object) {
    const s = stdio();
    s.listen((method, id) =>
      s.send({
        id,
        result: method === "initialize" ? { protocolVersion: 1, loggedIn: true } : result,
      }),
    );
    return s.wire;
  }
  await expect(discoverAcp(peer({}))).rejects.toThrow("models_unavailable");
  await expect(discoverAcp(peer({ models: [{ modelId: "bad id" }] }))).rejects.toThrow(
    "models_unavailable",
  );
  const empty = await discoverAcp(peer({ models: { availableModels: [] } }));
  expect(diagnosis(agentProbe("cursor", "1.2.3", empty))).toMatchObject({
    phase: "models",
    modelCount: 0,
    reasonCode: "no_models",
  });
  expect(diagnosis(agentProbe("cursor", "1.2.3"), "models_unavailable")).toMatchObject({
    phase: "models",
    modelCount: null,
    reasonCode: "models_unavailable",
  });
});
it("accepts an absent ACP agentInfo and never sends a Codex notification to ACP", async () => {
  const s = stdio();
  s.listen((method, id) => {
    if (method === "initialize") s.send({ id, result: { protocolVersion: 1, authMethods: [] } });
    if (method === "session/list_models") s.send({ id, error: { code: -32601 } });
    if (method === "session/new")
      s.send({ id, result: { sessionId: "s", models: [{ id: "test" }] } });
  });
  const info = await discoverAcp(s.wire, process.cwd());
  expect(info.userAgent).toBe("");
  expect(info.models.map((m) => m.modelId)).toEqual(["test"]);
  expect(s.calls.map((m) => m.method)).toEqual([
    "initialize",
    "session/list_models",
    "session/new",
  ]);
  expect(s.calls[2]?.params).toEqual({ cwd: process.cwd(), mcpServers: [] });
});
it("redacts the ACP authentication error when session discovery needs a login", async () => {
  const s = stdio();
  s.listen((method, id) => {
    if (method === "initialize")
      s.send({ id, result: { protocolVersion: 1, agentInfo: { version: "1.2.3" } } });
    else
      s.send({
        id,
        error: {
          code: method === "session/list_models" ? -32601 : -32000,
          message: "private diagnostic",
        },
      });
  });
  await expect(discoverAcp(s.wire, process.cwd())).rejects.toThrow(/^login_required$/);
  expect(s.calls.map((m) => m.method)).toEqual([
    "initialize",
    "session/list_models",
    "session/new",
  ]);
});
it("preserves ordered Codex deltas and ignores repeated item/turn summaries", async () => {
  const s = stdio();
  s.listen((method, id) => {
    const item = { id: "m", type: "agentMessage", text: "hello" };
    const results: Record<string, object> = {
      initialize: {},
      "account/read": { account: {} },
      "model/list": { data: [{ id: "test" }] },
      "thread/start": { model: "test", thread: { id: "t" } },
      "turn/start": { turn: { id: "v" } },
    };
    if (results[method]) s.send({ id, result: results[method] });
    if (method === "turn/start") {
      const ids = { threadId: "t", turnId: "v" };
      for (const [method, delta] of [
        ["item/agentMessage/delta", "hel"],
        ["item/reasoning/summaryTextDelta", "private"],
        ["item/commandExecution/outputDelta", "log"],
        ["item/agentMessage/delta", "lo"],
      ])
        s.send({ method, params: { ...ids, itemId: "m", delta } });
      s.send({ method: "item/completed", params: { ...ids, item } });
      s.send({
        method: "turn/completed",
        params: { threadId: "t", turn: { id: "v", status: "completed", items: [item] } },
      });
    }
  });
  await expect(task(appServer(s.wire), "codex").run).resolves.toMatchObject({
    status: "completed",
    text: "hello",
    reasoning: "private",
    commandOutput: "log",
  });
});
it("cancels only the running child in this turn, and keeps the stream and siblings alive", async () => {
  const s = acp(),
    t = task(new AcpDriver(s.wire), "gemini_cli");
  await vi.waitFor(() => expect(t.checkpoint).toHaveBeenCalled());
  for (const subagentId of ["alpha", "beta", "gamma"])
    s.update("subagent_spawn", { name: subagentId, subagentId, task: "work", canCancel: true });
  s.update("subagent_step", {
    subagentId: "alpha",
    stepId: "1",
    category: "read",
    detail: "readme",
    status: "running",
  });
  await vi.waitFor(() => expect(t.progress).toHaveBeenCalledTimes(4));
  const cancel: Frame<"cancel_subagent"> = {
    ...header,
    kind: "cancel_subagent",
    commandId: t.frame.commandId,
    lease: t.frame.lease,
    subagentId: "beta",
  };
  expect(DeviceFrameSchema.safeParse(cancel).success).toBe(false);
  await expect(t.turn.cancelSubagent({ ...cancel, runId: "other" })).rejects.toThrow();
  await expect(t.turn.cancelSubagent({ ...cancel, subagentId: "main" })).rejects.toThrow();
  await t.turn.cancelSubagent(cancel);
  await expect(t.turn.cancelSubagent(cancel)).rejects.toThrow();
  expect(s.calls.filter((m) => m.method === "session/cancel")).toEqual([
    expect.objectContaining({ params: { sessionId: "beta" } }),
  ]);
  for (const subagentId of ["alpha", "beta", "gamma"])
    s.update("subagent_state", {
      subagentId,
      status: subagentId === "beta" ? "stopped" : "completed",
      canCancel: false,
    });
  s.update("agent_message_chunk", { text: "wrong" }, "sibling");
  s.update("agent_message_chunk", { content: { text: "done" } });
  s.update("agent_thought_chunk", { text: "private" });
  s.update("terminal_output_chunk", { output: "log" });
  s.finish();
  await expect(t.run).resolves.toMatchObject({
    text: "done",
    status: "completed",
    reasoning: "private",
    commandOutput: "log",
  });
  expect(t.progress).toHaveBeenCalledTimes(7);
});
it("redacts all three final Turn channels after joining split deltas", async () => {
  const s = acp(),
    t = task(new AcpDriver(s.wire), "claude_code");
  await vi.waitFor(() => expect(t.checkpoint).toHaveBeenCalled());
  s.update("agent_message_chunk", { text: "reply: Bea" });
  s.update("agent_thought_chunk", { text: "note: demo@" });
  s.update("terminal_output_chunk", { output: "trace: <thi" });
  s.update("agent_message_chunk", { text: "rer example" });
  s.update("agent_thought_chunk", { text: "example.invalid" });
  s.update("terminal_output_chunk", { output: "nk>hidden" });
  s.finish();
  await expect(t.run).resolves.toMatchObject({
    text: "reply: [redacted:credential]",
    reasoning: "note: [redacted:identity]",
    commandOutput: "trace: [redacted:private]",
  });
});
it("blocks sensitive ACP paths and requires an exact, single-use human approval", async () => {
  const s = acp(),
    t = task(new AcpDriver(s.wire), "claude_code", "approve_writes");
  await vi.waitFor(() => expect(t.checkpoint).toHaveBeenCalled());
  const permission = (id: number, path: string) =>
    s.send({
      id,
      method: "session/request_permission",
      params: {
        sessionId: "main",
        toolCall: { kind: "edit", toolCallId: path, rawInput: { path } },
        options: [{ kind: "allow_once", optionId: "yes" }],
      },
    });
  s.send({
    id: 19,
    method: "session/request_permission",
    params: {
      sessionId: "main",
      toolCall: {
        kind: "execute",
        toolCallId: "review.txt",
        rawInput: { path: "review.txt", command: "unverified" },
      },
      options: [{ kind: "allow_once", optionId: "yes" }],
    },
  });
  permission(20, ".env.local");
  permission(21, ".ssh/config");
  permission(22, "review.txt");
  await vi.waitFor(() => expect(t.request).toHaveBeenCalledOnce());
  expect(s.calls.filter((x) => x.result)).toEqual(
    [19, 20, 21].map((id) =>
      expect.objectContaining({ id, result: { outcome: { outcome: "cancelled" } } }),
    ),
  );
  const answer = { ...t.request.mock.calls[0]![0], decision: "allow" as const };
  for (const field of ["approvalId", "runId", "commandId", "rpcId", "connectionId", "deviceId"]) {
    expect(() => t.turn.decide({ ...answer, [field]: "other" })).toThrow("approval conflict");
  }
  for (const field of ["scopeDigest", "fence", "bindingId"])
    expect(() =>
      t.turn.decide({ ...answer, lease: { ...answer.lease, [field]: "other" } }),
    ).toThrow("approval conflict");
  expect(() => t.turn.decide({ ...answer, effect: { ...answer.effect, bytes: 999 } })).toThrow(
    "approval conflict",
  );
  await t.turn.decide(answer);
  expect(() => t.turn.decide(answer)).toThrow("approval conflict");
  expect(s.calls.at(-1)).toMatchObject({
    id: 22,
    result: { outcome: { outcome: "selected", optionId: "yes" } },
  });
  s.finish();
  await t.run;
});

it("interrupts only a correlated Codex child, without mixing child text into the reply", async () => {
  const s = stdio();
  s.listen((method, id) => {
    const results: Record<string, object> = {
      initialize: {},
      "account/read": { account: {} },
      "model/list": { data: [{ id: "test" }] },
      "thread/start": { model: "test", thread: { id: "root" } },
      "turn/start": { turn: { id: "main" } },
    };
    if (results[method]) s.send({ id, result: results[method] });
  });
  const t = task(appServer(s.wire), "codex");
  await vi.waitFor(() => expect(t.checkpoint).toHaveBeenCalled());
  const ids = { threadId: "root", turnId: "main" };
  s.send({
    method: "item/completed",
    params: {
      ...ids,
      item: {
        id: "spawn",
        type: "collabAgentToolCall",
        tool: "spawnAgent",
        senderThreadId: "root",
        receiverThreadIds: ["left", "right"],
        agentsStates: {},
      },
    },
  });
  for (const threadId of ["left", "right", "foreign"]) {
    s.send({ method: "turn/started", params: { threadId, turn: { id: "child" } } });
    s.send({
      method: "item/agentMessage/delta",
      params: { threadId, turnId: "child", itemId: "secret", delta: "private" },
    });
  }
  s.send({
    method: "item/started",
    params: { threadId: "right", turnId: "child", item: { type: "commandExecution", id: "task" } },
  });
  await vi.waitFor(() => expect(t.progress).toHaveBeenCalledTimes(5));
  const cancel: Frame<"cancel_subagent"> = {
    ...header,
    kind: "cancel_subagent",
    commandId: t.frame.commandId,
    lease: t.frame.lease,
    subagentId: "right",
  };
  await expect(t.turn.cancelSubagent({ ...cancel, subagentId: "foreign" })).rejects.toThrow();
  await t.turn.cancelSubagent(cancel);
  expect(s.calls.filter((m) => m.method === "turn/interrupt")).toEqual([
    expect.objectContaining({ params: { threadId: "right", turnId: "child" } }),
  ]);
  s.send({
    method: "turn/completed",
    params: { threadId: "right", turn: { id: "child", status: "interrupted" } },
  });
  s.send({
    method: "item/agentMessage/delta",
    params: { ...ids, itemId: "answer", delta: "answer" },
  });
  s.send({
    method: "turn/completed",
    params: { threadId: "root", turn: { id: "main", status: "completed" } },
  });
  await expect(t.run).resolves.toMatchObject({ text: "answer", status: "completed" });
  expect(t.progress).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "subagent_state", subagentId: "right", status: "stopped" }),
  );
});

it("isolates disposable ACP discovery and never opens a fallback session on the execution wire", async () => {
  function fixture() {
    const s = stdio();
    s.listen((method, id) => {
      if (method === "initialize")
        s.send({ id, result: { protocolVersion: 1, agentInfo: { version: "1.0.0" } } });
      if (method === "session/list_models")
        s.send({ id, error: { code: -32601, message: "not implemented" } });
      if (method === "session/new")
        s.send({
          id,
          result: {
            sessionId: "scoped",
            models: {
              currentModelId: "test",
              availableModels: [{ modelId: "test", name: "Test" }],
            },
          },
        });
    });
    return s;
  }
  const plain = fixture();
  await expect(discoverAcp(plain.wire)).rejects.toThrow();
  expect(plain.calls).toHaveLength(2);
  const isolated = fixture();
  expect((await discoverAcp(isolated.wire, "sandbox")).models).toHaveLength(1);
  expect(isolated.wire.stdin.writableEnded).toBe(true);
  const execution = fixture();
  const api = new AcpDriver(execution.wire);
  await expect(api.probe("test", "sandbox")).rejects.toThrow("models_unavailable");
  await expect(
    api.open("sandbox", "test", { reasoningEffort: "default", permissionMode: "read_only" }),
  ).rejects.toThrow();
  expect(execution.calls.some((c) => c.method === "session/new")).toBe(false);
  await api.close();
});
it("uses the Cursor list extension and preserves model values without starting a session", async () => {
  const s = stdio();
  s.listen((method, id) => {
    if (method === "initialize")
      s.send({ id, result: { protocolVersion: 1, authMethods: [{ id: "cursor_login" }] } });
    if (method === "cursor/list_available_models")
      s.send({
        id,
        result: {
          models: [
            { value: "base", name: "Base", configOptions: [] },
            { value: "base", name: "duplicate" },
            { value: "bad id" },
          ],
        },
      });
  });
  const info = await discoverAcp(s.wire, "sandbox", true);
  expect(info.models.map((m) => m.modelId)).toEqual(["base"]);
  expect(s.calls.map((m) => m.method)).toEqual(["initialize", "cursor/list_available_models"]);
  expect(s.calls[0]?.params).toMatchObject({
    clientCapabilities: { _meta: { parameterizedModelPicker: true } },
  });
});
it("accepts grouped ACP model options only and ignores mode and reasoning selectors", async () => {
  const s = stdio();
  s.listen((method, id) => {
    if (method === "initialize") s.send({ id, result: { protocolVersion: 1 } });
    if (method === "cursor/list_available_models") s.send({ id, error: { code: -32601 } });
    if (method === "session/new")
      s.send({
        id,
        result: {
          sessionId: "s",
          configOptions: [
            { type: "select", id: "mode", options: [{ value: "private-mode" }] },
            { type: "select", category: "model_config", id: "level", options: [{ value: "high" }] },
            {
              type: "select",
              category: "model",
              id: "model",
              options: [
                { group: "a", options: [{ value: "one", name: "First" }] },
                { value: "two" },
              ],
            },
          ],
        },
      });
  });
  expect((await discoverAcp(s.wire, "sandbox", true)).models.map((m) => m.modelId)).toEqual([
    "one",
    "two",
  ]);
});
it("reaps Cursor only after a valid inventory when it ignores stdin EOF", async () => {
  const stdin = new PassThrough(),
    stdout = new PassThrough();
  let finish: () => void = () => {};
  const exit = new Promise<{ code: number; signal: null }>((resolve) => {
    finish = () => resolve({ code: 124, signal: null });
  });
  const terminate = vi.fn(async () => finish());
  stdin.on("data", (line) => {
    const { id, method } = JSON.parse(String(line));
    const result = method === "initialize" ? { protocolVersion: 1 } : { models: [{ value: "ok" }] };
    queueMicrotask(() => stdout.write(JSON.stringify({ id, jsonrpc: "2.0", result }) + "\n"));
  });
  const info = await discoverAcp({ stdin, stdout, exit, terminate }, "workspace", true);
  expect(terminate).toHaveBeenCalledTimes(1);
  expect(info.models.map((model) => model.modelId)).toEqual(["ok"]);
});

it.each(["xiaomi", "cursor", "dsh"] as const)(
  "does not treat %s ACP text as an instruction channel",
  async (id) => {
    const s = acp();
    const api = new AcpDriver(s.wire, id === "cursor");
    await expect(
      api.open("work", "test", {
        permissionMode: "read_only",
        reasoningEffort: "default",
        developerInstructions: "trusted",
      }),
    ).rejects.toThrow("harness_channel_unavailable");
    expect(s.calls).toEqual([]);
    await api.close();
  },
);
