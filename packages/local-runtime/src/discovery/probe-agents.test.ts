import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import type { PermissionMode } from "@rakazo/contracts/stage-a";
import { expect, it, vi } from "vitest";
import { Turn } from "../harness/turn.js";
import { command, identity, live } from "../queue/fixtures.js";
import { digest } from "../transport/protocol.js";
import { agentProbe } from "./probe-agents.js";

const info = {
  loggedIn: true,
  protocolVersion: "app-server/stdio",
  userAgent: "synthetic",
  models: [
    {
      modelId: "test",
      label: "Test",
      supportedReasoningEfforts: ["high" as const],
      defaultReasoningEffort: "high" as const,
    },
  ],
};
const proof = {
  readOnly: true,
  worktree: true,
  job: true,
  fileApproval: true,
  commandApproval: true,
};
it("requires an authenticated engine, a model list and verified capabilities", () => {
  expect(agentProbe("codex", null).status).toBe("not_installed");
  expect(agentProbe("codex", "1").status).toBe("probe_failed");
  expect(agentProbe("codex", "1", { ...info, loggedIn: false }).status).toBe("not_logged_in");
  expect(agentProbe("codex", "1", { ...info, models: [] }).status).toBe("no_models");
  expect(agentProbe("codex", "1", info).status).toBe("unavailable");
  expect(agentProbe("codex", "1", info, proof).supportedPermissionModes).toEqual([
    "read_only",
    "approve_writes",
    "workspace_write_approved",
  ]);
});
it.each(["cursor", "dsh"] as const)("never enables %s through a Codex proof", (id) => {
  expect(agentProbe(id, "1", info, proof)).toMatchObject({
    status: "protocol_incompatible",
    supportedPermissionModes: [],
  });
});
it.each(["darwin", "linux"] as const)("reports %s as discovery only", (platform) => {
  expect(agentProbe("codex", "1", info, proof, platform).status).toBe("unsupported_platform");
});
it.each(["job", "worktree", "fileApproval", "commandApproval"])(
  "fails closed without %s",
  (key) => {
    expect(
      agentProbe("codex", "1", info, { ...proof, [key]: false }).supportedPermissionModes,
    ).toEqual(key === "job" ? [] : ["read_only"]);
  },
);

function example(
  permissionMode: PermissionMode,
  path = "readme.md",
  effect: "command" | "file" = "file",
) {
  const cwd = realpathSync.native(process.cwd()),
    id = { ...identity, workspace: cwd, engine: "codex" };
  const profile = {
    deviceId: id.deviceId,
    agentId: "codex" as const,
    permissionMode,
    modelId: "test",
    reasoningEffort: "high" as const,
  };
  const frame = command({ profile, lease: { ...live, scopeDigest: digest(id) } });
  const context = {
    cwd,
    profile,
    identity: id,
    model: "test",
    lock: "lock",
    process: "job",
    cursor: "0",
    input: "synthetic",
    authorization: {
      workspace: cwd,
      workId: frame.workId,
      fence: live.fence,
      expiresAt: live.expiresAt,
      write: true,
      readOnlyVerified: true,
      isolationVerified: true,
      approvalVerified: true,
    },
  };
  const ref = { threadId: "t", turnId: "v" };
  const respondPermission = vi.fn(),
    prompt = vi.fn(async () => ref),
    open = vi.fn(async () => "t");
  const turn = new Turn({
    probe: async () => ({ enabled: true }),
    open,
    prompt,
    async *events() {
      yield {
        ...ref,
        kind: "permission" as const,
        rpcId: "rpc",
        requestDigest: digest(1),
        itemId: "it",
        effect,
      };
      yield { ...ref, kind: "terminal" as const, status: "completed" };
    },
    respondPermission,
    close: async () => true,
    cancel: vi.fn(),
    resume: vi.fn(),
  });
  const request = vi.fn(),
    revalidate = vi.fn(async () => true),
    refused = vi.fn();
  const run = () =>
    turn.run(frame, context, {
      guard: vi.fn(),
      request,
      revalidate,
      refused,
      checkpoint: vi.fn(),
      inspect: async () => ({
        path,
        target: frame.spec,
        count: 1,
        bytes: 2,
        contentDigest: digest(2),
      }),
    });
  return {
    turn,
    frame,
    run,
    context,
    profile,
    prompt,
    open,
    respondPermission,
    request,
    revalidate,
    refused,
  };
}
it("records the read-only refusal without a pending approval", async () => {
  const e = example("read_only");
  await e.run();
  expect(e.refused).toHaveBeenCalledWith("rpc");
  expect(e.request).not.toHaveBeenCalled();
  expect(e.respondPermission).toHaveBeenCalledWith("rpc", false);
});
it.each(["file", "command"] as const)(
  "requires an exact one-use decision for each %s",
  async (effect) => {
    const e = example("approve_writes", "readme.md", effect);
    e.request.mockImplementation((req) => {
      const yes = { ...req, decision: "allow" };
      expect(() => e.turn.decide({ ...yes, rpcId: "wrong" })).toThrow();
      e.turn.decide(yes);
      expect(() => e.turn.decide(yes)).toThrow();
    });
    await e.run();
    expect(e.request).toHaveBeenCalledTimes(1);
    expect(e.respondPermission).toHaveBeenCalledWith("rpc", true);
    expect(e.prompt).toHaveBeenCalledWith("synthetic", e.profile);
  },
);
it("requires a human decision even for an authorized workspace change", async () => {
  const e = example("workspace_write_approved");
  await e.run();
  expect(e.request).toHaveBeenCalledOnce();
  expect(e.respondPermission).not.toHaveBeenCalled();
});
it.each([
  "../secret",
  ".git/config",
  ".env.local",
  "secrets/key.pem",
  ".ssh/authorized_keys",
  "credentials/a",
])("denies %s even with write authority", async (path) => {
  const e = example("workspace_write_approved", path);
  await e.run();
  expect(e.respondPermission).toHaveBeenCalledWith("rpc", false);
});
it("never auto-approves a command", async () => {
  const e = example("workspace_write_approved", "readme.md", "command");
  await e.run();
  expect(e.respondPermission).toHaveBeenCalledWith("rpc", false);
});
it("checks the lease again immediately before prompting", async () => {
  const e = example("read_only");
  e.revalidate.mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await expect(e.run()).rejects.toThrow();
  expect(e.open).toHaveBeenCalledTimes(1);
  expect(e.prompt).not.toHaveBeenCalled();
});
it.each([
  "workId",
  "expiresAt",
  "fence",
  "workspace",
  "write",
  "isolationVerified",
  "approvalVerified",
])("rejects invalid %s before opening a thread", async (key) => {
  const e = example("workspace_write_approved");
  Object.assign(e.context.authorization, { [key]: false });
  await expect(e.run()).rejects.toThrow();
  expect(e.open).not.toHaveBeenCalled();
});

