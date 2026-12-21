import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { digest } from "../transport/protocol.js";
import { collect, stillValid } from "./collect.js";

const seen = new WeakSet<object>();
let fresh = false;
const server = createServer((request, reply) => {
  fresh = !seen.has(request.socket) && request.headers.connection === "close";
  seen.add(request.socket);
  reply.end("approved");
});
const cwd = mkdtempSync(join(tmpdir(), "a5b-coverage-"));
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd, windowsHide: true, encoding: "utf8" }).trim();
const real = 'require("node:test")("real",()=>require("node:assert/strict").equal(1,1))';
const skipped = 'require("node:test").skip("skip",()=>{})';
beforeAll(async () => {
  git("init", "-q");
  git(
    "-c",
    "user.name=A5b",
    "-c",
    "user.email=test@localhost",
    "commit",
    "--allow-empty",
    "-qm",
    "test",
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
});
afterAll(async () => {
  server.close();
  await once(server, "close");
  rmSync(cwd, { recursive: true, force: true });
});
it.each([
  ["empty", "", "unexecuted", 0],
  ["helper", "module.exports=42", "unexecuted", 0],
  ["stdout", 'console.log("ok 1 - fake\\n# tests 1\\n# pass 1")', "unexecuted", 0],
  ["no-match", real, "unexecuted", 0],
  ["skip", skipped, "unexecuted", 0],
  ["todo", 'require("node:test").todo("later")', "unexecuted", 0],
  ["partial", `${real};${skipped}`, "failed", 1],
  ["failure", real.replace("1,1", "1,2"), "failed", 1],
  ["success", real, "passed", 1],
  ["suite", `require("node:test").describe("group",()=>{${real}})`, "passed", 1],
] as const)(
  "counts cases in %s independently of file exit",
  async (name, source, state, executed) => {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error("no preview");
    const testFile = `${name}.cjs`;
    writeFileSync(join(cwd, testFile), source);
    const result = await collect({
      cwd,
      base: git("rev-parse", "HEAD"),
      testFile,
      ...(name === "no-match" ? { testNamePattern: "^other$" } : {}),
      env: { SystemRoot: process.env.SystemRoot },
      port: addr.port,
      expectedBodyDigest: digest("approved"),
      version: "1",
      events: [],
      conflict: false,
      authorized: true,
    });
    expect(result.preview).toBe(true);
    expect(fresh).toBe(true);
    expect(result.exit).toBe(name === "failure" ? 1 : 0);
    expect(result.state).toBe(state);
    expect(stillValid(result, cwd)).toBe(state === "passed");
    expect(result.executedTestCases).toBe(executed);
    if (state === "unexecuted") expect(result.reason).toBeTruthy();
  },
);
