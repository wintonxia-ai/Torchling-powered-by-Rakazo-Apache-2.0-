import { createHash, createHmac } from "node:crypto";
import { constants } from "node:fs";
import {
  access,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rmdir,
  statfs,
  unlink,
} from "node:fs/promises";
import { join } from "node:path";
import type { CadPartKind } from "@rakazo/contracts/cad-preview";
import { cadPartKind } from "@rakazo/contracts/cad-preview";
import { z } from "zod";
// @ts-expect-error The frozen host guard ships as standalone ESM without a declaration.
import { cacheKey, evictionPlan } from "../../../../scripts/stage-a/v1130/collab-guard.mjs";

const hex = z.string().regex(/^[a-f0-9]{64}$/);
export const cadLocation = z.strictObject({
  tenant: hex,
  version: z.int().positive(),
  key: hex,
  profile: hex,
  generation: z.uuid(),
});
export type CadLocation = z.infer<typeof cadLocation>;
export const cadRoot = "/srv/torchling/collab-cache";
export const maxCadCache = 50 * 2 ** 30,
  worstCadOutput = 64 * 2 ** 20;
const margin = 8 * 2 ** 20;
export function cadIdentity(
  secret: Uint8Array,
  version: number,
  org: string,
  doc: string,
  revision: string,
  digest: string,
  profile: string,
  generation: string,
) {
  if (secret.length < 32 || !org || org.trim() !== org || org.length > 160 || org.includes("\0"))
    throw Error("invalid cache identity");
  for (const id of [doc, revision]) z.uuid().parse(id);
  const key: string = cacheKey(secret, org, doc, revision, hex.parse(digest));
  const tenant = createHmac("sha256", secret)
    .update(JSON.stringify(["cad-tenant", org]))
    .digest("hex");
  return cadLocation.parse({ tenant, key, version, profile, generation });
}
export type CadCandidate = {
  key: string;
  org: string;
  bytes: number;
  lastUsed: number;
  active: boolean;
  reproducible: boolean;
  pinned: boolean;
};
export function cadVictims(
  entries: CadCandidate[],
  now: number,
  quota: number,
  used: number,
  reserved: number,
) {
  const tracked = entries.reduce((s, e) => s + e.bytes, 0);
  const budget = Math.min(quota, maxCadCache) - reserved - Math.max(0, used - tracked);
  if (
    ![budget, used, reserved].every(Number.isSafeInteger) ||
    quota <= 0 ||
    used < 0 ||
    reserved < 0 ||
    budget <= 0
  )
    return { remove: [], stop: true };
  const plan: { remove: string[]; stop: boolean } = evictionPlan(
    entries.map((e) => ({ ...e, kind: "derived" })),
    now,
    budget,
  );
  return plan;
}
export function cadCapacity(
  capacity: number,
  available: number,
  inodes: number,
  tenantBytes: number,
  tenantQuota: number,
  otherReserved = 0,
) {
  return (
    [capacity, available, inodes, tenantBytes, tenantQuota, otherReserved].every(
      (v) => Number.isSafeInteger(v) && v >= 0,
    ) &&
    capacity > 0 &&
    capacity <= maxCadCache &&
    available <= capacity &&
    inodes >= 32 &&
    available >= worstCadOutput + margin + otherReserved &&
    tenantBytes + worstCadOutput + margin <= Math.min(capacity, tenantQuota)
  );
}
export async function cadVolume() {
  const [mounts, dir, root, fs] = await Promise.all([
    readFile("/proc/self/mountinfo", "utf8"),
    lstat(cadRoot),
    lstat("/"),
    statfs(cadRoot),
  ]);
  const rows = mounts
    .split("\n")
    .map((x) => x.split(" "))
    .filter((x) => x[4] === cadRoot);
  const row = rows[0],
    capacity = fs.blocks * fs.bsize;
  if (
    !dir.isDirectory() ||
    (await realpath(cadRoot)) !== cadRoot ||
    dir.dev === root.dev ||
    rows.length !== 1 ||
    row?.[3] !== "/" ||
    !row[5]?.split(",").includes("rw") ||
    capacity <= 0 ||
    capacity > maxCadCache ||
    !Number.isSafeInteger(fs.bavail) ||
    fs.ffree <= 0
  )
    throw Error("capability_disabled");
  await access(cadRoot, constants.W_OK | constants.R_OK);
  return {
    mount: row[0],
    dev: dir.dev,
    capacity,
    available: fs.bavail * fs.bsize,
    inodes: fs.ffree,
  };
}
type Volume = Awaited<ReturnType<typeof cadVolume>>;
function requireFile(ok: unknown): asserts ok {
  if (!ok) throw Error("invalid_output");
}
async function directory(volume: Volume, loc: CadLocation, create = false) {
  const l = cadLocation.parse(loc);
  let path = cadRoot;
  for (const part of ["cad-v1", l.tenant, String(l.version), l.key, l.profile, l.generation]) {
    path = join(path, part);
    if (create) {
      try {
        await mkdir(path, { mode: 0o700 });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST" || part === l.generation) throw e;
      }
    }
    const s = await lstat(path);
    requireFile(s.isDirectory() && s.dev === volume.dev && (s.mode & 0o077) === 0);
  }
  return path;
}
async function syncDir(path: string) {
  const fd = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    await fd.sync();
  } finally {
    await fd.close();
  }
}
async function checkVolume(volume: Volume) {
  const current = await cadVolume();
  requireFile(current.mount === volume.mount && current.dev === volume.dev);
  return current;
}
export async function cadTenantBytes(volume: Volume, tenant: string) {
  const base = join(cadRoot, "cad-v1");
  let visited = 0;
  async function scan(path: string, depth: number): Promise<number> {
    requireFile(++visited <= 100000 && depth <= 6);
    const s = await lstat(path);
    requireFile(s.dev === volume.dev && !s.isSymbolicLink());
    let sum = s.blocks * 512;
    if (s.isDirectory()) {
      for (const file of await readdir(path)) sum += await scan(join(path, file), depth + 1);
    } else requireFile(s.isFile() && s.nlink === 1);
    return sum;
  }
  try {
    const st = await lstat(base);
    requireFile(st.isDirectory() && st.dev === volume.dev);
    return await scan(join(base, hex.parse(tenant)), 0);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw e;
  }
}

