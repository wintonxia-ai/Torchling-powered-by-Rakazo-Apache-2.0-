import { randomBytes, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { decryptText, encryptText } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { dispatchLocalWork, parseOrcaBots, plan, workBody } from "./local-orca-adapter.js";

const run = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFile: Object.assign(vi.fn(), { [Symbol.for("nodejs.util.promisify.custom")]: run }),
}));

const id = randomUUID();
const blank = {
  workId: randomUUID(),
  botId: "bot",
  botName: "助手",
  roles: [],
  title: "甲",
  objective: "乙",
  scope: "丙",
  deliverable: "丁",
  criteria: "戊",
};
const chinese = (n: number) => "测".repeat(n);
const long = {
  ...blank,
  objective: chinese(1400),
  scope: chinese(1400),
  deliverable: chinese(1400),
  criteria: chinese(100),
};
const edge = { ...long, objective: `${chinese(2560)}a` };
const key = { id: "key", spaceId: "space", version: 1, key: randomBytes(32) };
describe.each([true, false])("opened work body (sealed=%s)", (sealed) => {
  it.each([
    { bytes: 3012, order: { ...blank, criteria: chinese(1000) }, ok: true },
    { bytes: 12903, order: long, ok: true },
    { bytes: 16384, order: edge, ok: true },
    { bytes: 16385, order: { ...edge, title: "甲b" }, ok: false },
    { bytes: 12012, order: { ...blank, criteria: chinese(4000) }, ok: true },
    { bytes: 12015, order: { ...blank, criteria: chinese(4001) }, ok: false },
    { bytes: 213, order: { ...blank, title: "a".repeat(201) }, ok: false },
  ])("applies plaintext limits at $bytes B", ({ bytes, order, ok }) => {
    const opened = { ...order },
      stored = { ...order };
    let size = 0,
      raw = 0;
    for (const column of ["title", "objective", "scope", "deliverable", "criteria"] as const) {
      const loc = {
        table: "work_orders",
        owner: JSON.stringify(["org", "space"]),
        rowId: order.workId,
        column,
      };
      const input = order[column];
      stored[column] = sealed ? encryptText(key, loc, input) : input;
      opened[column] = sealed ? decryptText(key, loc, stored[column]) : stored[column];
      size += Buffer.byteLength(opened[column]);
      raw += Buffer.byteLength(stored[column]);
    }
    expect(size).toBe(bytes);
    if (sealed) {
      expect(() => plan(id, stored)).toThrow();
      if (bytes === 3012) expect(stored.criteria.length).toBeGreaterThan(4000);
      if (bytes === 12903) expect(raw).toBeGreaterThan(16384);
    }
    expect(workBody.safeParse(opened).success).toBe(ok);
    if (ok) expect(JSON.parse(plan(id, opened).instruction).order).toEqual(order);
    else expect(() => plan(id, opened)).toThrow();
  });
});

