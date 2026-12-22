import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { AgentProbe } from "@rakazo/contracts/stage-a";
import { AgentIdSchema } from "@rakazo/contracts/stage-a";
import { drivers } from "../harness/driver.js";
import { exactFile, readonlyRoot } from "../workspace/readonly.js";

type Id = AgentProbe["agentId"];
export const aliases: Record<string, Id> = {
  mimo: "xiaomi",
  "mimo-code": "xiaomi",
  deepseekharness: "dsh",
};
export function selected(env: NodeJS.ProcessEnv) {
  return new Set(
    (env.TORCHLING_AGENT_ID ?? "codex,xiaomi,cursor,dsh").split(",").map((raw) => {
      const name = raw.trim().toLowerCase();
      return AgentIdSchema.parse(Object.hasOwn(aliases, name) ? aliases[name] : name);
    }),
  );
}
const dshCli = "dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js";
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const script = "resources/app.asar/" + dshCli;
function bytes(file: string) {
  if (!isAbsolute(file) || resolve(file) !== file || /[:\r\n]|[. ]$/.test(basename(file)))
    throw Error("entry_invalid");
  readonlyRoot(dirname(file));
  return exactFile(file, 512 * 1024 * 1024);
}
function nativeDigest(file: string) {
  const data = bytes(file);
  if (process.platform === "win32") {
    if (!/\.exe$/i.test(file) || data.length < 64 || data.readUInt16LE() !== 0x5a4d)
      throw Error("entry_invalid");
    const pe = data.readUInt32LE(60);
    if (
      pe + 26 > data.length ||
      data.readUInt32LE(pe) !== 0x4550 ||
      data.readUInt16LE(pe + 4) !== 0x8664 ||
      data.readUInt16LE(pe + 24) !== 0x20b
    )
      throw Error("entry_invalid");
  }
  return sha(data);
}
function checkArchive(data: Buffer) {
  const size = data.readUInt32LE(12);
  if (size > 32 * 1024 * 1024 || size + 16 > data.length) throw Error("entry_invalid");
  let entry = JSON.parse(data.toString("utf8", 16, 16 + size));
  for (const part of dshCli.split("/")) entry = entry.files?.[part];
  if (
    !Number.isSafeInteger(entry?.size) ||
    entry.size <= 0 ||
    !Number.isSafeInteger(Number(entry.offset)) ||
    Number(entry.offset) < 0 ||
    entry.link ||
    entry.unpacked ||
    Number(entry.offset) + Number(entry.size) + 8 + data.readUInt32LE(4) > data.length
  )
    throw Error("entry_invalid");
}
type Kind = "native" | "cursor-node" | "dsh-electron";
export type Installation = {
  binary: string;
  binaryDigest: string;
  kind: Kind;
  bundleDigest?: string;
  source: "explicit" | "path" | "standard";
  pinned: boolean;
};
export function launchSpec(entry: Installation, folder = dirname(entry.binary)) {
  const env: NodeJS.ProcessEnv = {};
  const prefix: string[] = [];
  if (entry.kind === "cursor-node") {
    env.CURSOR_INVOKED_AS = "cursor-agent.cmd";
    prefix.push(join(folder, "index.js"));
  } else if (entry.kind === "dsh-electron") {
    env.ELECTRON_RUN_AS_NODE = "1";
    prefix.push("--expose-internals", join(folder, script));
  }
  return { prefix, env };
}
// Pin code alongside its interpreter. Only the listed runtime dependencies
// are installed into the immutable part of the AppContainer snapshot.
export function bundle(entry: Installation, folder?: string) {
  if (entry.kind === "native") return;
  if (folder && !entry.bundleDigest) throw Error("binary_digest_mismatch");
  const root = dirname(entry.binary);
  const files: string[] = [];
  let budget = 12000;
  function add(name: string, required = false) {
    const path = join(root, name);
    if (!existsSync(path)) {
      if (required) throw Error("companion_missing");
      return;
    }
    if (--budget < 0) throw Error("entry_invalid");
    if (name.split(sep).some((part) => /[:\r\n]|[. ]$/.test(part))) throw Error("entry_invalid");
    files.push(name);
  }
  function tree(name: string) {
    const path = join(root, name);
    if (!existsSync(path)) return;
    readonlyRoot(path);
    if (--budget < 0) throw Error("entry_invalid");
    for (const item of readdirSync(path, { withFileTypes: true })) {
      if (item.isSymbolicLink()) throw Error("entry_invalid");
      const child = join(name, item.name);
      if (item.isDirectory()) tree(child);
      else if (
        item.isFile() &&
        !/^(?:\.env.*|auth\.json|credentials.*|\.npmrc|.*\.(?:pem|key|p12))$/i.test(item.name)
      )
        add(child, true);
    }
  }
  if (entry.kind === "cursor-node") {
    add("index.js", true);
    add("package.json");
    // The native search helper is resolved at startup, even for ACP discovery.
    add("rg.exe");
    tree("node_modules");
    for (const name of readdirSync(root))
      if (name !== "index.js" && /\.(?:[cm]?js|node|wasm|dll)$/i.test(name)) add(name);
  } else {
    add(join("resources", "app.asar"), true);
    // The headless loader also reads both package manifests, but the
    // office binaries and voice models stay out of this snapshot.
    const unpacked = join("resources", "app.asar.unpacked", "dsh", "node_modules");
    for (const dep of ["libreoffice-kit", "libreoffice-kit-win32-x64"])
      add(join(unpacked, "@deepseek-ai", dep, "package.json"));
    for (const dep of [
      "@koromix",
      "koffi",
      "node-addon-require-builtin-win32-x64-msvc",
      "node-pty",
      "@img",
      // Electron resolves these package entry points outside app.asar, including
      // the dependency graph loaded by headless --help before the first turn.
      "@swc",
      "@vscode",
      "base64-js",
      "brotli",
      "clone",
      "dfa",
      "fast-deep-equal",
      "fontkit",
      "pako",
      "restructure",
      "saxes",
      "tiny-inflate",
      "unicode-properties",
      "unicode-trie",
      "xmlchars",
    ]) {
      tree(join(unpacked, dep));
    }
    for (const name of [
      "resources.pak",
      "icudtl.dat",
      "snapshot_blob.bin",
      "v8_context_snapshot.bin",
      "ffmpeg.dll",
    ])
      add(name, true);
    for (const name of [
      "chrome_100_percent.pak",
      "chrome_200_percent.pak",
      "chrome_elf.dll",
      "libEGL.dll",
      "libGLESv2.dll",
      "d3dcompiler_47.dll",
      "dxcompiler.dll",
      "dxil.dll",
      "vulkan-1.dll",
      "vk_swiftshader.dll",
      "vk_swiftshader_icd.json",
    ])
      add(name);
  }
  let remaining = 1024 * 1024 * 1024;
  const hashes = files.sort().map((name) => {
    const file = join(root, name);
    if (relative(root, file) !== name) throw Error("entry_invalid");
    const data = bytes(file);
    if (!data.length && /\.(?:dat|pak|dll|bin|exe)$/i.test(name)) throw Error("companion_missing");
    remaining -= data.length;
    if (remaining < 0) throw Error("entry_invalid");
    if (name === join("resources", "app.asar")) checkArchive(data);
    const fingerprint = sha(data);
    if (folder) {
      const target = join(folder, name);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data, { flag: "wx" });
      if (sha(bytes(target)) !== fingerprint) throw Error("binary_digest_mismatch");
    }
    return [name, fingerprint];
  });
  const digest = sha(JSON.stringify([entry.kind, entry.binaryDigest, hashes]));
  if (entry.bundleDigest !== undefined && digest !== entry.bundleDigest)
    throw Error("binary_digest_mismatch");
  return digest;
}
export function resolveInstallation(id: Id, env: NodeJS.ProcessEnv = process.env): Installation {
  const key = "TORCHLING_" + id.toUpperCase();
  const legacy =
    id !== "codex" && env.TORCHLING_AGENT_ID && selected(env).size === 1 && selected(env).has(id);
  const pin = env[key + "_SHA256"] ?? (legacy ? env.TORCHLING_ACP_SHA256 : undefined);
  const requested =
    env[key] ?? env[key + "_BINARY"] ?? (legacy ? env.TORCHLING_ACP_BINARY : undefined);
  const win = process.platform === "win32";
  const names = drivers[id].names.map((n) => n + (win ? ".exe" : ""));
  function candidate(binary: string, source: Installation["source"]) {
    if (/\.cmd$/i.test(binary)) throw Error("shim_only");
    const file = basename(binary).toLowerCase();
    const kind =
      id === "cursor" && file === "node.exe"
        ? "cursor-node"
        : id === "dsh" && file === "deepseek harness.exe"
          ? "dsh-electron"
          : "native";
    if (kind === "native" && !names.includes(file)) throw Error("entry_invalid");
    const binaryDigest = nativeDigest(binary);
    if (pin !== undefined && pin !== binaryDigest) throw Error("binary_digest_mismatch");
    const entry: Installation = {
      binary,
      source,
      binaryDigest,
      kind,
      pinned: pin === binaryDigest,
    };
    entry.bundleDigest = bundle(entry);
    const expected = env[key + "_BUNDLE_SHA256"];
    if (expected !== undefined && expected !== entry.bundleDigest)
      throw Error("binary_digest_mismatch");
    if (entry.bundleDigest && !expected) entry.pinned = false;
    return entry;
  }
  if (requested !== undefined) {
    if (!isAbsolute(requested) || requested.startsWith("\\\\")) throw Error("entry_invalid");
    if (!existsSync(requested)) throw Error("entry_missing");
    return candidate(requested, "explicit");
  }
  let shim = false;
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(dir) || dir.startsWith("\\\\") || resolve(dir) !== dir) continue;
    if (win && drivers[id].names.some((n) => existsSync(join(dir, n + ".cmd")))) shim = true;
    for (const name of names) {
      const path = join(dir, name);
      if (existsSync(path)) return candidate(path, "path");
    }
  }
  if (win) {
    const npm = env.APPDATA && join(env.APPDATA, "npm", "node_modules");
    const local = env.LOCALAPPDATA;
    const fixed = {
      codex:
        npm &&
        join(
          npm,
          "@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe",
        ),
      xiaomi: npm && join(npm, "@mimo-ai/cli/vendor/mimo.exe"),
      dsh: local && join(local, "Programs/DeepSeek Harness/DeepSeek Harness.exe"),
      cursor: undefined,
      claude_code: undefined,
      gemini_cli: undefined,
    }[id];
    if (fixed && existsSync(fixed)) return candidate(fixed, "standard");
    if (id === "cursor" && local) {
      const parent = join(local, "cursor-agent", "versions");
      if (existsSync(parent)) {
        readonlyRoot(parent);
        const versions = readdirSync(parent)
          .filter((v) => /^\d{4}\.\d{1,2}\.\d{1,2}(?:-[\w.-]+)?$/.test(v))
          .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
          .slice(0, 32);
        for (const version of versions) {
          const dir = join(parent, version);
          if (!existsSync(join(dir, "index.js")) || !existsSync(join(dir, "node.exe"))) continue;
          try {
            return candidate(join(dir, "node.exe"), "standard");
          } catch (error) {
            if (error instanceof Error && error.message === "binary_digest_mismatch") throw error;
          }
        }
        if (versions.length) throw Error("entry_invalid");
      }
    }
  }
  throw Error(shim ? "shim_only" : "entry_missing");
}