// The global slot owns the entire reservation until the immutable directory has been synced.
export async function storeCad(
  volume: Volume,
  loc: CadLocation,
  frames: ReadonlyMap<CadPartKind, Buffer>,
  signal: AbortSignal,
) {
  const dir = await directory(await checkVolume(volume), loc, true),
    stage = join(dir, "pending");
  await mkdir(stage, { mode: 0o700 });
  let left = worstCadOutput;
  for (const [kind, data] of frames) {
    signal.throwIfAborted();
    requireFile((await checkVolume(volume)).available >= left + margin && data.length <= left);
    const file = await open(join(stage, cadPartKind.parse(kind)), "wx", 0o600);
    try {
      await file.writeFile(data, { signal });
      await file.sync();
    } finally {
      await file.close();
    }
    left -= data.length;
  }
  await syncDir(stage);
  signal.throwIfAborted();
  await checkVolume(volume);
  await rename(stage, join(dir, "sealed"));
  await syncDir(dir);
  await syncDir(join(dir, ".."));
}
export async function readCad(
  volume: Volume,
  loc: CadLocation,
  kind: CadPartKind,
  size: number,
  sha: string,
  start: number,
  length: number,
) {
  const dir = join(await directory(volume, loc), "sealed");
  const s = await lstat(dir);
  requireFile(
    s.isDirectory() &&
      s.dev === volume.dev &&
      Number.isSafeInteger(size) &&
      size > 0 &&
      size <= 32 * 2 ** 20 &&
      Number.isSafeInteger(start) &&
      Number.isSafeInteger(length) &&
      start >= 0 &&
      length >= 0 &&
      length <= 2 ** 20 &&
      start + length <= size,
  );
  const f = await open(
    join(dir, cadPartKind.parse(kind)),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await f.stat();
    requireFile(stat.isFile() && stat.nlink === 1 && stat.size === size && stat.dev === volume.dev);
    const bytes = Buffer.alloc(length),
      chunk = Buffer.allocUnsafe(64 * 1024),
      hash = createHash("sha256");
    let pos = 0;
    while (pos < size) {
      const { bytesRead } = await f.read(chunk, 0, Math.min(chunk.length, size - pos), pos);
      requireFile(bytesRead > 0);
      hash.update(chunk.subarray(0, bytesRead));
      const first = Math.max(start, pos),
        last = Math.min(start + length, pos + bytesRead);
      if (first < last) chunk.copy(bytes, first - start, first - pos, last - pos);
      pos += bytesRead;
    }
    requireFile(hash.digest("hex") === hex.parse(sha));
    await checkVolume(volume);
    return bytes;
  } finally {
    await f.close();
  }
}
// Only a CASed, twice checked generation may enter this operation. No recursive removal.
export async function removeCad(volume: Volume, loc: CadLocation) {
  try {
    const dir = await directory(volume, loc);
    for (const sub of await readdir(dir)) {
      requireFile(sub === "pending" || sub === "sealed");
      const folder = join(dir, sub),
        st = await lstat(folder);
      requireFile(st.isDirectory() && st.dev === volume.dev);
      for (const name of await readdir(folder)) {
        const path = join(folder, cadPartKind.parse(name)),
          s = await lstat(path);
        requireFile(s.dev === volume.dev && s.nlink === 1 && s.isFile());
        await checkVolume(volume);
        await unlink(path);
      }
      await rmdir(folder);
    }
    await rmdir(dir);
    await syncDir(join(dir, ".."));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    await checkVolume(volume);
    try {
      await directory(volume, loc);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      throw err;
    }
    throw e;
  }
}
