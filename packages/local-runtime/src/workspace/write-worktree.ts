import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { digest } from "../transport/protocol.js";
import { inside } from "./attempt.js";
import type { Root } from "./readonly.js";
import { checkRoot, exactFile, readonlyRoot } from "./readonly.js";
import { checkAttributes, preflightRepository, protectedPath } from "./repository-policy.js";

const limit = 32 * 1024 * 1024;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
function reject(): never {
  throw Error("worktree_unverified");
}
function checkPath(name: string) {
  if (
    !name ||
    name.includes("\\") ||
    name
      .split("/")
      .some(
        (p) =>
          !p ||
          p === "." ||
          p === ".." ||
          /[~:*?"<>|]|[. ]$|\p{Cc}/u.test(p) ||
          /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p),
      )
  )
    reject();
}
function head(repo: Root) {
  checkRoot(repo);
  const head = exactFile(join(repo.path, "HEAD"), 1024).toString().trim();
  if (!head.startsWith("ref: ")) return head;
  const ref = head.slice(5);
  if (!/^refs\/heads\/[\w./-]+$/.test(ref)) reject();
  const path = inside(repo.path, ref);
  if (existsSync(path)) return exactFile(path, 128).toString().trim();
  return exactFile(join(repo.path, "packed-refs"), 1048576)
    .toString()
    .split(/\r?\n/)
    .find((line) => line.endsWith(" " + ref))
    ?.split(" ")[0];
}
function inventory(root: Root) {
  checkRoot(root);
  checkAttributes(root.path, true);
  const entries = new Map<string, string>();
  let budget = limit;
  function walk(dir: string) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const name = relative(root.path, join(dir, item.name)).split(sep).join("/");
      checkPath(name);
      if (item.isSymbolicLink() || protectedPath(name)) reject();
      const path = inside(root.path, name);
      if (item.isDirectory()) walk(path);
      else {
        const data = exactFile(path, budget);
        budget -= data.length;
        entries.set(name, sha(data));
      }
    }
  }
  walk(root.path);
  checkRoot(root);
  return entries;
}
type Binding = {
  job: string;
  rootRef: string;
  baseCommit: string;
  folderRef: string;
  workRef: string;
  metaRef: string;
  repoRef: string;
  beforeDigest: string;
};
export type Recovery = { recoveryId: string; cleanupId: string };
function open(root: Root, base: Root, job: string, record: Buffer) {
  const binding: Binding = JSON.parse(record.toString());
  const folder = join(base.path, "tl-" + job);
  const work = join(folder, "work"),
    state = join(folder, "state"),
    meta = join(folder, "private");
  const original = { path: join(root.path, ".git"), ref: binding.repoRef };
  const tree = { path: work, ref: binding.workRef };
  const recoveryId = job,
    cleanupId = digest([base.ref, job, sha(record)]);
  function check() {
    checkRoot(base);
    checkRoot({ path: folder, ref: binding.folderRef });
    checkRoot(tree);
    checkRoot({ path: meta, ref: binding.metaRef });
    checkRoot(root);
    if (
      binding.job !== job ||
      binding.rootRef !== root.ref ||
      head(original) !== binding.baseCommit ||
      exactFile(join(meta, "HEAD"), 128).toString().trim() !== binding.baseCommit ||
      !exactFile(join(meta, "receipt"), 4096).equals(record)
    )
      reject();
  }
  check();
  const before = new Map<string, string>(
    JSON.parse(exactFile(join(meta, "before"), 1048576).toString()),
  );
  if (digest([...before]) !== binding.beforeDigest) reject();
  return {
    job,
    folder,
    work,
    state,
    meta,
    tree,
    check,
    recoveryId,
    cleanupId,
    baseCommit: binding.baseCommit,
    rootRef: root.ref,
    receipt() {
      check();
      const after = inventory(tree);
      const changes = [...new Set([...before.keys(), ...after.keys()])]
        .sort()
        .filter((name) => before.get(name) !== after.get(name))
        .map((name) => ({
          target: digest([root.ref, name]),
          kind: !before.has(name) ? "add" : !after.has(name) ? "delete" : "modify",
          before: before.get(name),
          after: after.get(name),
        }));
      check();
      const { baseCommit, rootRef } = binding;
      return {
        version: 1,
        baseCommit,
        rootRef,
        changes,
        patchDigest: digest({ baseCommit, rootRef, changes }),
        recoveryId,
        cleanupId,
      };
    },
    // Only the trusted host, after verified Job exit and explicit delivery acknowledgement.
    release(id: string) {
      if (id !== cleanupId) reject();
      check();
      checkAttributes(folder, true);
      check();
      rmSync(folder, { recursive: true, maxRetries: 3 });
    },
  };
}
export function recoverWriteWorktree(root: Root, base: Root, { recoveryId, cleanupId }: Recovery) {
  if (!/^[0-9a-f-]{36}$/.test(recoveryId)) reject();
  checkRoot(base);
  const meta = inside(base.path, "tl-" + recoveryId + "/private");
  checkAttributes(meta, false);
  const record = exactFile(join(meta, "receipt"), 4096);
  if (digest([base.ref, recoveryId, sha(record)]) !== cleanupId) reject();
  return open(root, base, recoveryId, record);
}

