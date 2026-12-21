import { readOnlyNode } from "@rakazo/contracts/public-ledger";
import { expect, it, vi } from "vitest";
import { requirePrivateNodes } from "./start-private-workflow.js";

it("checks the server decision before planning or dispatch", async () => {
  const test = async (blocked: boolean) => {
    const tx = { $queryRaw: vi.fn(async () => [{ blocked }]) } as unknown as Parameters<
      typeof requirePrivateNodes
    >[0];
    return requirePrivateNodes(tx, "acme", [{ botId: blocked ? "buy" : "finance" }]);
  };
  await expect(test(true)).rejects.toMatchObject({ kind: "FORBIDDEN", message: readOnlyNode });
  await expect(test(false)).resolves.toBeUndefined();
});
