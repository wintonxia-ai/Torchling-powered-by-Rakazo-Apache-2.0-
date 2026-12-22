import type { Pool } from "@rakazo/db";
import type { Tx } from "../../routes/torchling-work/model.js";

type Base = "rakazo_app" | "tl_w5_base";
type Registration = { kind: "application" | "seal"; base: Base };
const pools = new WeakMap<object, Registration>();
const active = new WeakMap<Tx, Base>();

// Only the composition root selects a base. No fallback on permission errors.
export function registerWavePool(pool: object, kind: Registration["kind"], base: string) {
  if (
    (base !== "rakazo_app" && base !== "tl_w5_base") ||
    (kind === "application" && base !== "rakazo_app")
  )
    throw new Error("Invalid Wave 5 pool role");
  const prior = pools.get(pool);
  if (prior && (prior.kind !== kind || prior.base !== base))
    throw new Error("Conflicting Wave 5 pool");
  pools.set(pool, { kind, base });
}

export function wavePool(pool: object) {
  return pools.has(pool);
}

export function requireSealPool(pool: object) {
  if (pools.get(pool)?.kind !== "seal") throw new Error("Expected a dedicated Wave 5 pool");
}

export async function restoreWaveBase(tx: Tx) {
  const role = active.get(tx);
  if (!role) throw new Error("Unbound Wave 5 transaction");
  if (role === "tl_w5_base") await tx.query("SET LOCAL ROLE tl_w5_base");
  else await tx.query("SET LOCAL ROLE rakazo_app");
}

export async function bindWavePool(pool: object, tx: Tx) {
  const registration = pools.get(pool);
  if (!registration || active.has(tx)) throw new Error("Invalid Wave 5 transaction");
  active.set(tx, registration.base);
  await restoreWaveBase(tx);
  await tx.query("SET LOCAL TIME ZONE 'UTC'");
}

export function forgetWavePool(tx: Tx) {
  active.delete(tx);
}

export type WorkTransactionMode = "default" | "read-only" | "locking-read";

// SET LOCAL and transaction-local GUCs expire together. Never return a client
// to the pool if PostgreSQL could not confirm the rollback.
export async function workTransaction<T>(
  pool: Pool,
  run: (tx: Tx) => Promise<T>,
  mode: WorkTransactionMode = "default",
) {
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query("BEGIN");
    if (mode === "read-only")
      await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    if (mode === "locking-read") await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await tx.query("SET LOCAL lock_timeout = '4s'");
    if (wavePool(pool)) await bindWavePool(pool, tx);
    const result = await run(tx);
    await tx.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await tx.query("ROLLBACK");
    } catch (rollbackError) {
      discard = true;
      throw new AggregateError([error, rollbackError], "Work transaction rollback failed");
    }
    throw error;
  } finally {
    forgetWavePool(tx);
    tx.release(discard);
  }
}
