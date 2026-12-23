import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { checkRoot, readonlyRoot } from "./readonly.js";
import { preflightRepository, protectedPath } from "./repository-policy.js";

const active = new Set<string>();
function contains(base: string, target: string) {
  const rel = relative(base, target);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
}
export function rejectOverlap(path: string, installation: string) {
  if (contains(path, installation) || contains(installation, path)) throw Error("root_rejected");
}
export function fullAccessRoot(path: string, host: string) {
  if (
    process.platform !== "win32" ||
    process.arch !== "x64" ||
    !/^[A-Za-z]:\\[^\\]/.test(path) ||
    protectedPath(path) ||
    path.includes("\0")
  )
    throw Error("root_rejected");
  const root = readonlyRoot(path);
  const env = process.env,
    local = env.LOCALAPPDATA;
  if (!local || !env.SystemRoot || contains(path, homedir()) || contains(path, tmpdir()))
    throw Error("root_rejected");
  for (const dir of [
    env.SystemRoot,
    env.ProgramFiles,
    env["ProgramFiles(x86)"],
    env.ProgramData,
    join(local, "Torchling"),
    join(local, "Programs"),
    join(local, "cursor-agent"),
    existsSync(join(dirname(host), "..", "VERSION.json")) ? dirname(dirname(host)) : dirname(host),
    ...["CODEX", "XIAOMI", "CURSOR", "DSH"].flatMap((id) => {
      const entry = env["TORCHLING_" + id] ?? env["TORCHLING_" + id + "_BINARY"];
      return entry && isAbsolute(entry) ? [dirname(entry)] : [];
    }),
    dirname(process.execPath),
    ...[".codex", ".mimocode", ".cursor", ".dsh"].map((name) => join(homedir(), name)),
  ]) {
    if (dir) rejectOverlap(path, dir);
  }
  const key = execFileSync(host, ["root", path], {
    cwd: dirname(host),
    windowsHide: true,
    encoding: "utf8",
    timeout: 4000,
    stdio: ["ignore", "pipe", "ignore"],
    env: { SystemRoot: env.SystemRoot, WINDIR: env.SystemRoot },
  }).trim();
  if (!/^[0-9a-f]{24}$/.test(key)) throw Error("root_rejected");
  checkRoot(root);
  return Object.freeze({ ...root, key });
}
export type NativeRoot = ReturnType<typeof fullAccessRoot>;
export function lockWorkspace(root: NativeRoot) {
  checkRoot(root);
  preflightRepository(root, true);
  if (active.has(root.key)) throw Error("workspace busy");
  active.add(root.key);
  let held = true;
  return () => {
    if (held) active.delete(root.key);
    held = false;
  };
}
