import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import { AppServer, capabilities } from "./index.js";

it.each(["valid", "wrong-digest", "network", "missing"])(
  "requires broker extension and RX sandbox readback before prompting (%s)",
  async (fault) => {
    const stdin = new PassThrough(),
      stdout = new PassThrough(),
      cwd = "fixture";
    const isolationDigest = "a".repeat(64);
    const rpc = new AppServer(
      { stdin, stdout, exit: once(stdin, "finish").then(() => ({ code: 0, signal: null })) },
      {
        cwd,
        state: cwd,
        definitions: [],
        invoke() {
          throw Error();
        },
        inspection: {
          isolationDigest,
          check() {},
          stage() {
            throw Error();
          },
          respond() {
            throw Error();
          },
        },
      },
    );
    const calls: string[] = [];
    stdin.on("data", (raw) => {
      const { method, id, params } = JSON.parse(String(raw));
      if (id === undefined) return;
      calls.push(method);
      const results: Record<string, object> = {
        initialize: {},
        "account/read": { account: {} },
        "model/list": { data: [{ id: "test" }] },
        "config/batchWrite": { status: "ok", filePath: params.filePath },
        "config/read": { config: { developer_instructions: "D1", project_doc_max_bytes: 2400 } },
        "thread/start": {
          model: "test",
          thread: { id: "thread" },
          cwd,
          approvalPolicy: "never",
          sandbox: { type: "readOnly", networkAccess: fault === "network" },
          torchlingWriteV1:
            fault === "missing"
              ? undefined
              : {
                  operation: "replace_file_v1",
                  isolationDigest: fault === "wrong-digest" ? "b".repeat(64) : isolationDigest,
                },
        },
      };
      if (method === "thread/start") {
        expect(params.sandbox).toBe("read-only");
        expect(params.torchlingWriteV1.isolationDigest).toBe(isolationDigest);
      }
      queueMicrotask(() => stdout.write(JSON.stringify({ id, result: results[method] }) + "\n"));
    });
    try {
      await rpc.probe("test");
      const open = rpc.open(cwd, "test", {
        permissionMode: "approve_writes",
        developerInstructions: "D1",
        reasoningEffort: "default",
      });
      if (fault === "valid") await expect(open).resolves.toBe("thread");
      else await expect(open).rejects.toThrow();
      expect(calls).not.toContain("turn/start");
    } finally {
      await rpc.close();
    }
  },
);
it("disables missing, expired and undetermined model access", () => {
  expect(capabilities(false, null, null).enabled).toBe(false);
  expect(capabilities(true, false, true).enabled).toBe(false);
  expect(capabilities(true, true, null).state).toBe("unknown");
});
it.each([1, 2])(
  "persistent stdio trial %i with file approvals, decline, interrupt and resume",
  async () => {
    const cwd = mkdtempSync(join(tmpdir(), "a5b-peer-"));
    execFileSync("git", ["init", "-q"], { cwd, windowsHide: true });
    const file = join(cwd, "login.html");
    writeFileSync(file, "<h1>Login</h1>");
    const git = (...args: string[]) =>
      execFileSync("git", args, {
        cwd,
        windowsHide: true,
        env: {
          SystemRoot: process.env.SystemRoot,
          Path: process.env.Path,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "NUL",
          GIT_AUTHOR_DATE: "2026-12-16T00:00:00Z",
          GIT_COMMITTER_DATE: "2026-12-16T00:00:00Z",
        },
      });
    git("add", "login.html");
    git("-c", "user.name=fixture", "-c", "user.email=test@localhost", "commit", "-qm", "fixed");
    const preview = createServer((_, res) => res.end(readFileSync(file)));
    preview.listen(0, "127.0.0.1");
    await once(preview, "listening");
    const address = preview.address();
    if (!address || typeof address === "string") throw Error();
    const start = () => {
      const child = spawn(
        process.execPath,
        [fileURLToPath(new URL("./fixture.mjs", import.meta.url))],
        { cwd, env: { SystemRoot: process.env.SystemRoot }, windowsHide: true },
      );
      return new AppServer({
        ...{ stdin: child.stdin, stdout: child.stdout },
        exit: once(child, "exit").then(([code, signal]) => ({ code, signal })),
      });
    };
    const model = "test-model";
    let app = start();
    try {
      expect((await app.probe(model)).enabled).toBe(true);
      await expect(
        app.open(cwd, model, { permissionMode: "approve_writes", reasoningEffort: "default" }),
      ).rejects.toThrow("write_broker_required");
      const thread = await app.open(cwd, model);
      const stream = app.events(new AbortController().signal);
      for (const name of ["first", "second", "denied"]) {
        const next = stream.next();
        const result = await app.prompt(name);
        expect(result.turnId).toBe(name);
        const permission = (await next).value;
        if (permission?.kind !== "permission") throw Error("permission missing");
        expect(permission.rpcId).toBe(name === "first" ? "number:42" : "string:42");
        app.respondPermission(permission.rpcId, name !== "denied");
        expect(() => app.respondPermission(permission.rpcId, true)).toThrow();
        expect((await stream.next()).value?.kind).toBe("terminal");
        const response = await fetch(`http://127.0.0.1:${address.port}/`, { redirect: "error" });
        expect(response.status).toBe(200);
        const page = new JSDOM(await response.text());
        const doc = page.window.document;
        expect(doc.querySelector("h1")?.textContent).toBe(name === "first" ? "登录" : "登录工作台");
        expect(doc.querySelector("input")?.validity.valueMissing).toBe(true);
        expect(doc.querySelector("output")?.textContent).toBe("用户名不能为空");
        page.window.close();
      }
      await app.prompt("hold");
      await expect(app.prompt("another")).rejects.toThrow("occupied");
      expect(await app.cancel()).toMatchObject({ status: "interrupted", exit: { code: 0 } });
      app = start();
      await app.probe(model);
      await expect(app.resume(thread, cwd, false)).rejects.toThrow();
      await expect(app.resume(thread, `${cwd}-other`, true)).rejects.toThrow();
      expect(await app.resume(thread, cwd, true)).toBe(thread);
    } finally {
      preview.close();
      await once(preview, "close");
      await app.close();
      rmSync(cwd, { recursive: true, force: true });
    }
  },
);
