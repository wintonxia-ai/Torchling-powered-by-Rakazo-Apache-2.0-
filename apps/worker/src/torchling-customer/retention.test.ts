import { expect, it, vi } from "vitest";
import {
  restoreTorchlingCustomers,
  revokeTorchlingCustomer,
  sweepTorchlingCustomers,
} from "./index.js";

const context = { org: "test", generation: "test-generation" };
function ok(scope: typeof context) {
  return Promise.resolve({
    ...scope,
    cachesEmpty: true,
    indexesEmpty: true,
    copiesEmpty: true,
    backupsIsolated: true,
  });
}
function fixture() {
  const query =
    vi.fn<(text: string, args: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>>();
  const pool = { query };
  function row(value: Record<string, unknown>) {
    query.mockResolvedValueOnce({ rows: [value] });
  }
  return { pool, query, row };
}

it("commits the quarantine, verifies both stores and only then publishes the generation", async () => {
  const { pool, row, query } = fixture();
  row({ closed: true });
  row({ removed: "3", residual: "0" });
  row({ opened: true });
  const result = await restoreTorchlingCustomers(pool, context.org, async (scope) => {
    expect(query).toHaveBeenCalledTimes(2);
    return ok(scope);
  });
  expect(result.removed).toBe(3);
  expect(query.mock.calls[0]).toEqual([
    expect.stringContaining("customer_quarantine"),
    [context.org, result.generation],
  ]);
  expect(query.mock.calls[2]).toEqual([
    expect.stringContaining("customer_release"),
    [context.org, result.generation],
  ]);
});
it("never releases when SQL verification fails", async () => {
  const { pool, row, query } = fixture();
  row({ closed: true });
  row({ removed: "3", residual: "1" });
  const proof = vi.fn(ok);
  await expect(restoreTorchlingCustomers(pool, context.org, proof)).rejects.toThrow("residue");
  expect(query).toHaveBeenCalledTimes(2);
  expect(proof).not.toHaveBeenCalled();
});
it("rejects evidence from a different recovery", async () => {
  const { pool, row, query } = fixture();
  row({ closed: true });
  row({ removed: "0", residual: "0" });
  await expect(restoreTorchlingCustomers(pool, context.org, () => ok(context))).rejects.toThrow(
    "evidence",
  );
  expect(query).toHaveBeenCalledTimes(2);
});
it("keeps the latch closed if exported copies survive", async () => {
  const { pool, row, query } = fixture();
  row({ closed: true });
  row({ removed: "0", residual: "0" });
  await expect(
    restoreTorchlingCustomers(pool, context.org, async (scope) => ({
      ...(await ok(scope)),
      copiesEmpty: false,
    })),
  ).rejects.toThrow("evidence");
  expect(query).toHaveBeenCalledTimes(2);
});
it("propagates a failed sweep for durable retry, then accepts a zero repeat", async () => {
  const { pool, row, query } = fixture();
  query.mockRejectedValueOnce(new Error("transaction aborted"));
  row({ removed: "2", residual: "0" });
  row({ removed: "0", residual: "0" });
  await expect(sweepTorchlingCustomers(pool, context)).rejects.toThrow("transaction aborted");
  await expect(sweepTorchlingCustomers(pool, context)).resolves.toEqual({
    removed: 2,
    residual: 0,
  });
  await expect(sweepTorchlingCustomers(pool, context)).resolves.toEqual({
    removed: 0,
    residual: 0,
  });
  expect(query.mock.calls[2]).toEqual([
    expect.stringContaining("customer_sweep"),
    [context.org, context.generation, false],
  ]);
});
it("scopes repeat revocations by tenant and original authorization", async () => {
  const { pool, row, query } = fixture();
  row({ removed: "1" });
  row({ removed: "0" });
  expect(await revokeTorchlingCustomer(pool, "org", "auth")).toBe(1);
  expect(await revokeTorchlingCustomer(pool, "org", "auth")).toBe(0);
  expect(query.mock.calls[1]).toEqual([
    expect.stringContaining("customer_revoke"),
    ["org", "auth"],
  ]);
});
