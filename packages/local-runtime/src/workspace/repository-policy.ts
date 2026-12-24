import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { inside } from "./attempt.js";
import type { Root } from "./readonly.js";
import { checkRoot, exactFile } from "./readonly.js";

const projectRule =
  /^(?:AGENTS(?:\.override)?\.md|CLAUDE.*\.md|GEMINI\.md|\.cursorrules|\.agents|\.claude|\.gemini|\.cursor|\.codex|\.mimocode|\.mimo|\.dsh|\.mcp\.json|SKILL\.md)$/i;
const sensitive =
  /^(?:\.git|\.env.*|\.ssh|\.aws|\.kube|\.gnupg|\.azure|\.config|\.netrc|\.npmrc|\.pypirc|auth\.json|credentials?.*|id_(?:rsa|dsa|ecdsa|ed25519).*|.*\.(?:pem|pfx|key|p12|ppk|jks|keystore|kdbx|private))$/i;

export function protectedPath(path: string) {
  const normalized = path.normalize("NFKC").replaceAll("\\", "/");
  return (
    normalized.split("/").some((p) => projectRule.test(p) || sensitive.test(p)) ||
    /(?:^|\/)\.github\/copilot-instructions\.md(?:\/|$)/i.test(normalized)
  );
}

// Each synchronous PowerShell startup otherwise stalls renewal processing during approval.
const verifier = new AsyncLocalStorage<{ path: string; sha256: string }>();
export function withJobVerifier<T>(host: { path: string; sha256: string }, run: () => T) {
  return verifier.run(host, run);
}

