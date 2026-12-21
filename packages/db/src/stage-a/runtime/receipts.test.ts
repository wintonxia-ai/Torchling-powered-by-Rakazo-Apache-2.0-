import type { PoolClient } from "pg";
import { expect, it, vi } from "vitest";
import { runtimeDigest } from "./profiles.js";
import { releaseAfterReceipt } from "./receipts.js";

it("does not release a lock for an unknown tree, even for a stopped writer", async () => {
  const query = vi.fn().mockResolvedValue({ rowCount: 1 });
  const proof = runtimeDigest({
    runId: "r",
    digest: "d",
    status: "stopped",
    active: 1,
    workspaceReleased: true,
  });
  await expect(
    releaseAfterReceipt({ query } as unknown as PoolClient, "r", "d", "stopped", proof),
  ).rejects.toThrow("missing exit proof");
  expect(query).toHaveBeenCalledTimes(1);
  expect(query.mock.calls[0]?.[0]).not.toContain("UPDATE");
});
