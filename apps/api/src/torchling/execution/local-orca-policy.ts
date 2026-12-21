import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { ClientError } from "@rakazo/core";

function deny(): never {
  throw new ClientError("FORBIDDEN", "此目录不在可执行范围内", "FORBIDDEN_WORKSPACE_ROOT");
}
const fold = (s: string) =>
  path.normalize(s).replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
function inside(root: string, target: string) {
  const r = path.relative(root, target);
  return !path.isAbsolute(r) && r !== ".." && !r.startsWith(`..${path.sep}`);
}
function canonical(input: string) {
  if (
    !path.isAbsolute(input) ||
    /^(?:\\\\|\/\/)/.test(input) ||
    Array.from(input).some((c) => c.charCodeAt(0) < 32)
  )
    deny();
  if (
    process.platform === "win32" &&
    (!/^[a-z]:[\\/]/i.test(input) || input.slice(2).includes(":"))
  )
    deny();
  const root = path.parse(input).root;
  const pieces = input.slice(root.length).split(/[\\/]/).filter(Boolean);
  if (
    !pieces.length ||
    pieces.some(
      (n) =>
        /[. ]$/.test(n) ||
        /^(?:\.orca|\.ssh|\.aws|\.config|\.gnupg|\.git|windows|system32|program files(?: \(x86\))?|programdata|\$recycle\.bin|system volume information)$/i.test(
          n,
        ),
    )
  )
    deny();
  const normalized = path.resolve(input);
  const value = fold(normalized);
  const home = fold(homedir());
  if (
    value === home ||
    /^[a-z]:\/users(?:\/[^/]+)?$/i.test(value) ||
    /^\/(?:etc|root|sys|proc|dev|usr|bin|sbin|var|boot|lib|run|system|library)(?:\/|$)/.test(value)
  )
    deny();
  for (const base of [
    process.env.APPDATA,
    process.env.LOCALAPPDATA,
    process.env.SystemRoot,
    process.env.ProgramData,
    process.env.ProgramFiles,
  ]) {
    if (base && (value === fold(base) || value.startsWith(`${fold(base)}/`))) deny();
  }
  let p = root;
  for (const piece of pieces) {
    p = path.join(p, piece);
    const stat = lstatSync(p);
    if (stat.isSymbolicLink() || !stat.isDirectory() || fold(realpathSync.native(p)) !== fold(p))
      deny();
  }
  return realpathSync.native(normalized);
}
export function allowedRoots() {
  if (process.env.TORCHLING_LOCAL_ORCA_HOST !== "1" || process.env.NODE_ENV === "production")
    return [];
  try {
    const raw = process.env.TORCHLING_LOCAL_ORCA_ALLOWED_ROOTS?.split(path.delimiter);
    if (!raw?.length || raw.some((s) => !s || s !== s.trim())) return [];
    const roots = raw.map(canonical);
    return roots.some((r, i) => roots.some((t, j) => i !== j && inside(t, r))) ? [] : roots;
  } catch (error) {
    if (error instanceof ClientError || (error instanceof Error && "code" in error)) return [];
    throw error;
  }
}
export function localOrcaHostEnabled() {
  return allowedRoots().length > 0;
}
export function assertAllowedWorkspacePath(raw: string) {
  const roots = allowedRoots();
  if (!roots.some((r) => inside(r, raw))) deny();
  try {
    const target = canonical(raw);
    if (roots.some((r) => inside(r, target))) return target;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
  return deny();
}

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
export function cleanText(value: string) {
  return (
    !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value.replace(/[\r\n\t]/g, "")) &&
    !/(?:-----BEGIN [A-Z ]*PRIVATE KEY|(?:api[_-]?key|password|secret|token|authorization)\s*[:=]\s*\S+|bearer\s+\S{12,}|sk-[a-zA-Z0-9_-]{16,}|[a-z]+:\/\/[^\s/]+:[^\s/]+@)/i.test(
      value,
    )
  );
}
function regular(file: string) {
  const st = lstatSync(file);
  if (
    st.isSymbolicLink() ||
    realpathSync.native(file) !== file ||
    (!st.isDirectory() && (!st.isFile() || st.nlink !== 1))
  )
    deny();
  return st;
}
export function readSafe(file: string, limit: number) {
  const first = regular(file);
  if (!first.isFile() || first.size > limit) deny();
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (
      !opened.isFile() ||
      opened.ino !== first.ino ||
      opened.dev !== first.dev ||
      opened.size !== first.size ||
      opened.nlink !== 1
    )
      deny();
    const bytes = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!n) deny();
      offset += n;
    }
    const end = regular(file);
    if (
      end.size !== bytes.length ||
      end.ino !== first.ino ||
      end.dev !== first.dev ||
      end.ctimeMs !== first.ctimeMs
    )
      deny();
    return bytes;
  } finally {
    closeSync(fd);
  }
}
type Entry = { path: string; bytes: number; sha256: string };
export type Inventory = { files: Entry[]; internal: string };
const internal = /^\.torchling-order-[a-f0-9-]{36}\.json$/;
const privateName =
  /^(?:\.env(?:\..*)?|\.orca|\.ssh|\.aws|\.gnupg|\.config|\.npmrc|\.netrc|\.pypirc|\.git|\.gitmodules|\.git-credentials|\.codex|\.vscode|\.idea|id_(?:rsa|dsa|ed25519)|secrets?(?:\..*)?|credentials?(?:\..*)?|.*\.(?:key|pem|pfx|p12|kdbx|jks|sqlite|db))$/i;