it.each(["fresh", "reused"])(
  "checks expiry and revocation after coordinator preparation (%s)",
  async (mode) => {
    const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), "handoff-")));
    const exe = path.join(root, "orca.exe");
    const repoId = randomUUID(),
      runtimeId = randomUUID(),
      worktreeId = `${repoId}::${root}`;
    const terminal = { handle: `term_${randomUUID()}`, worktreeId, executionHostId: "local" };
    const dispatchId = "ctx_0123456789ab",
      taskId = "task_0123456789ab";
    const target = { name: "成员", agent: "codex", id: randomUUID(), paused: false };
    const harness = {
      ...target,
      hostId: "local",
      revision: 1,
      bindingId: randomUUID(),
      runtimeId,
      boundAt: new Date().toISOString(),
    };
    let nonce = "";
    const grant = {
      harness,
      runtime_id: runtimeId,
      instance_key: `orca-runtime:${runtimeId}`,
      orca_bot_key: `bot:${target.id}`,
      canonical_path: root,
      repo_id: repoId,
      expires_at: new Date(20000).toISOString(),
    };
    const commands: string[] = [],
      files: string[] = [];
    let condition = "valid",
      authorized = true,
      clock = 10000;
    mkdirSync(path.join(root, ".git"));
    writeFileSync(exe, "");
    vi.stubEnv("ORCA_CLI_COMMAND", exe);
    vi.stubEnv("TORCHLING_LOCAL_ORCA_HOST", "1");
    vi.stubEnv("TORCHLING_LOCAL_ORCA_ALLOWED_ROOTS", root);
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    run.mockImplementation(async (_bin: string, cmd: string[]) => {
      const action = cmd[0] === "status" ? "status" : cmd.slice(0, 2).join(" ");
      if (cmd[0] === "--version") return { stdout: "1.2.3" };
      commands.push(action);
      if (action === "terminal create" || action === "terminal list") {
        if (condition === "expired") clock = 20001;
        if (condition === "equal") clock = 20000;
        if (condition === "revoked") authorized = false;
      }
      if (action === "orchestration send") {
        expect(cmd[cmd.indexOf("--to") + 1]).toBe(`bot:${target.id}`);
        nonce = JSON.parse(cmd[cmd.indexOf("--body") + 1]!).nonce;
      }
      const answers: Record<string, unknown> = {
        status: { runtime: { state: "ready", reachable: true, runtimeId, appVersion: "1.2.3" } },
        "repo list": { repos: [{ id: repoId, path: root }] },
        "agent installed": { agents: [{ id: "codex" }] },
        "worktree list": {
          truncated: false,
          worktrees: [{ id: worktreeId, repoId, path: root, hostId: "local" }],
        },
        "terminal list": { terminals: [terminal] },
        "terminal create": { terminal },
        "terminal close": {},
        "bot list": { bots: [target] },
        "orchestration send": {},
        "orchestration inbox": {
          messages: [{ to_handle: terminal.handle, body: JSON.stringify({ nonce, dispatchId }) }],
        },
        "orchestration worker-show": {
          dispatch: {
            id: dispatchId,
            taskId,
            status: "dispatched",
            assigneePaneKey: `structured-agent-session-${randomUUID()}:pane`,
            hostScope: { kind: "local", hostId: "local" },
          },
          worker: {
            dispatchId,
            state: "ready",
            stage: "ready",
            worktreeId,
            startOptions: { agent: "codex" },
          },
          projection: {
            dispatchId,
            taskId,
            outcome: "in_progress",
            provider: { id: "codex" },
            workspace: { id: worktreeId },
            stage: { activity: "working" },
          },
        },
      };
      if (!answers[action]) throw Error(`Unexpected command ${action}`);
      return { stdout: JSON.stringify({ ok: true, result: answers[action] }) };
    });
    function dispatch() {
      const attempt = randomUUID();
      files.push(path.join(root, plan(attempt, blank).name));
      let checks = 0;
      return dispatchLocalWork(grant, attempt, { ...blank, harness }, async () => {
        if (++checks === 2) {
          if (condition === "final-expiry") clock = 20000;
          if (condition === "final-revocation") authorized = false;
          if (condition === "changed-file")
            writeFileSync(path.join(root, plan(attempt, blank).name), "changed");
        }
        return authorized;
      });
    }
    try {
      if (mode === "reused") await dispatch();
      for (const reason of [
        "expired",
        "equal",
        "revoked",
        "final-expiry",
        "final-revocation",
        "changed-file",
        "valid",
      ]) {
        commands.length = 0;
        clock = 10000;
        authorized = true;
        condition = reason;
        if (reason === "valid")
          await expect(dispatch()).resolves.toMatchObject({ kind: "dispatched" });
        else await expect(dispatch()).rejects.toThrow();
        expect(commands).toContain(mode === "fresh" ? "terminal create" : "terminal list");
        expect(commands.filter((x) => x === "orchestration send")).toHaveLength(
          reason === "valid" ? 1 : 0,
        );
        expect(commands.includes("terminal close")).toBe(reason !== "valid" && mode === "fresh");
      }
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      for (const file of files) if (existsSync(file)) unlinkSync(file);
      unlinkSync(exe);
      rmdirSync(path.join(root, ".git"));
      rmdirSync(root);
    }
  },
);
it("preserves local and paired identities without exposing chats", () => {
  const bot = { id: randomUUID(), agent: "dsh", name: "测试", paused: true, chats: ["private"] };
  const remote = { ...bot, server: { on: "east", name: "东区" } };
  const result = parseOrcaBots({ bots: [bot, remote], unreachable: [{ name: "西区" }] });
  expect(result.targets.map((t) => t.hostId)).toEqual(["local", "server:east"]);
  expect(result.unavailable).toEqual(["西区"]);
  expect(result.targets[0]?.paused).toBe(true);
  expect(JSON.stringify(result)).not.toContain("private");
  expect(() => parseOrcaBots({ bots: [bot, bot] })).toThrow();
});