// lstat on Windows does not expose arbitrary reparse tags. Walk without
// descending into ANY reparse point. Only a base64 path crosses stdin.
export function checkAttributes(root: string, tree: boolean) {
  if (process.platform !== "win32") return;
  const system = process.env.SystemRoot;
  if (!system) throw Error("repository_unverified");
  const host = verifier.getStore();
  if (host) {
    if (
      createHash("sha256")
        .update(exactFile(host.path, 512 * 1024 * 1024))
        .digest("hex") !== host.sha256
    )
      throw Error("host_unverified");
    const result = execFileSync(host.path, ["attributes", tree ? "all" : "one"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
      cwd: system,
      env: { SystemRoot: system, WINDIR: system },
      input: Buffer.from(root).toString("base64") + "\n",
      stdio: ["pipe", "pipe", "ignore"],
    });
    if (result !== "ok") throw Error("repository_unverified");
    return;
  }
  const script = [
    "$ErrorActionPreference='Stop'",
    "$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine()))",
    "function Test-PlainEntry([string]$path){$a=[IO.File]::GetAttributes($path);if($a -band [IO.FileAttributes]::ReparsePoint){throw 'link'};return ($a -band [IO.FileAttributes]::Directory)}",
    "for($a=$p;$a;$a=[IO.Path]::GetDirectoryName($a)){[void](Test-PlainEntry $a)}",
    ...(tree
      ? [
          "$script:n=0",
          "function Test-PlainTree([string]$path,[int]$depth){if($depth -gt 48){throw 'depth'};foreach($f in [IO.Directory]::EnumerateFileSystemEntries($path)){if((++$script:n) -gt 8192){throw 'size'};if(Test-PlainEntry $f){Test-PlainTree $f ($depth+1)}}}",
          "Test-PlainTree $p 0",
        ]
      : []),
    "[Console]::Write('ok')",
  ].join(";");
  const result = execFileSync(
    join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
      cwd: system,
      env: { SystemRoot: system, WINDIR: system },
      input: Buffer.from(root).toString("base64") + "\n",
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  if (result !== "ok") throw Error("repository_unverified");
}

// Only a reviewed, existing plain file or a new leaf in a verified directory
// is eligible for a separate approval. Absolute paths, streams and aliases fail.
export function safeWriteTarget(cwd: string, path: string) {
  try {
    if (
      !path ||
      protectedPath(path) ||
      path
        .split(/[\\/]/)
        .some(
          (p) =>
            !p ||
            p === "." ||
            /[~*?"<>|]/.test(p) ||
            /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(p),
        )
    )
      return false;
    const file = inside(cwd, path);
    if (
      file === cwd ||
      realpathSync.native(cwd) !== cwd ||
      realpathSync.native(dirname(file)) !== dirname(file)
    )
      return false;
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (
      stat &&
      (!stat.isFile() || stat.nlink !== 1 || relative(file, realpathSync.native(file)) !== "")
    )
      return false;
    checkAttributes(stat ? file : dirname(file), false);
    return true;
  } catch {
    return false;
  }
}

function permittedConfig(name: string, text: string) {
  if (name.endsWith(".git/config") || name.endsWith(".git/config.worktree")) {
    // Includes, aliases, filters and external helpers cannot be evaluated safely.
    return !/\\\r?\n|fsmonitor|sshcommand|hookspath|askpass|(?:^|[.\s])helper\b|(?:^|\s)(?:command|proxycommand|editor|pager|external|textconv)\s*=|\[\s*(?:include(?:if)?|alias|filter|diff|merge|credential)(?:\s|[.\]])/im.test(
      text,
    );
  }
  if (name.endsWith(".codex/config.toml")) {
    return text
      .split(/\r?\n/)
      .every((line) =>
        /^\s*(?:#.*|(?:model|model_reasoning_effort|personality)\s*=\s*["'][\w.-]+["']\s*(?:#.*)?)?$/.test(
          line,
        ),
      );
  }
  const data: unknown = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  if (name.endsWith(".mcp.json"))
    return Object.entries(data).every(
      ([k, v]) =>
        k === "mcpServers" &&
        v &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        Object.keys(v).length === 0,
    );
  return Object.entries(data).every(
    ([k, v]) =>
      ["language", "theme", "model"].includes(k) &&
      typeof v === "string" &&
      /^[\w .-]{1,64}$/.test(v),
  );
}

function skillName(text: string, fallback: string) {
  const header = text.replaceAll("\r\n", "\n");
  if (!header.startsWith("---\n")) return fallback;
  const end = header.indexOf("\n---", 4);
  if (end < 0) throw Error();
  const fields = header.slice(4, end);
  // Do not resolve YAML tags, aliases, escapes or folded identifiers.
  if (/\\|[&*!{}]|<<:|^[ \t]*['"](?:name|id|key)['"]/im.test(fields)) throw Error();
  const names = fields.split("\n").filter((line) => /^\s*(?:name|id|key)\s*:/i.test(line));
  if (!names.length) return fallback;
  const name =
    names.length === 1 &&
    names[0]?.match(/^\s*(?:name|id|key)\s*:\s*['"]?([\p{L}\p{N}_.:-]+)['"]?\s*$/iu)?.[1];
  if (!name) throw Error();
  return name.normalize("NFKC").toLowerCase();
}

export function preflightRepository(
  root: Root,
  authorized = false,
  trusted: ReadonlyMap<string, string> = new Map(),
) {
  try {
    checkRoot(root);
    checkAttributes(root.path, true);
    const rules = new Map<string, string>(),
      hashes = new Set(trusted.values());
    const projects: string[] = [],
      conflicts: { keyDigest: string; platformDigest: string; ignoredDigest: string }[] = [];
    let budget = 2097152,
      entries = 0;
    function walk(dir: string, depth: number) {
      if (depth > 48) throw Error();
      const before = lstatSync(dir, { bigint: true });
      for (const item of readdirSync(dir, { withFileTypes: true })) {
        if (++entries > 8192 || item.isSymbolicLink()) throw Error();
        const rel = relative(root.path, join(dir, item.name));
        const path = inside(root.path, rel);
        const stat = lstatSync(path);
        const name = rel.normalize("NFKC").split(sep).join("/").toLowerCase();
        const config =
          /(?:^|\/)(?:\.claude\/settings[^/]*\.json|\.codex\/config\.toml|\.mcp\.json|\.git\/config(?:\.worktree)?)$/.test(
            name,
          );
        if (stat.isDirectory()) {
          if (config || !item.isDirectory()) throw Error();
          walk(path, depth + 1);
          continue;
        }
        if (!stat.isFile() || stat.nlink !== 1 || /(?:^|\/)\.git$/.test(name)) throw Error();
        const skill = /(?:^|\/)skill\.md$/.test(name);
        if (
          !config &&
          !skill &&
          !projectRule.test(item.name) &&
          !name.endsWith(".github/copilot-instructions.md")
        )
          continue;
        const bytes = exactFile(path, Math.min(131072, budget));
        budget -= bytes.length;
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (text.includes("\0")) throw Error();
        if (config) {
          if (!permittedConfig(name, text)) throw Error();
          continue;
        }
        const hash = createHash("sha256").update(bytes).digest("hex");
        const key = skill ? skillName(text, name.split("/").at(-2) ?? "skill") : name;
        const platform = trusted.get(key);
        if (platform && !/^[a-f0-9]{64}$/.test(platform)) throw Error();
        if (authorized && platform && platform !== hash) {
          conflicts.push({
            keyDigest: createHash("sha256").update(key).digest("hex"),
            platformDigest: platform,
            ignoredDigest: hash,
          });
          continue;
        }
        const expected = platform ?? rules.get(key);
        if (
          (expected && expected !== hash) ||
          (/^(?:platform|org):/i.test(key) && trusted.get(key) !== hash)
        )
          throw Error();
        rules.set(key, hash);
        if (authorized && !hashes.has(hash)) projects.push(hash);
        hashes.add(hash);
      }
      const after = lstatSync(dir, { bigint: true });
      if (before.dev !== after.dev || before.ino !== after.ino || before.ctimeNs !== after.ctimeNs)
        throw Error();
    }
    walk(root.path, 0);
    checkRoot(root);
    return { projectRuleDigests: projects.sort(), conflicts };
  } catch {
    throw Error("repository_policy_denied");
  }
}