// A bounded inspection of a trusted, dedicated tree. Never return file bodies or follow links.
export function inventory(root: string): Inventory {
  if (assertAllowedWorkspacePath(root) !== root || !regular(path.join(root, ".git")).isDirectory())
    deny();
  const files: Entry[] = [],
    reserved: Entry[] = [];
  let total = 0,
    count = 0;
  function visit(folder: string, prefix: string, depth: number) {
    if (depth > 12) deny();
    const dir = regular(folder);
    if (!dir.isDirectory()) deny();
    for (const name of readdirSync(folder).sort()) {
      const full = path.join(folder, name),
        key = prefix + name;
      if (
        ++count > 2500 ||
        !inside(root, full) ||
        Buffer.byteLength(key) > 240 ||
        /[\\:<>"|?*]|[ .]$|[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(name) ||
        !cleanText(name)
      )
        deny();
      const entry = regular(full);
      if (!prefix && name === ".git" && entry.isDirectory()) continue;
      if (privateName.test(name)) deny();
      if (entry.isDirectory()) {
        visit(full, key + "/", depth + 1);
        continue;
      }
      total += entry.size;
      if (total > 64 * 1024 * 1024) deny();
      const bytes = readSafe(full, 8 * 1024 * 1024);
      const item = { path: key, bytes: bytes.length, sha256: sha(bytes) };
      if (internal.test(key)) reserved.push(item);
      else files.push(item);
    }
    const end = regular(folder);
    if (dir.ino !== end.ino || dir.ctimeMs !== end.ctimeMs) deny();
  }
  visit(root, "", 0);
  return { files, internal: sha(JSON.stringify(reserved)) };
}
export function changes(before: Inventory, after: Inventory) {
  if (before.internal !== after.internal) deny();
  const old = new Map(before.files.map((f) => [f.path, f]));
  const items: (Entry & { change: "added" | "modified" | "deleted"; previousSha256?: string })[] =
    [];
  for (const item of after.files) {
    const first = old.get(item.path);
    if (!first) items.push({ ...item, change: "added" });
    else if (first.sha256 !== item.sha256)
      items.push({ ...item, change: "modified", previousSha256: first.sha256 });
    old.delete(item.path);
  }
  for (const item of old.values()) items.push({ ...item, change: "deleted" });
  if (
    !items.length ||
    items.length > 32 ||
    items.reduce((n, x) => n + x.path.length + 108, 0) > 7550
  )
    deny();
  return items;
}
