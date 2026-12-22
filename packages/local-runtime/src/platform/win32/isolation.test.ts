import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { verifyIsolation } from "./isolation.js";

const source = String.raw`using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
class Fixture {
 static void Spawn(string mode){
   var start=new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName,mode);
   start.UseShellExecute=false; start.RedirectStandardOutput=true;
   var p=Process.Start(start);
   if(p.StandardOutput.ReadLine()!="ready")Environment.Exit(9);
 }
 static void Main(string[] args){
   string state=Environment.GetEnvironmentVariable("CODEX_HOME");
   if(args.Length>0 && args[0]=="child" || args.Length>0 && args[0]=="grandchild"){
     if(args[0]=="child")Spawn("grandchild");
     File.WriteAllText(Path.Combine(state,args[0]),Process.GetCurrentProcess().Id.ToString());
     Console.WriteLine("ready"); Thread.Sleep(30000);return;
   }
   try {File.ReadAllText(@"SIBLING");Environment.Exit(13);} catch(UnauthorizedAccessException){}
   File.WriteAllText(Path.Combine(Path.GetTempPath(),"temporary"),"ok");
   try {File.WriteAllText("outside","blocked");Environment.Exit(8);} catch(UnauthorizedAccessException){}
   if(File.Exists("read.txt")){
     if(File.Exists(".env")||File.Exists("auth.json"))Environment.Exit(10);
     try {File.WriteAllText("read.txt","blocked");Environment.Exit(11);} catch(UnauthorizedAccessException){}
     try {File.Delete("read.txt");Environment.Exit(12);} catch(UnauthorizedAccessException){}
     Spawn("child");return;
   }
   if(Environment.GetEnvironmentVariable("TL_INTERNET_CLIENT")=="0")Environment.Exit(1);
   if(Console.ReadLine()==null)return;
   Console.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"protocolVersion\":1,\"agentInfo\":{\"version\":\"1.2.3\"},\"loggedIn\":true}}");
   if(Console.ReadLine()==null)return;
   Console.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"models\":[{\"modelId\":\"test\"}]}}");
   Console.ReadLine();
 }
}`;
it.runIf(process.platform === "win32" && process.arch === "x64")(
  "reaps child and grandchild on early ACP root exit and keeps state separate from immutable work",
  async () => {
    const dir = mkdtempSync(join(realpathSync.native(tmpdir()), "w3a-job-"));
    const csc = join(
      process.env.SystemRoot ?? "C:/Windows",
      "Microsoft.NET",
      "Framework64",
      "v4.0.30319",
      "csc.exe",
    );
    const host = join(dir, "JobHost.exe"),
      binary = join(dir, "agent.exe"),
      root = join(dir, "input");
    const hash = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
    try {
      mkdirSync(root);
      writeFileSync(join(root, "read.txt"), "before");
      writeFileSync(join(root, ".env"), "omitted");
      writeFileSync(join(root, "auth.json"), "omitted");
      const sibling = join(dir, "not-granted.txt");
      writeFileSync(sibling, "private");
      writeFileSync(
        join(dir, "fixture.cs"),
        source.replace("SIBLING", () => sibling),
      );
      for (const [input, output] of [
        [join(process.cwd(), "packages/local-runtime/src/platform/win32/JobHost.cs"), host],
        [join(dir, "fixture.cs"), binary],
      ] as const)
        execFileSync(csc, ["/nologo", "/platform:x64", `/out:${output}`, input], {
          windowsHide: true,
          timeout: 15000,
        });
      const config = {
        root,
        host,
        binary,
        agentId: "gemini_cli" as const,
        hostDigest: hash(host),
        binaryDigest: hash(binary),
        internetClient: true,
      };
      expect(await verifyIsolation({ ...config, binaryDigest: "0".repeat(64) })).toBeUndefined();
      expect(await verifyIsolation({ ...config, hostDigest: "0".repeat(64) })).toBeUndefined();
      let reason = "";
      expect(
        await verifyIsolation({
          ...config,
          agentId: "xiaomi",
          internetClient: false,
          failure: (code) => {
            reason = code;
          },
        }),
      ).toBeUndefined();
      expect(reason).toBe("sandbox_start_failed");
      const sandbox = await verifyIsolation(config);
      expect(sandbox?.agent.supportedPermissionModes).toEqual(["read_only"]);
      if (!sandbox) throw Error("missing isolation");
      for (let i = 0; i < 3; i++) {
        const { snapshot, task } = await sandbox.launch(() => Date.now() + 4000);
        try {
          const exit = await task.exit;
          expect(exit).toMatchObject({ verified: true, code: 0 });
          expect(exit.total).toBeGreaterThanOrEqual(3);
          expect(() => process.kill(task.pid, 0)).toThrow();
          for (const name of ["child", "grandchild"]) {
            const pid = Number(readFileSync(join(snapshot.state, name), "utf8"));
            expect(pid).toBeGreaterThan(0);
            expect(() => process.kill(pid, 0)).toThrow();
          }
          expect(readFileSync(join(snapshot.work, "read.txt"), "utf8")).toBe("before");
          expect(existsSync(join(snapshot.work, "outside"))).toBe(false);
        } finally {
          await task.stop(task.processRef, async () => {}, 0);
          snapshot.release();
        }
        expect(existsSync(snapshot.folder)).toBe(false);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
    }
  },
  60000,
);
