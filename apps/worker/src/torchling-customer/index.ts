import { randomUUID } from "node:crypto";

// An existing maintenance pool, never the HTTP role. Separate pool.query
// statements intentionally commit the latch before any cleanup can fail.
type MaintenancePool = {
  query(statement: string, values: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
};
type Generation = { org: string; generation: string };

function count(value: unknown) {
  if (typeof value !== "string" || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error("Invalid customer cleanup count");
  }
  return Number(value);
}

async function sweep(pool: MaintenancePool, { org, generation }: Generation, restore: boolean) {
  const { rows } = await pool.query(
    "SELECT removed::text,residual::text FROM torchling_governance.customer_sweep($1,$2,$3)",
    [org, generation, restore],
  );
  const [row] = rows;
  if (rows.length !== 1 || !row || count(row.residual) !== 0)
    throw new Error("Customer residue detected");
  return { removed: count(row.removed), residual: 0 };
}

export function sweepTorchlingCustomers(pool: MaintenancePool, context: Generation) {
  return sweep(pool, context, false);
}

export async function revokeTorchlingCustomer(
  pool: MaintenancePool,
  org: string,
  authorizationId: string,
) {
  const { rows } = await pool.query(
    "SELECT torchling_governance.customer_revoke($1,$2)::text AS removed",
    [org, authorizationId],
  );
  if (rows.length !== 1) throw new Error("Customer revocation unverified");
  return count(rows[0]?.removed);
}

type Verification = Generation & {
  cachesEmpty: boolean;
  indexesEmpty: boolean;
  copiesEmpty: boolean;
  backupsIsolated: boolean;
};

// The operator must isolate traffic, stop ingestion and discard the old
// external generation first. Publish the returned generation only after success.
export async function restoreTorchlingCustomers(
  pool: MaintenancePool,
  org: string,
  verifyExternal: (scope: Generation) => Promise<Verification>,
) {
  const generation = randomUUID();
  const latch = await pool.query(
    "SELECT torchling_governance.customer_quarantine($1,$2) AS closed",
    [org, generation],
  );
  if (latch.rows[0]?.closed !== true) throw new Error("Customer quarantine required");
  const result = await sweep(pool, { org, generation }, true);
  const proof = await verifyExternal({ org, generation });
  if (
    proof.org !== org ||
    proof.generation !== generation ||
    proof.cachesEmpty !== true ||
    proof.indexesEmpty !== true ||
    proof.copiesEmpty !== true ||
    proof.backupsIsolated !== true
  ) {
    throw new Error("Customer recovery evidence incomplete");
  }
  const release = await pool.query(
    "SELECT torchling_governance.customer_release($1,$2) AS opened",
    [org, generation],
  );
  if (release.rows[0]?.opened !== true) throw new Error("Customer recovery fenced");
  return { ...result, generation };
}
