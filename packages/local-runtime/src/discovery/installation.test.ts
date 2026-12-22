import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { doctor } from "../cli/doctor.js";
import { bundle, resolveInstallation, selected } from "./installation.js";
import { scanLocal } from "./probe-agents.js";

const peer = String.raw`using System;
using System.IO;
class Agent {
 static void Main(string[] args) {
  var cmd=String.Join(" ",args);
  var electron=Environment.GetEnvironmentVariable("ELECTRON_RUN_AS_NODE")=="1";
  var node=Environment.GetEnvironmentVariable("CURSOR_INVOKED_AS")=="cursor-agent.cmd";
  if(electron&&(!cmd.Contains("--expose-internals")||!cmd.Contains("cli.js")))Environment.Exit(6);
  if(node&&!cmd.Contains("index.js"))Environment.Exit(7);
  if(electron){
   var dir=AppDomain.CurrentDomain.BaseDirectory;
   foreach(var part in new[]{"resources/app.asar.unpacked/dsh/node_modules/@deepseek-ai/libreoffice-kit-win32-x64/package.json","resources/app.asar.unpacked/dsh/node_modules/fast-deep-equal/package.json","resources.pak","ffmpeg.dll","snapshot_blob.bin","v8_context_snapshot.bin","icudtl.dat","resources/app.asar"}){
     var file=Path.Combine(dir,part);
     if(File.ReadAllBytes(file).Length==0)Environment.Exit(12);
     if(Environment.GetEnvironmentVariable("TL_INTERNET_CLIENT")!=null){
       try{File.AppendAllText(file,"blocked");Environment.Exit(13);}catch(UnauthorizedAccessException){}
       try{File.Delete(file);Environment.Exit(14);}catch(UnauthorizedAccessException){}
     }
   }
  }
  if(cmd.EndsWith("--version")){Console.WriteLine("codex-cli 0.179.0");return;}
  if(node&&cmd.EndsWith("acp --help")){Console.WriteLine("Usage: agent acp");return;}
  if(electron&&cmd.EndsWith("headless --help")){Console.WriteLine("--json --approval-policy");return;}
  if(electron&&cmd.EndsWith("headless --dump-default-config")){Console.WriteLine("model: flash\napiKeyEnv: DEEPSEEK_API_KEY");return;}
  if(electron&&cmd.EndsWith("headless --approval-policy never --json -")){
   if(Console.In.ReadToEnd()!="stdin only"||File.Exists(".mimocode/private"))Environment.Exit(11);
   Console.WriteLine("{\"type\":\"session\",\"sessionId\":\"s\"}");
   Console.WriteLine("{\"type\":\"final\",\"sessionId\":\"s\",\"text\":\"ok\",\"reason\":{\"kind\":\"completed\"}}");return;
  }
  if(cmd=="app-server --listen stdio://"){
   Console.ReadLine();Console.WriteLine("{\"id\":1,\"result\":{\"userAgent\":\"codex/0.179.0\"}}");
   Console.ReadLine();Console.ReadLine();Console.WriteLine("{\"id\":2,\"result\":{\"account\":{}}}");
   Console.ReadLine();Console.WriteLine("{\"id\":3,\"result\":{\"data\":[{\"id\":\"test\",\"supportedReasoningEfforts\":[\"low\"],\"defaultReasoningEffort\":\"low\"}]}}");
   Console.ReadLine();return;
  }
  if(cmd!="acp --pure"&&!(node&&cmd.EndsWith("index.js acp")))Environment.Exit(8);
  Console.ReadLine();Console.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"protocolVersion\":1,\"agentInfo\":{\"version\":\"1.2.3\"},\"loggedIn\":true}}");
  Console.ReadLine();Console.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":2,\"error\":{\"code\":-32601}}");
  var request=Console.ReadLine();
  if(!request.Contains("session/new")||!request.Contains("\"mcpServers\":[]"))Environment.Exit(9);
  if(Environment.GetEnvironmentVariable("TL_INTERNET_CLIENT")=="0"){
    if(Environment.GetEnvironmentVariable("HOME")!=Environment.GetEnvironmentVariable("USERPROFILE")||File.Exists(Path.Combine(Environment.GetEnvironmentVariable("HOME"),"auth.json")))Environment.Exit(15);
    Console.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":3,\"error\":{\"code\":-32000,\"message\":\"private\"}}");
    Console.ReadLine();return;
  }
  Console.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":3,\"result\":{\"sessionId\":\"s\",\"models\":{\"availableModels\":[{\"modelId\":\"test\"}]}}}");
  Console.ReadLine();
 }
}`;
describe.runIf(process.platform === "win32" && process.arch === "x64")(
  "Windows multi-engine inventory",
  () => {
    let base: string, root: string, exe: string, host: string;
    const cursor = "cursor-agent/versions/2026.12.15-99da7c2";
    const local = (s: string) => join(base, s);
    const copy = (name: string) => {
      mkdirSync(dirname(local(name)), { recursive: true });
      copyFileSync(exe, local(name));
    };
    beforeAll(() => {
      base = mkdtempSync(join(realpathSync.native(tmpdir()), "tl 安装 "));
      root = local("root");
      mkdirSync(join(root, ".mimocode"), { recursive: true });
      writeFileSync(join(root, ".mimocode/private"), "omitted");
      exe = local("agent.exe");
      host = local("JobHost.exe");
      writeFileSync(local("agent.cs"), peer);
      for (const [src, out] of [
        [local("agent.cs"), exe],
        [resolve("packages/local-runtime/src/platform/win32/JobHost.cs"), host],
      ] as const)
        execFileSync(
          join(process.env.SystemRoot ?? "", "Microsoft.NET/Framework64/v4.0.30319/csc.exe"),
          ["/nologo", "/platform:x64", "/out:" + out, src],
          { windowsHide: true },
        );
      const vendor =
        "npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/";
      copy(vendor + "codex.exe");
      copy(vendor + "codex-code-mode-host.exe");
      copy("npm/node_modules/@mimo-ai/cli/vendor/mimo.exe");
      mkdirSync(local(cursor), { recursive: true });
      copyFileSync(process.execPath, local(cursor + "/node.exe"));
      copy(cursor + "/rg.exe");
      mkdirSync(local(cursor + "/node_modules/sample"), { recursive: true });
      writeFileSync(local(cursor + "/node_modules/sample/index.js"), "module.exports = 42");
      writeFileSync(local(cursor + "/agent.index.js"), "module.exports = require('sample')");
      writeFileSync(local(cursor + "/node_modules/sample/.env"), "omitted");
      writeFileSync(
        local(cursor + "/index.js"),
        String.raw`const fs=require("node:fs"),args=process.argv.slice(2);
if(process.env.CURSOR_INVOKED_AS!=="cursor-agent.cmd")process.exit(5);
if(require("./agent.index.js")!==42)process.exit(17);
if(process.env.TL_INTERNET_CLIENT!==undefined) {
  const dir=require("node:path").dirname(process.execPath);
  if(process.env.PATH!==dir||!fs.existsSync(dir+"/rg.exe")||fs.existsSync(dir+"/node_modules/sample/.env"))process.exit(18);
  if(!process.permission||process.permission.has("child"))process.exit(19);
  for(const name of ["index.js","node_modules/sample/index.js","rg.exe"]) {
    try{fs.unlinkSync(dir+"/"+name);process.exit(20)}catch{}
    try{fs.appendFileSync(dir+"/"+name,"x");process.exit(21)}catch{}
  }
  fs.writeFileSync(process.env.HOME+"/check","ok");
}
if(args[0]==="--version")console.log("2026.12.15-99da7c2");
else if(args.join(" ")==="acp --help")console.log("Usage: agent acp");
else if(args.join(" ")==="acp"){
 let prompt,cancelled=false;
 const reply=(id,result)=>console.log(JSON.stringify({jsonrpc:"2.0",id,result}));
 require("node:readline").createInterface({input:process.stdin}).on("line",raw=>{
   const {id,method,params}=JSON.parse(raw);
   if(method==="initialize")reply(id,{protocolVersion:1,authMethods:[]});
   if(method==="cursor/list_available_models")console.log(JSON.stringify({jsonrpc:"2.0",id,error:{code:-32601}}));
   if(method==="session/new"){
     if(params.cwd!==process.cwd()||params.mcpServers.length)process.exit(22);
     reply(id,{sessionId:"active",models:{currentModelId:"test",availableModels:[{modelId:"test"}]}});
   }
   if(method==="session/prompt"){
    prompt=id;
    if(fs.readFileSync("marker.txt","utf8")!=="only in snapshot")process.exit(13);
    try{fs.writeFileSync("marker.txt","forbidden");process.exit(14)}catch{}
   }
   if(method==="session/cancel"){
    if(params.sessionId!=="active"||!prompt)process.exit(15);
    cancelled=true;reply(prompt,{stopReason:"cancelled"});
   }
 });
 process.stdin.on("end",()=>{if(prompt&&!cancelled)process.exit(16)})
}else process.exit(4);`,
      );
      writeFileSync(join(root, "marker.txt"), "only in snapshot");
      copy("cursor-agent/versions/2026.12.16/node.exe");
      copy("Programs/DeepSeek Harness/DeepSeek Harness.exe");
      for (const file of [
        "resources.pak",
        "icudtl.dat",
        "snapshot_blob.bin",
        "v8_context_snapshot.bin",
        "ffmpeg.dll",
      ])
        writeFileSync(local("Programs/DeepSeek Harness/" + file), "runtime");
      let header: object = { size: 1, offset: "0" };
      for (const part of "dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js"
        .split("/")
        .reverse())
        header = { files: { [part]: header } };
      const data = Buffer.from(JSON.stringify(header));
      const asar = Buffer.alloc(17 + data.length);
      asar.writeUInt32LE(data.length + 8, 4);
      asar.writeUInt32LE(data.length, 12);
      data.copy(asar, 16);
      mkdirSync(local("Programs/DeepSeek Harness/resources"));
      writeFileSync(local("Programs/DeepSeek Harness/resources/app.asar"), asar);
      const unpacked = local(
        "Programs/DeepSeek Harness/resources/app.asar.unpacked/dsh/node_modules/fast-deep-equal",
      );
      mkdirSync(unpacked, { recursive: true });
      writeFileSync(join(unpacked, "package.json"), "{}");
      const metadata = join(unpacked, "..", "@deepseek-ai", "libreoffice-kit-win32-x64");
      mkdirSync(metadata, { recursive: true });
      writeFileSync(join(metadata, "package.json"), "{}");
      writeFileSync(join(metadata, "not-required.exe"), "excluded");
    }, 20000);
    beforeEach(() => {
      vi.stubEnv("APPDATA", base);
      vi.stubEnv("LOCALAPPDATA", base);
      vi.stubEnv("PATH", base);
      vi.stubEnv("TORCHLING_AGENT_ID", "codex,mimo,deepseekharness,cursor");
      vi.stubEnv("TORCHLING_JOB_HOST", host);
      vi.stubEnv(
        "TORCHLING_JOB_HOST_SHA256",
        createHash("sha256").update(readFileSync(host)).digest("hex"),
      );
      for (const key of [
        "TORCHLING_CODEX_AUTH_FILE",
        "TORCHLING_INTERNET_CLIENT",
        "TORCHLING_DEEPSEEK_API_KEY",
        "TORCHLING_DSH_SHA256",
        "TORCHLING_DSH_BUNDLE_SHA256",
      ])
        vi.stubEnv(key, undefined);
    });
    afterAll(() => {
      vi.unstubAllEnvs();
      if (base) rmSync(base, { recursive: true, force: true, maxRetries: 3 });
    });
    it("probes vendor paths, hidden ACP help, MiMo fallback and sanitized reasons", async () => {
      expect(selected(process.env).has("xiaomi")).toBe(true);
      const result = await doctor();
      expect(
        result.agents
          .filter((a) => a.reasonCode === "isolation_not_requested")
          .map((a) => a.agentId),
      ).toEqual(["codex", "cursor", "xiaomi"]);
      expect(JSON.stringify(result)).not.toContain("安装 " + base.slice(-6));
      expect(result.agents.find((a) => a.agentId === "dsh")).toMatchObject({
        reasonCode: "login_required",
        phase: "auth",
        version: "0.179.0",
        modelCount: 1,
        configModelCount: 1,
        acpModelCount: null,
        dshRoute: null,
        configReason: "default_config_only",
      });
      expect(result.agents.find((a) => a.agentId === "cursor")).toMatchObject({
        version: "2026.12.15-99da7c2",
        modelCount: 1,
        phase: "isolation",
        reason: expect.any(String),
      });
    }, 20000);
    it("distinguishes MiMo session authorization from ACP incompatibility in an empty AppContainer", async () => {
      const result = await doctor(root);
      expect(result.agents.find((a) => a.agentId === "xiaomi")).toMatchObject({
        reasonCode: "sandbox_login_required",
        phase: "auth",
        modelCount: null,
        reason: expect.stringContaining("默认不读取本机个人登录文件"),
      });
      expect(result.agents.find((a) => a.agentId === "dsh")).toMatchObject({
        reasonCode: "sandbox_login_required",
        phase: "auth",
        modelCount: 1,
      });
      expect(JSON.stringify(result)).not.toContain("private");
    }, 20000);
    it("runs four independent empty snapshots and submits one authorized DSH turn over stdin", async () => {
      const entry = resolveInstallation("dsh");
      vi.stubEnv("TORCHLING_DSH_SHA256", entry.binaryDigest);
      vi.stubEnv("TORCHLING_DSH_BUNDLE_SHA256", entry.bundleDigest);
      vi.stubEnv("TORCHLING_DEEPSEEK_API_KEY", "synthetic");
      vi.stubEnv("TORCHLING_INTERNET_CLIENT", "1");
      const { sandboxes, diagnostics } = await scanLocal(root);
      expect([...sandboxes.keys()].sort(), JSON.stringify([...diagnostics.values()])).toEqual([
        "codex",
        "cursor",
        "dsh",
        "xiaomi",
      ]);
      const cursor = sandboxes.get("cursor");
      expect(diagnostics.get("cursor")).toMatchObject({
        phase: null,
        modelCount: 1,
        reasonCode: "isolation_ready",
      });
      if (!cursor) throw Error("missing cursor");
      const launched = await cursor.launch(() => Date.now() + 3900);
      try {
        const driver = cursor.driver.createHarness(launched.task, {
          work: launched.snapshot.work,
          guard() {},
        });
        expect((await driver.probe("test", launched.snapshot.work)).enabled).toBe(true);
        await driver.open(launched.snapshot.work, "test", {
          permissionMode: "read_only",
          reasoningEffort: "default",
        });
        await driver.prompt("stdin only");
        await driver.cancel();
        expect(await launched.task.exit).toMatchObject({ verified: true, code: 0 });
        expect(readFileSync(join(root, "marker.txt"), "utf8")).toBe("only in snapshot");
      } finally {
        await launched.task.terminate();
        launched.snapshot.release();
      }
      const dep = local("cursor-agent/versions/2026.12.15-99da7c2/node_modules/sample/index.js");
      const saved = readFileSync(dep);
      try {
        writeFileSync(dep, "module.exports = 43");
        await expect(cursor.launch(() => Date.now() + 3900)).rejects.toThrow(
          "binary_digest_mismatch",
        );
      } finally {
        writeFileSync(dep, saved);
      }
      const engine = sandboxes.get("dsh");
      if (!engine) throw Error("missing engine");
      const { snapshot, task } = await engine.launch(() => Date.now() + 3500);
      try {
        const metadata = join(
          snapshot.folder,
          "resources/app.asar.unpacked/dsh/node_modules/@deepseek-ai/libreoffice-kit-win32-x64",
        );
        expect(() => readFileSync(join(metadata, "not-required.exe"))).toThrow();
        task.stdin.end("stdin only");
        let output = "";
        for await (const chunk of task.stdout) output += String(chunk);
        expect(output).toContain('"type":"final"');
        expect(await task.exit).toMatchObject({ verified: true, code: 0 });
      } finally {
        await task.terminate();
        snapshot.release();
      }
    }, 30000);
    it("shows confirmed Cursor login only in ordinary doctor when ACP has no inventory", async () => {
      const file = local(cursor + "/index.js"),
        old = readFileSync(file);
      try {
        const peer = String.raw`const args=process.argv.slice(2).join(" ");
if(args==="--version")console.log("2026.12.15-99da7c2");
else if(args==="acp --help")console.log("agent acp");
else if(args==="status --format json")console.log(JSON.stringify({status:"authenticated",isAuthenticated:true,userInfo:{email:"private"}}));
else require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {id,method}=JSON.parse(line);
 const data=method==="initialize"?{result:{protocolVersion:1,authMethods:[{id:"cursor_login"}]}}:{error:{code:method==="session/new"?-32603:-32601,message:"private"}};
 console.log(JSON.stringify({jsonrpc:"2.0",id,...data}));
});`;
        writeFileSync(file, peer);
        const report = await doctor();
        const row = report.agents.find((x) => x.agentId === "cursor");
        expect(row).toMatchObject({
          status: "available",
          modelCount: null,
          reasonCode: "cursor_account_ready",
          isolationLevel: "not_requested",
        });
        expect(row).not.toHaveProperty("hostDigest");
        expect(JSON.stringify(row)).not.toContain("private");
        const ordinary = await scanLocal();
        expect(ordinary.sandboxes.has("cursor")).toBe(false);
        expect(ordinary.discovery.agents.find((x) => x.agentId === "cursor")?.status).toBe(
          "unavailable",
        );
        writeFileSync(
          file,
          peer.replace(
            'status:"authenticated",isAuthenticated:true',
            'status:"unauthenticated",isAuthenticated:false',
          ),
        );
        expect((await doctor()).agents.find((x) => x.agentId === "cursor")?.reasonCode).toBe(
          "login_required",
        );
      } finally {
        writeFileSync(file, old);
      }
    });
    it("stages the rc.1 root layout, optional dependencies and locales while excluding private and desktop payloads", () => {
      const dir = local("Programs/DeepSeek Harness");
      const mods = "resources/app.asar.unpacked/dsh/node_modules/";
      const extra = [
        "chrome_100_percent.pak",
        "chrome_200_percent.pak",
        "d3dcompiler_47.dll",
        "dxcompiler.dll",
        "dxil.dll",
        "libEGL.dll",
        "libGLESv2.dll",
        "vk_swiftshader.dll",
        "vk_swiftshader_icd.json",
        "vulkan-1.dll",
        "locales/zh-CN.pak",
        "helper.dat",
        "optional.bin",
        mods + "other/lib/native.node",
        mods + "other/index.cjs",
      ];
      const deny = [
        "voice-model.bin",
        "private-key.dat",
        "Uninstall DeepSeek Harness.exe",
        "resources/elevate.exe",
        "resources/app-update.yml",
        "locales/.env.pak",
        mods + "other/.env.js",
        mods + "other/private.key",
        mods + "other/credentials.json",
        mods + "sherpa-onnx-win-x64/asr.dll",
        mods + "@deepseek-ai/libreoffice-kit-win32-x64/office.dll",
      ];
      const out = local("rc-snapshot");
      try {
        for (const f of [...extra, ...deny]) {
          mkdirSync(dirname(join(dir, f)), { recursive: true });
          writeFileSync(join(dir, f), "fixture");
        }
        const entry = resolveInstallation("dsh");
        expect(bundle(entry, out)).toBe(entry.bundleDigest);
        for (const f of extra) expect(readFileSync(join(out, f), "utf8")).toBe("fixture");
        for (const f of deny) expect(() => readFileSync(join(out, f))).toThrow();
        for (const f of extra) {
          writeFileSync(join(dir, f), "changed");
          expect(() => bundle(entry)).toThrow("binary_digest_mismatch");
          writeFileSync(join(dir, f), "fixture");
        }
      } finally {
        for (const f of [...extra, ...deny]) rmSync(join(dir, f), { force: true });
      }
    });
    it("rejects pin changes, script replacement, junctions and shell shims", () => {
      const env = { APPDATA: base, PATH: base, LOCALAPPDATA: base };
      const ok = resolveInstallation("cursor", env);
      const electron = resolveInstallation("dsh", env);
      expect(() => bundle({ ...electron, bundleDigest: undefined }, local("unapproved"))).toThrow(
        "binary_digest_mismatch",
      );
      const pak = local("Programs/DeepSeek Harness/resources.pak");
      const bytes = readFileSync(pak);
      try {
        writeFileSync(pak, "changed");
        expect(() => bundle(electron)).toThrow("binary_digest_mismatch");
      } finally {
        writeFileSync(pak, bytes);
      }
      expect(ok.binary).toBe(local(cursor + "/node.exe"));
      const script = local(cursor + "/index.js"),
        original = readFileSync(script);
      try {
        writeFileSync(script, "// changed");
        expect(() => bundle(ok)).toThrow("binary_digest_mismatch");
      } finally {
        writeFileSync(script, original);
      }
      expect(() =>
        resolveInstallation("xiaomi", { ...env, TORCHLING_XIAOMI_SHA256: "0".repeat(64) }),
      ).toThrow("binary_digest_mismatch");
      expect(() =>
        resolveInstallation("xiaomi", { ...env, TORCHLING_XIAOMI: "relative/mimo.exe" }),
      ).toThrow();
      writeFileSync(local("dsh.cmd"), "@exit /b 99");
      expect(() => resolveInstallation("dsh", { ...env, TORCHLING_DSH: local("dsh.cmd") })).toThrow(
        "shim_only",
      );
      symlinkSync(local("npm/node_modules/@mimo-ai/cli/vendor"), local("linked"), "junction");
      expect(() =>
        resolveInstallation("xiaomi", { ...env, TORCHLING_XIAOMI: local("linked/mimo.exe") }),
      ).toThrow();
    });
  },
);
