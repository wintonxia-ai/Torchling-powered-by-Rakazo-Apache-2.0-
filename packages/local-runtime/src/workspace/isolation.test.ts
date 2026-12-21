import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { collect, stillValid } from "../evidence/collect.js";
import { launchJob } from "../platform/win32/job.js";
import { digest } from "../transport/protocol.js";
import { createAttempt, inside } from "./attempt.js";

const env = { SystemRoot: process.env.SystemRoot };
function repo() {
  const dir = mkdtempSync(join(tmpdir(), "a5b-repo-")),
    root = join(dir, "slots"),
    repository = join(dir, "repo");
  mkdirSync(root);
  mkdirSync(repository);
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repository, windowsHide: true });
  git("init", "-q");
  writeFileSync(join(repository, "title"), "start");
  git("add", "title");
  git("-c", "user.name=test", "-c", "user.email=test@localhost", "commit", "-qm", "base");
  return {
    dir,
    repository,
    root,
    spaceId: "s",
    isolated: true,
    canRead: true,
    canWrite: true,
    canSend: true,
  };
}
it("two independent worktrees retain edits, keep an unknown writer occupied and reject cross-space access", async () => {
  const g = repo();
  const path = join(g.repository, "title");
  writeFileSync(path, "unsaved");
  const start = () => createAttempt(g, "s", g.repository);
  await expect(createAttempt(g, "other", g.repository)).rejects.toThrow();
  await expect(createAttempt({ ...g, isolated: false }, "s", g.repository)).rejects.toThrow();
  const a = await start(),
    b = await start();
  try {
    expect(() => inside(a.workspace, "../outside")).toThrow();
    expect(a.port).not.toBe(b.port);
    expect(a.branch).not.toBe(b.branch);
    expect(a.temp).not.toBe(b.temp);
    expect(a.db).not.toBe(b.db);
    writeFileSync(inside(a.workspace, "title"), "first");
    writeFileSync(inside(b.workspace, "title"), "second");
    expect(await a.release(async () => false)).toBe(false);
    await expect(start()).rejects.toThrow("slots");
    expect(readFileSync(path, "utf8")).toBe("unsaved");
  } finally {
    for (const task of [a, b]) expect(await task.release(async () => true)).toBe(true);
    expect(readFileSync(join(a.workspace, "title"), "utf8")).toBe("first");
    rmSync(g.dir, { recursive: true, force: true });
  }
});
it("measures tests, untracked edits, stale SHA and loopback preview without publishing secrets", async () => {
  const g = repo(),
    a = await createAttempt(g, "s", g.repository);
  const marker = "TEST_ONLY_PRIVATE_709";
  const testFile = "proof.cjs";
  const plan = {
    cwd: a.workspace,
    base: a.base,
    env,
    testFile,
    port: a.port,
    expectedBodyDigest: digest("preview"),
    version: "1",
    events: [marker],
    authorized: true,
    conflict: false,
  };
  a.server.removeAllListeners("connection");
  a.server.on("connection", (socket) =>
    socket.once("data", () =>
      socket.end("HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\npreview"),
    ),
  );
  try {
    writeFileSync(
      join(a.workspace, testFile),
      `require("node:test")("x",()=>console.log("${marker}"))`,
    );
    const ok = await collect(plan);
    expect(ok.state).toBe("passed");
    expect(JSON.stringify(ok)).not.toContain(marker);
    expect((await collect({ ...plan, testFile: null })).state).toBe("unexecuted");
    expect((await collect({ ...plan, base: "other" })).state).toBe("failed");
    expect((await collect({ ...plan, port: 1 })).state).toBe("failed");
    writeFileSync(join(a.workspace, testFile), "throw Error('failed')");
    expect(stillValid(ok, a.workspace)).toBe(false);
    expect((await collect(plan)).state).toBe("failed");
  } finally {
    await a.release(async () => true);
    rmSync(g.dir, { recursive: true, force: true });
  }
});
it("Win32 private job reaps its actual descendants only after timeout", async () => {
  const dir = mkdtempSync(join(tmpdir(), "a5b-job-")),
    host = join(dir, "JobHost.exe");
  const csc = join(
    process.env.SystemRoot ?? "C:/Windows",
    "Microsoft.NET",
    "Framework64",
    "v4.0.30319",
    "csc.exe",
  );
  execFileSync(
    csc,
    [
      "/nologo",
      `/out:${host}`,
      join(process.cwd(), "packages/local-runtime/src/platform/win32/JobHost.cs"),
    ],
    { windowsHide: true },
  );
  const sibling = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
    env,
    windowsHide: true,
  });
  const script = `const c=require("node:child_process").spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{windowsHide:true});require("node:fs").writeFileSync("child",String(c.pid));setInterval(()=>{},1000)`;
  const job = await launchJob(host, process.execPath, ["-e", script], dir, env);
  try {
    await vi.waitFor(() => expect(existsSync(join(dir, "child"))).toBe(true), { timeout: 6000 });
    const descendant = Number(readFileSync(join(dir, "child"), "utf8"));
    expect(await job.stop("not-owner", async () => {}, 1)).toBe("unknown");
    expect(process.kill(descendant, 0)).toBe(true);
    const interrupt = vi.fn(async () => {});
    expect(await job.stop(job.processRef, interrupt, 80)).toBe("exited");
    expect(interrupt).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(() => process.kill(job.pid, 0)).toThrow();
      expect(() => process.kill(descendant, 0)).toThrow();
    });
    expect(sibling.exitCode).toBeNull();
    expect(process.kill(sibling.pid ?? -1, 0)).toBe(true);
  } finally {
    await job.stop(job.processRef, async () => {}, 1);
    const gone = once(sibling, "exit");
    sibling.kill();
    await gone;
    rmSync(dir, { recursive: true, force: true });
  }
});
