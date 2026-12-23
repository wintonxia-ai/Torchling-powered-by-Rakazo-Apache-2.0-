import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { digest } from "../transport/protocol.js";
import { inside } from "./attempt.js";
import { protectedPath } from "./repository-policy.js";

function safe(path: string, folder: boolean) {
  const stat = lstatSync(path, { bigint: true });
  if (
    stat.isSymbolicLink() ||
    realpathSync.native(path) !== path ||
    (folder ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n)
  )
    throw Error("unsafe resource");
  return stat;
}
export function readonlyRoot(path: string) {
  if (
    !isAbsolute(path) ||
    path.startsWith("\\\\") ||
    resolve(path) !== path ||
    path === parse(path).root ||
    path.includes("\n") ||
    path.includes("\r")
  )
    throw Error("local directory required");
  let current = parse(path).root;
  for (const part of relative(current, path).split(sep)) {
    if (/[:]|[. ]$/.test(part)) throw Error("invalid directory");
    current = join(current, part);
    safe(current, true);
  }
  const stat = safe(path, true);
  const ref = digest([path, String(stat.dev), String(stat.ino), String(stat.birthtimeNs)]);
  return Object.freeze({ path, ref });
}
export type Root = ReturnType<typeof readonlyRoot>;
export function checkRoot(root: Root) {
  if (readonlyRoot(root.path).ref !== root.ref) throw Error("root changed");
}
function withExactFile<T>(path: string, limit: number, read: (fd: number, size: number) => T) {
  const before = safe(path, false);
  const fd = openSync(path, "r");
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (
      !opened.isFile() ||
      opened.size > limit ||
      opened.ctimeNs !== before.ctimeNs ||
      opened.ino !== before.ino ||
      opened.dev !== before.dev ||
      opened.nlink !== 1n
    )
      throw Error("file changed");
    const result = read(fd, Number(opened.size));
    const after = safe(path, false);
    if (
      after.ino !== opened.ino ||
      after.dev !== opened.dev ||
      after.ctimeNs !== opened.ctimeNs ||
      opened.size !== after.size
    )
      throw Error("file changed");
    return result;
  } finally {
    closeSync(fd);
  }
}
export function exactFile(path: string, limit: number) {
  return withExactFile(path, limit, (fd, size) => {
    const bytes = readFileSync(fd);
    if (bytes.length !== size) throw Error("file changed");
    return bytes;
  });
}

type CodeModeHost = { install: Root; sha256?: string };

function stageCodeModeHost(folder: string, { install, sha256 }: CodeModeHost) {
  const name = "codex-code-mode-host.exe";
  const target = join(folder, name);
  const chunk = Buffer.alloc(1024 * 1024);
  function fingerprint(path: string, output?: number) {
    return withExactFile(path, 512 * 1024 * 1024, (fd, size) => {
      if (!size) throw Error("empty code-mode host");
      const hash = createHash("sha256");
      for (let left = size; left > 0; ) {
        const count = readSync(fd, chunk, 0, Math.min(left, chunk.length), null);
        if (!count) throw Error("code-mode host changed");
        const bytes = chunk.subarray(0, count);
        hash.update(bytes);
        if (output !== undefined) writeFileSync(output, bytes);
        left -= count;
      }
      return hash.digest("hex");
    });
  }
  checkRoot(install);
  const output = openSync(target, "wx");
  let source: string;
  try {
    source = fingerprint(join(install.path, name), output);
  } finally {
    closeSync(output);
  }
  checkRoot(install);
  if ((sha256 !== undefined && source !== sha256.toLowerCase()) || fingerprint(target) !== source)
    throw Error("unapproved code-mode host");
  return source;
}

export function snapshotReadonly(
  root: Root,
  engine: Buffer,
  empty = false,
  companion?: CodeModeHost,
  privateStage?: { base: string; reserve: (job: string) => void },
) {
  checkRoot(root);
  if (!empty && protectedPath(root.path)) throw Error("protected root");
  const job = randomUUID(),
    base = privateStage?.base ?? realpathSync.native(tmpdir()),
    folder = join(base, `tl-${job}`),
    work = join(folder, "work"),
    exe = join(folder, "engine.exe");
  const rel = relative(root.path, folder);
  if (!rel.startsWith(`..${sep}`) && !isAbsolute(rel)) throw Error("nested snapshot");
  if (privateStage) privateStage.reserve(job);
  else mkdirSync(folder);
  const marker = safe(folder, true);
  function release() {
    const now = safe(folder, true);
    if (marker.dev !== now.dev || marker.ino !== now.ino || folder !== join(base, `tl-${job}`))
      throw Error("snapshot drift");
    rmSync(folder, { recursive: true, maxRetries: 3 });
  }
  try {
    mkdirSync(work);
    const state = join(folder, "state");
    mkdirSync(state);
    writeFileSync(exe, engine, { flag: "wx" });
    const companionDigest = companion && stageCodeModeHost(folder, companion);
    let budget = 32 * 1024 * 1024,
      entries = 0;
    function walk(prefix: string) {
      const source = prefix ? inside(root.path, prefix) : root.path;
      const before = safe(source, true);
      for (const item of readdirSync(source, { withFileTypes: true })) {
        if (++entries > 2048 || item.isSymbolicLink()) throw Error("unsafe snapshot");
        if (
          protectedPath(join(prefix, item.name)) ||
          /^(?:\.git|\.env.*|\.ssh|\.aws|\.codex|\.npmrc|\.config|auth\.json|\.mcp\.json|\.claude|\.gemini|\.cursor(?:-agent)?|\.mimocode|\.mimo|\.deepseek|\.dsh|DeepSeek Harness|\.netrc|\.gnupg|\.azure|\.kube|credentials?.*|.*\.(?:pem|pfx|key|p12)|id_rsa|node_modules)$/i.test(
            item.name,
          )
        )
          continue;
        const path = join(prefix, item.name);
        const input = inside(root.path, path),
          output = inside(work, path);
        if (item.isDirectory()) {
          mkdirSync(output);
          walk(path);
        } else {
          const bytes = exactFile(input, budget);
          budget -= bytes.length;
          writeFileSync(output, bytes, { flag: "wx" });
        }
      }
      const after = safe(source, true);
      if (before.ino !== after.ino || before.dev !== after.dev || before.ctimeNs !== after.ctimeNs)
        throw Error("source changed");
    }
    if (!empty) walk("");
    checkRoot(root);
    return { job, folder, work, state, exe, companionDigest, release };
  } catch (error) {
    release();
    throw error;
  }
}
