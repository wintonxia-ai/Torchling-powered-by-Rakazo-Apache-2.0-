import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { freemem } from "node:os";
import type Docker from "dockerode";

export function supervisorNamespace() {
  const name = process.env.RAKAZO_SUPERVISOR_NAMESPACE?.trim();
  if (!name && process.env.NODE_ENV !== "production") return undefined;
  return createHash("sha256")
    .update(JSON.stringify([name || "torchling3", process.env.DATA_DIR]))
    .digest("hex")
    .slice(0, 32);
}

export function scopedName(value: string) {
  const ns = supervisorNamespace();
  return ns ? `${ns}:${value}` : value;
}

export const NATIVE_SLICE = "torchling3computers.slice";
export const COMPUTER_LOG = { Type: "json-file", Config: { "max-size": "10m", "max-file": "3" } };
export const NATIVE_LIMITS = {
  Memory: 2 * 1024 ** 3,
  MemorySwap: 2 * 1024 ** 3,
  NanoCpus: 2_000_000_000,
  PidsLimit: 2048,
};

type Computer = Pick<Docker.ContainerInfo, "Id" | "Labels" | "State">;
type Limits = { maxComputers: number; minAvailableMiB: number };
const START_MIB = NATIVE_LIMITS.Memory / 2 ** 20 + 512;

export class HostCapacityError extends Error {
  constructor(
    readonly code: "HOST_COMPUTER_LIMIT" | "HOST_MEMORY_LOW" | "HOST_CAPACITY_UNAVAILABLE",
    message: string,
  ) {
    super(message);
  }
}

export function hostLimits(env = process.env): Limits {
  const read = (name: string, fallback: number, min: number, max: number) => {
    const value = env[name]?.trim() || String(fallback);
    const n = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max)
      throw new Error(`Invalid ${name}`);
    return n;
  };
  return {
    maxComputers: read("RAKAZO_HOST_MAX_COMPUTERS", 4, 1, 12),
    minAvailableMiB: read(
      "RAKAZO_HOST_MIN_AVAILABLE_MIB",
      20480,
      env.NODE_ENV === "production" ? 16384 : 1,
      Number.MAX_SAFE_INTEGER,
    ),
  };
}

async function availableMiB() {
  if (process.platform !== "linux") {
    if (process.env.NODE_ENV === "production") throw new Error("Linux MemAvailable required");
    return Math.floor(freemem() / 2 ** 20);
  }
  const data = await readFile("/proc/meminfo", "utf8");
  const kb = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(data)?.[1];
  return Math.floor(Number(kb) / 1024);
}

// One native supervisor at a time may have pending starts on this Linux host.
// An abstract socket has no filesystem entry and the kernel releases it on crash.
// An unrelated legacy supervisor must be drained before enabling admission.
async function lockHost() {
  if (process.platform !== "linux") return () => {};
  const server = createServer((socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen("\0rakazo-host-computer-admission-v1", resolve);
  });
  return () => server.close();
}

export class HostCapacity {
  private tail = Promise.resolve();

  // Only serialize inventory and reservation changes. Slow Docker starts run concurrently.
  private locked(work: () => Promise<void> | void) {
    const current = this.tail.then(work);
    this.tail = current.catch(() => undefined);
    return current;
  }
  private readonly pending = new Map<symbol, string | undefined>();
  private releaseHost?: () => void;

  constructor(
    private readonly list: () => Promise<Computer[]>,
    private readonly memory = availableMiB,
    private readonly limits = hostLimits,
    private readonly acquire = lockHost,
  ) {}

  async start<T>(
    existingId: string | undefined,
    operation: (created: (id: string) => void) => Promise<T>,
  ): Promise<T> {
    const ticket = Symbol();
    await this.locked(async () => {
      try {
        this.releaseHost ??= await this.acquire();
        const limits = this.limits();
        const active = new Set<string>();
        for (const { Id, Labels, State } of await this.list()) {
          if (State === "exited" || State === "dead") continue;
          if (Labels && ("rakazo.botId" in Labels || Labels["rakazo.managed"] === "true"))
            active.add(Id);
        }
        // A replacement takes over its own slot. Until Docker reports start,
        // a pending reservation is charged even if its container is not visible.
        if (existingId) active.delete(existingId);
        for (const id of this.pending.values()) if (id) active.delete(id);
        if (active.size + this.pending.size >= limits.maxComputers)
          throw new HostCapacityError("HOST_COMPUTER_LIMIT", "Host computer limit reached");
        const available = await this.memory();
        if (!Number.isSafeInteger(available)) throw new Error("MemAvailable unavailable");
        if (available - START_MIB * (this.pending.size + 1) < limits.minAvailableMiB)
          throw new HostCapacityError("HOST_MEMORY_LOW", "Insufficient host memory after start");
        this.pending.set(ticket, existingId);
      } catch (error) {
        this.unlockIfIdle();
        if (error instanceof HostCapacityError) throw error;
        throw new HostCapacityError("HOST_CAPACITY_UNAVAILABLE", "Cannot verify host capacity");
      }
    });
    try {
      return await operation((id) => this.pending.set(ticket, id));
    } finally {
      await this.locked(() => {
        this.pending.delete(ticket);
        this.unlockIfIdle();
      });
    }
  }

  private unlockIfIdle() {
    if (this.pending.size === 0) {
      this.releaseHost?.();
      this.releaseHost = undefined;
    }
  }
}
