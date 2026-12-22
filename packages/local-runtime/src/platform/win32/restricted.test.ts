import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, parse, resolve } from "node:path";
import { expect, it } from "vitest";
import { readonlyRoot, snapshotReadonly } from "../../workspace/readonly.js";
import { launchJob } from "./job.js";

const fixture = `
 const fs=require('node:fs'),assert=require('node:assert/strict');
 const home=process.env.HOME;
 assert.equal(home,process.env.USERPROFILE);
 assert.equal(fs.readFileSync("marker","utf8"),"original");
 fs.writeFileSync(home+"/state-marker","ok");
 const denied=e=>["EACCES","EPERM"].includes(e.code);
 assert.throws(()=>fs.writeFileSync("marker","changed"),denied);
 assert.throws(()=>fs.unlinkSync("marker"),denied);
 assert.throws(()=>fs.writeFileSync("created","new"),denied);
 assert.throws(()=>fs.readFileSync(process.argv[1]),denied);
 const child=require("node:child_process").spawnSync(process.execPath,["--version"],{windowsHide:true});
 assert.ok(child.error);
 console.log("read and state ok, denied create overwrite delete private-read and child");
`;
it.runIf(process.platform === "win32" && process.arch === "x64")(
  "restricts the Bun job, denies work mutations and child creation and leaves volume DACLs untouched",
  async () => {
    const system = process.env.SystemRoot ?? "C:\\Windows";
    const base = parse(system).root;
    const icacls = join(system, "System32", "icacls.exe");
    const roots = [...new Set([base, "C:\\", "D:\\"].filter(existsSync))];
    const dacl = () =>
      roots.map((root) => execFileSync(icacls, [root], { windowsHide: true }).toString("base64"));
    const before = dacl();
    const tmp = mkdtempSync(join(realpathSync.native(tmpdir()), "tl-restricted-"));
    const host = join(tmp, "JobHost.exe");
    const source = mkdtempSync(join(tmp, "workspace-"));
    try {
      const secret = join(tmp, "private.txt");
      writeFileSync(secret, "private");
      execFileSync(
        icacls,
        [secret, "/inheritance:r", "/grant:r", (process.env.USERNAME ?? "") + ":F"],
        { windowsHide: true },
      );
      writeFileSync(join(source, "marker"), "original");
      execFileSync(
        join(system, "Microsoft.NET/Framework64/v4.0.30319/csc.exe"),
        [
          "/nologo",
          "/platform:x64",
          "/out:" + host,
          resolve("packages/local-runtime/src/platform/win32/JobHost.cs"),
        ],
        { windowsHide: true },
      );
      const stage = snapshotReadonly(
        readonlyRoot(source),
        readFileSync(process.execPath),
        false,
        undefined,
        {
          base,
          reserve(job) {
            execFileSync(host, ["reserve", job], { windowsHide: true });
          },
        },
      );
      try {
        expect(() => execFileSync(host, ["reserve", stage.job], { windowsHide: true })).toThrow();
        const env = {
          SystemRoot: system,
          WINDIR: system,
          USERPROFILE: stage.state,
          HOME: stage.state,
          LOCALAPPDATA: stage.state,
          CODEX_HOME: stage.state,
          TMP: stage.state,
          TEMP: stage.state,
          TL_INTERNET_CLIENT: "0",
        };
        const task = await launchJob(host, stage.exe, ["-e", fixture, secret], stage.work, env, {
          job: stage.job,
          until: () => Date.now() + 3900,
          restricted: true,
        });
        try {
          expect(dacl()).toEqual(before);
          task.stdin.end();
          let reply = "";
          for await (const chunk of task.stdout) reply += String(chunk);
          expect(await task.exit, reply).toMatchObject({
            verified: true,
            code: 0,
            total: 1,
            peak: 1,
          });
          expect(reply).toContain("denied create overwrite delete private-read and child");
          expect(readFileSync(join(stage.state, "state-marker"), "utf8")).toBe("ok");
          expect(readFileSync(join(stage.work, "marker"), "utf8")).toBe("original");
          expect(existsSync(join(stage.work, "created"))).toBe(false);
          expect(() => process.kill(task.pid, 0)).toThrow();
        } finally {
          await task.terminate();
        }
      } finally {
        stage.release();
      }
      expect(existsSync(stage.folder)).toBe(false);
      expect(dacl()).toEqual(before);
    } finally {
      rmSync(tmp, { recursive: true, maxRetries: 3, force: true });
    }
  },
  30000,
);