// A detached Git work tree with its own index and private, shallow object store.
// Never open the user's repository as a Git command directory or execute its config,
// hooks, checkout filters or credential helpers. Only read the fixed base objects.
export function createWriteWorktree(
  root: Root,
  baseCommit: string,
  git: string,
  base = readonlyRoot(realpathSync.native(tmpdir())),
  trusted?: ReadonlyMap<string, string>,
) {
  if (!/^[a-f0-9]{40}$/.test(baseCommit) || !isAbsolute(git) || protectedPath(root.path)) reject();
  const policy = preflightRepository(root, true, trusted);
  const repo = readonlyRoot(join(root.path, ".git"));
  const objects = readonlyRoot(join(repo.path, "objects"));
  if (
    head(repo) !== baseCommit ||
    existsSync(join(repo.path, "commondir")) ||
    ["alternates", "http-alternates"].some((f) => existsSync(join(objects.path, "info", f)))
  )
    reject();
  checkRoot(base);
  const job = randomUUID(),
    folder = join(base.path, "tl-" + job);
  const rel = relative(root.path, folder);
  if (!rel.startsWith(".." + sep) && !isAbsolute(rel)) reject();
  mkdirSync(folder);
  const anchor = readonlyRoot(folder);
  try {
    const meta = join(folder, "private"),
      work = join(folder, "work"),
      state = join(folder, "state");
    for (const dir of [meta, work, state]) mkdirSync(dir);
    function run(args: string[], input?: Buffer, source = false) {
      checkRoot(objects);
      return execFileSync(
        git,
        ["--git-dir=" + meta, "--work-tree=" + work, "-c", "core.protectNTFS=true", ...args],
        {
          input,
          cwd: folder,
          windowsHide: true,
          timeout: 10000,
          maxBuffer: limit + 1048576,
          stdio: ["pipe", "pipe", "ignore"],
          env: {
            SystemRoot: process.env.SystemRoot,
            HOME: meta,
            TEMP: meta,
            TMP: meta,
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
            GIT_TERMINAL_PROMPT: "0",
            GIT_NO_REPLACE_OBJECTS: "1",
            GIT_ALLOW_PROTOCOL: "",
            ...(source ? { GIT_OBJECT_DIRECTORY: objects.path } : {}),
          },
        },
      );
    }
    run(["init", "-q", "--template=", "--object-format=sha1"]);
    const ids = [
      baseCommit,
      run(["rev-parse", "--verify", baseCommit + "^{tree}"], undefined, true)
        .toString()
        .trim(),
    ];
    const listing = new TextDecoder("utf8", { fatal: true }).decode(
      run(["ls-tree", "-r", "-t", "-z", baseCommit], undefined, true),
    );
    const files = new Map<string, string>();
    for (const entry of listing.split("\0")) {
      if (!entry) continue;
      const m = /^(040000 tree|100(?:644|755) blob) ([0-9a-f]{40})\t(.+)$/.exec(entry);
      if (!m?.[2] || !m[3] || ids.length > 2048) reject();
      ids.push(m[2]);
      const name = m[3];
      checkPath(name);
      if (protectedPath(name) || name.split("/").includes("node_modules")) continue;
      if (m[1] === "040000 tree") mkdirSync(inside(work, name));
      else files.set(name, m[2]);
    }
    const input = (lines: string[]) => Buffer.from(lines.join("\n") + "\n");
    const pack = run(["pack-objects", "--stdout", "--no-reuse-delta"], input(ids), true);
    run(["index-pack", "--stdin"], pack);
    writeFileSync(join(meta, "shallow"), baseCommit + "\n", { flag: "wx" });
    run(["update-ref", "--no-deref", "HEAD", baseCommit]);
    run(["read-tree", baseCommit]);
    // No smudge filters or auto-discovered instruction files, even on Windows.
    const batch = files.size
      ? run(["cat-file", "--batch"], input([...files.values()]))
      : Buffer.alloc(0);
    let offset = 0;
    for (const [name, oid] of files) {
      const end = batch.indexOf(10, offset),
        header = batch.toString("ascii", offset, end);
      if (end < offset || !header.startsWith(oid + " blob ")) reject();
      const length = Number(header.split(" ")[2]);
      offset = end + 1 + length;
      if (!Number.isSafeInteger(length) || length < 0 || batch[offset] !== 10) reject();
      writeFileSync(inside(work, name), batch.subarray(end + 1, offset++), { flag: "wx" });
    }
    if (offset !== batch.length) reject();
    const tree = readonlyRoot(work),
      before = [...inventory(tree)];
    writeFileSync(join(meta, "before"), JSON.stringify(before), { flag: "wx" });
    const record = Buffer.from(
      JSON.stringify({
        job,
        rootRef: root.ref,
        repoRef: repo.ref,
        baseCommit,
        workRef: tree.ref,
        folderRef: anchor.ref,
        metaRef: readonlyRoot(meta).ref,
        beforeDigest: digest(before),
      }),
    );
    writeFileSync(join(meta, "receipt"), record, { flag: "wx" });
    return { ...open(root, base, job, record), policy };
  } catch {
    checkRoot(anchor);
    checkAttributes(folder, true);
    rmSync(folder, { recursive: true, maxRetries: 3 });
    reject();
  }
}
export type WriteWorktree = ReturnType<typeof createWriteWorktree>;
