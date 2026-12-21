import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
export function inside(root: string, resource: string) {
  if (
    isAbsolute(resource) ||
    resource.includes(":") ||
    /\p{Cc}/u.test(resource) ||
    resource.split(/[\\/]/).some((part) => part === ".." || /[. ]$/.test(part))
  )
    throw Error("unsafe path");
  const base = realpathSync.native(root),
    target = resolve(base, resource);
  const suffix = relative(base, target);
  if (suffix.startsWith("..") || isAbsolute(suffix)) throw Error("outside workspace");
  let current = base;
  for (const part of suffix.split(sep)) {
    current = join(current, part);
    try {
      if (
        lstatSync(current).isSymbolicLink() ||
        realpathSync.native(current).toLowerCase() !== current.toLowerCase()
      )
        throw Error("linked resource");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
  return target;
}
type Grant = {
  spaceId: string;
  repository: string;
  root: string;
  isolated: boolean;
  canRead: boolean;
  canWrite: boolean;
  canSend: boolean;
};
export async function createAttempt(grant: Grant, spaceId: string, repository: string) {
  const repo = realpathSync.native(repository);
  if (
    spaceId !== grant.spaceId ||
    repo !== realpathSync.native(grant.repository) ||
    !grant.isolated ||
    !grant.canRead ||
    !grant.canWrite ||
    !grant.canSend
  )
    throw Error("sandbox or authorization unavailable");
  const root = realpathSync.native(grant.root),
    id = randomUUID();
  const folder = join(root, id);
  const workspace = join(folder, "work");
  const canonical = createHash("sha256").update(workspace.toLowerCase()).digest("hex");
  const locks: string[] = [];
  function take(path: string) {
    writeFileSync(path, id, { flag: "wx" });
    locks.push(path);
  }
  function unlock() {
    for (const path of locks) {
      if (readFileSync(path, "utf8") !== id) throw Error("ownership lost");
      unlinkSync(path);
    }
  }
  const server = createServer((socket) => socket.destroy());
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "core.hooksPath=NUL", "-C", repo, ...args], {
      encoding: "utf8",
      windowsHide: true,
    }).trim();
  try {
    for (const slot of [0, 1]) {
      try {
        take(join(root, `slot-${slot}`));
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
    }
    if (!locks.length) throw Error("slots occupied");
    take(join(root, `${canonical}.lock`));
    mkdirSync(folder);
    const temp = join(folder, "tmp"),
      cache = join(folder, "cache"),
      db = join(folder, "test.sqlite");
    mkdirSync(temp);
    mkdirSync(cache);
    writeFileSync(db, "", { flag: "wx" });
    const base = git("rev-parse", "--verify", "HEAD");
    const branch = `local/${id}`;
    git("worktree", "add", "--quiet", "-b", branch, workspace, base);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("port unavailable");
    return {
      workspace,
      branch,
      port: address.port,
      base,
      cache,
      temp,
      db,
      lock: canonical,
      server,
      async release(exited: () => Promise<boolean>) {
        if (!(await exited())) return false;
        if (server.listening) {
          server.close();
          await once(server, "close");
        }
        const test = createServer();
        test.listen(address.port, "127.0.0.1");
        try {
          await once(test, "listening");
        } catch {
          return false;
        }
        test.close();
        await once(test, "close");
        if (locks.some((path) => readFileSync(path, "utf8") !== id)) return false;
        unlock();
        return locks.every((path) => !existsSync(path));
      },
    };
  } catch (e) {
    if (server.listening) server.close();
    unlock();
    throw e;
  }
}
