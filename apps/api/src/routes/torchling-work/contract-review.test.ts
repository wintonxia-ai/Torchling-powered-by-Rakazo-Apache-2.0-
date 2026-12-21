import { randomUUID } from "node:crypto";
import { readOnlyNode } from "@rakazo/contracts/public-ledger";
import { expect, it, vi } from "vitest";
import { contractReview } from "./contract-review.js";
import { createOrder, prepare } from "./creation.js";
import type { Context } from "./model.js";

vi.mock("./creation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./creation.js")>()),
  prepare: vi.fn(),
  createOrder: vi.fn(),
}));
const ids = {
  requestId: randomUUID(),
  draftId: randomUUID(),
  botId: "buy",
  leadBotId: "finance",
  reviewerId: "boss",
  criteria: "核对采购条款与已签版本",
};
function scenario(blocked: boolean) {
  const query = vi.fn(async (sql: string, values: unknown[]) => {
    if (sql.includes("public_workflow_node")) return { rows: [{ blocked }] };
    return {
      rows: [
        {
          item:
            values[2] === "draft"
              ? {
                  fileName: "合同.md",
                  contentSha256: "a".repeat(64),
                  workId: null,
                  requestId: null,
                }
              : {},
        },
      ],
    };
  });
  const ctx = {
    tx: { query },
    org: "org",
    spaceId: "home",
    userId: "employee",
    sessionId: "sess",
    wave5: true,
  } as unknown as Context;
  return { query, ctx };
}
it("blocks public assignments before any Wave 5 creation", async () => {
  const { ctx } = scenario(true);
  await expect(contractReview(ctx, { ...ids, leadBotId: "buy" })).rejects.toThrow(readOnlyNode);
  expect(prepare).not.toHaveBeenCalled();
});
it("binds the selected draft to the created Wave 5 review in the same transaction", async () => {
  const { ctx, query } = scenario(false);
  vi.mocked(prepare).mockImplementation(
    async (_ctx, { confirmId, previewRevision: _, ...draft }) =>
      ({
        confirmId,
        draft,
        previewRevision: 1,
        previewDigest: "b".repeat(64),
        requiresReassignment: false,
      }) as Awaited<ReturnType<typeof prepare>>,
  );
  const workId = randomUUID();
  vi.mocked(createOrder).mockResolvedValue({
    workId,
    revision: 1,
    action: "create",
    state: "open",
    deliveryId: null,
    replayed: false,
  });
  await expect(contractReview(ctx, ids)).resolves.toEqual({ workId, replayed: false });
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining("post_ledger_write"), [
    "org",
    "buy",
    "review",
    JSON.stringify({ draftId: ids.draftId, requestId: ids.requestId, workId }),
    "sess",
  ]);
});
