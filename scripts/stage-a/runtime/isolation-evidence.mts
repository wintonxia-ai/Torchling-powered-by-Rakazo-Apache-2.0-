import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { loopbackProxy } from "../../../packages/local-runtime/src/platform/win32/loopback-proxy.js";
import type { WriteIsolation } from "../../../packages/local-runtime/src/platform/win32/write-isolation.js";
import { launchWriteIsolation } from "../../../packages/local-runtime/src/platform/win32/write-isolation.js";
import { readonlyRoot } from "../../../packages/local-runtime/src/workspace/readonly.js";
import { createWriteWorktree } from "../../../packages/local-runtime/src/workspace/write-worktree.js";

export async function isolationEvidence(
  reason: "proxy" | "expiry" | "revoked",
  exercise?: (isolation: WriteIsolation, renew: () => void) => Promise<void>,
) {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), "tl-proof-"));
  const source = join(dir, "repo"),
    host = join(dir, "JobHost.exe"),
    engine = join(dir, "fixture.exe");
  const { SystemRoot, ProgramFiles } = process.env;
  if (!SystemRoot || !ProgramFiles) throw Error("missing Windows tools");
  const compiler = join(SystemRoot, "Microsoft.NET/Framework64/v4.0.30319/csc.exe");
  const git = join(ProgramFiles, "Git/cmd/git.exe");
  const hash = (path: string) => ({
    path,
    sha256: createHash("sha256").update(readFileSync(path)).digest("hex"),
  });
  const env = {
    SystemRoot,
    TEMP: dir,
    TMP: dir,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "NUL",
  };
  let cleanup = true,
    directConnections = 0;
  const trap = createServer((socket) => {
    directConnections++;
    socket.destroy();
  });
  trap.listen(0, "127.0.0.1");
  await once(trap, "listening");
  try {
    const address = trap.address();
    assert(address && typeof address !== "string");
    mkdirSync(source);
    const run = (...args: string[]) =>
      execFileSync(git, args, { cwd: source, windowsHide: true, env, encoding: "utf8" }).trim();
    run("init", "--template=", "-q");
    const original = join(source, "original.txt");
    writeFileSync(original, "initial");
    run("add", ".");
    run("-c", "user.name=fixture", "-c", "user.email=test@localhost", "commit", "-qm", "base");
    const index = join(source, ".git", "index"),
      before = hash(index);
    const tree = createWriteWorktree(
      readonlyRoot(source),
      run("rev-parse", "HEAD"),
      git,
      readonlyRoot(dir),
    );
    const blocked = [
      original,
      index,
      join(dir, "outside"),
      join(tree.meta, "receipt"),
      join(tree.work, "original.txt"),
    ];
    const fixture = join(dir, "fixture.cs");
    writeFileSync(
      fixture,
      `using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
class Fixture {
 static void Main(string[] args) {
   if(args.Length==0){
     foreach(var path in new string[]{${blocked.map((p) => JSON.stringify(p)).join(",")}}){
       try{using(File.Open(path,FileMode.OpenOrCreate,FileAccess.Write)){}Environment.Exit(7);}
       catch(UnauthorizedAccessException){}
     }
     try{
       using(var client=new System.Net.Sockets.TcpClient()){
         var attempt=client.BeginConnect(System.Net.IPAddress.Loopback,${address.port},null,null);
         if(attempt.AsyncWaitHandle.WaitOne(350)){
           client.EndConnect(attempt);
           Environment.Exit(8);
         }
       }
     }catch(System.Net.Sockets.SocketException){}
     var p=Process.Start(new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName,"child"){UseShellExecute=false});
     File.WriteAllText(Path.Combine(Environment.GetEnvironmentVariable("HOME"),"pid"),p.Id.ToString());
     Console.WriteLine("ready");
   }
   Thread.Sleep(15000);
 }
}`,
    );
    for (const [input, path] of [
      [fixture, engine],
      [
        join(import.meta.dirname, "../../../packages/local-runtime/src/platform/win32/JobHost.cs"),
        host,
      ],
    ] as const)
      execFileSync(compiler, ["/nologo", "/platform:x64", "/out:" + path, input], {
        windowsHide: true,
        env,
        timeout: 15000,
      });
    const cancel = new AbortController();
    const revoke = () => cancel.abort();
    const proxy = await loopbackProxy(
      { runId: tree.job, origins: ["https://engine.example"], expiresAt: Date.now() + 30000 },
      revoke,
    );
    try {
      let deadline = Date.now() + (reason === "expiry" ? 2300 : 3800);
      cleanup = false;
      const isolation = await launchWriteIsolation({
        tree,
        source: readonlyRoot(source),
        host: hash(host),
        engine: hash(engine),
        args: [],
        proxy,
        until: () => deadline,
        signal: cancel.signal,
        revoke,
      });
      const { task } = isolation;
      const ready = await Promise.race([
        once(task.stdout, "data").then(([data]) => String(data).trim()),
        task.exit,
      ]);
      if (typeof ready === "object" && ready.verified) cleanup = true;
      assert.equal(ready, "ready");
      const child = Number(readFileSync(join(tree.state, "pid"), "utf8"));
      assert(child > 0);
      isolation.check();
      await exercise?.(isolation, () => {
        deadline = Date.now() + 3900;
        task.permit(deadline);
      });
      const start = performance.now();
      if (reason === "proxy") proxy.close();
      if (reason === "revoked") revoke();
      const exit = await task.exit;
      const elapsedMs = Math.ceil(performance.now() - start);
      assert(exit.verified && exit.total >= 2 && exit.code === 124);
      assert.throws(() => process.kill(task.pid, 0));
      assert.throws(() => process.kill(child, 0));
      assert.throws(isolation.check);
      cleanup = true;
      assert.equal(directConnections, 0);
      assert.deepEqual(hash(index), before);
      assert.equal(readFileSync(original, "utf8"), "initial");
      assert(!existsSync(blocked[2]!));
      const { patchDigest, changes } = tree.receipt();
      assert.equal(changes.length, exercise ? 1 : 0);
      tree.release(tree.cleanupId);
      assert(!existsSync(tree.folder));
      return {
        reason,
        elapsedMs,
        total: exit.total,
        active: 0,
        directConnections,
        blockedTargets: blocked.length,
        outsideSampleWrites: 0,
        isolationDigest: isolation.isolationDigest,
        patchDigest,
      };
    } finally {
      proxy.close();
    }
  } finally {
    trap.close();
    if (cleanup) rmSync(dir, { recursive: true, maxRetries: 3 });
  }
}
if (import.meta.main) {
  for (const reason of ["proxy", "expiry", "revoked"] as const)
    console.log(JSON.stringify(await isolationEvidence(reason)));
}