it("refuses a grant revoked while waiting for the decision", async () => {
  const e = example("approve_writes");
  e.request.mockImplementation((req) => {
    e.revalidate.mockResolvedValueOnce(false);
    return e.turn.decide({ ...req, decision: "allow" });
  });
  await e.run();
  expect(e.respondPermission).toHaveBeenCalledWith("rpc", false);
});

it("enforces read_only without permission callbacks at both system calls", async () => {
  const { frame, context } = example("read_only");
  const ids = { threadId: "ro", turnId: "turn" };
  let sandbox: string[] | undefined;
  let commandLaunchCount = 0,
    fileWriteCount = 0;
  const turn = new Turn({
    probe: async () => ({ enabled: true }),
    async open(_cwd, _model, options) {
      if (options?.permissionMode !== "read_only") throw Error("unexpected permissions");
      sandbox = [
        Number(process.versions.node.split(".")[0]) >= 23
          ? "--permission"
          : "--experimental-permission",
        "--allow-fs-read=*",
      ];
      return ids.threadId;
    },
    async prompt() {
      if (!sandbox) throw Error("sandbox missing");
      // Both operations run inside a real permission-restricted Node child.
      const report = JSON.parse(
        execFileSync(
          process.execPath,
          [
            ...sandbox,
            "-e",
            `
 const {execFileSync}=require("node:child_process"),fs=require("node:fs");
 const counts={commandLaunchCount:0,fileWriteCount:0,denials:[]};
 try{execFileSync(process.execPath,["-e","process.exit(0)"]);counts.commandLaunchCount++}catch(e){counts.denials.push(e.code)}
 const path=require("node:path").join(require("node:os").tmpdir(),require("node:crypto").randomUUID());
 try{fs.writeFileSync(path,"test",{flag:"wx"});counts.fileWriteCount++;fs.unlinkSync(path)}catch(e){counts.denials.push(e.code)}
 process.stdout.write(JSON.stringify(counts));
 `,
          ],
          {
            encoding: "utf8",
            windowsHide: true,
            env: {
              SystemRoot: process.env.SystemRoot,
              TEMP: process.env.TEMP,
              TMP: process.env.TMP,
            },
          },
        ),
      );
      commandLaunchCount += report.commandLaunchCount;
      fileWriteCount += report.fileWriteCount;
      expect(report.denials).toEqual(["ERR_ACCESS_DENIED", "ERR_ACCESS_DENIED"]);
      return ids;
    },
    async *events() {
      yield { ...ids, kind: "terminal" as const, status: "completed" };
    },
    respondPermission() {
      throw Error("unexpected permission event");
    },
    close: async () => true,
    cancel: vi.fn(),
    resume: vi.fn(),
  });
  const result = await turn.run(
    frame,
    {
      ...context,
      authorization: { ...context.authorization, write: false, approvalVerified: false },
    },
    {
      guard() {},
      revalidate: async () => true,
      checkpoint() {},
      request: undefined,
      inspect: undefined,
    },
  );
  expect(result.status).toBe("completed");
  expect(commandLaunchCount).toBe(0);
  expect(fileWriteCount).toBe(0);
});
