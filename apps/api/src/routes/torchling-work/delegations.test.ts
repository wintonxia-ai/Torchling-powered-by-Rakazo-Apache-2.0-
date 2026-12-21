import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createDelegationInput, oneHopEnabled, payloadDigest, toolInput } from "./delegations.js";

import { executionEpoch } from "./dispatch.js";
import type { Context } from "./model.js";

it("stops the existing dispatch on revocation or regrant without transferring authorization", async () => {
  const query = vi.fn().mockResolvedValueOnce({ rows: [] });
  const ctx = {
    org: "org",
    spaceId: "space",
    userId: "actor",
    tx: { query },
  } as unknown as Context;
  const first = await executionEpoch(ctx);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("recipient_ref=$3"), [
    "org",
    "space",
    "actor",
  ]);
  expect(first).toBe("0");
  query.mockResolvedValue({ rows: [{ epoch: "1", kind: "execution-revoked" }] });
  await expect(executionEpoch(ctx)).rejects.toMatchObject({ status: 403 });
  await expect(executionEpoch(ctx, first)).rejects.toMatchObject({ status: 403 });
  query.mockResolvedValue({ rows: [{ epoch: "2", kind: "execution-granted" }] });
  await expect(executionEpoch(ctx, first)).rejects.toMatchObject({ status: 403 });
  await expect(executionEpoch(ctx, "2")).resolves.toBe("2");
});

const tool = {
  partKey: "first",
  memberBotId: "b",
  runRole: "author",
  objective: "写稿",
  inputRefs: [{ kind: "work_order", id: "w", rev: "1", digest: "a".repeat(64) }],
  expectedOutput: "逐例",
  required: true,
  idempotencyKey: randomUUID(),
};
const input = {
  ...tool,
  expectedRevision: 1,
  criteriaVersion: 1,
  dispatchId: randomUUID(),
  parentRunId: "run",
  round: 1,
};
it.each([
  "dispatchId",
  "workId",
  "parentRunId",
  "criteriaVersion",
  "round",
  "expectedRevision",
  "ancestors",
  "acceptedReceiptId",
  "resultReceiptId",
])("does not let the model supply %s", (key) => {
  expect(toolInput.safeParse({ ...tool, [key]: "forged" }).success).toBe(false);
});
it("keeps the dispatch identity in the digest even across key rotation", () => {
  const c = { org: "o", spaceId: "s", userId: "u" };
  const parsed = createDelegationInput.parse(input);
  const first = payloadDigest(c, "w", parsed);
  expect(payloadDigest(c, "w", { ...parsed, idempotencyKey: randomUUID() })).toBe(first);
  expect(payloadDigest(c, "w", { ...parsed, dispatchId: randomUUID() })).not.toBe(first);
  expect(payloadDigest(c, "w", { ...parsed, objective: "复核" })).not.toBe(first);
});
it("rejects future rounds and forged receipt fields on HTTP", () => {
  expect(createDelegationInput.safeParse({ ...input, round: 2 }).success).toBe(false);
  expect(
    createDelegationInput.safeParse({ ...input, acceptedReceiptId: randomUUID() }).success,
  ).toBe(false);
});
it("reads emergency disablement for each request", () => {
  try {
    vi.stubEnv("TORCHLING_WORK_ONE_HOP_DELEGATION", "1");
    expect(oneHopEnabled()).toBe(true);
    vi.stubEnv("TORCHLING_WORK_ONE_HOP_DELEGATION", undefined);
    expect(oneHopEnabled()).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});

import { memberFailure, normalizeMember } from "./member-input.js";
import { WorkError } from "./model.js";

const source = { id: "w", rev: "1", digest: "a".repeat(64) };
const simple = (args: unknown) =>
  normalizeMember(args, source, input.dispatchId, 1, 1, { objective: "起草", deliverable: "清单" });
it("derives a stable slot and replay key from the dispatch without trusting a digest", () => {
  const x = simple({ memberId: "b", work: "w" });
  expect(x).toEqual(simple({ memberId: "b", inputRefs: [{ kind: "work_order", id: "w" }] }));
  expect(x.inputRefs).toEqual(tool.inputRefs);
  expect(x.memberBotId).toBe("b");
  expect(x.idempotencyKey).not.toEqual(simple({ memberId: "c", work: "w" }).idempotencyKey);
  expect(simple(tool).idempotencyKey).toBe(tool.idempotencyKey);
});
it.each([
  [
    { inputRefs: [{ kind: "work_order", id: "w", digest: "private-value" }] },
    400,
    "inputRefs[0].digest",
  ],
  [{ inputRefs: [{ kind: "artifact", id: "w" }] }, 400, "inputRefs[0].rev"],
  [{ work: { id: "w", rev: "2" } }, 409, "work.rev"],
  [{ idempotencyKey: "private-value" }, 400, "idempotencyKey"],
  [{ required: "true" }, 400, "required"],
  [{ work: "wrong-order" }, 400, "work.id"],
  [{ "private-value": "secret" }, 400, "args"],
] as const)("returns only safe guidance for %j", (fields, status, field) => {
  try {
    simple({ memberId: "b", ...fields });
    throw Error("accepted");
  } catch (error) {
    if (!(error instanceof WorkError)) throw error;
    const result = memberFailure(error);
    expect(result).toMatchObject({ field, status, retryable: false });
    expect(result).not.toHaveProperty("value");
    expect(JSON.stringify(result)).not.toContain("private-value");
  }
});
it("separates forbidden from stale without retry", () => {
  expect(memberFailure(new WorkError(403))).toMatchObject({ status: 403, retryable: false });
  expect(memberFailure(new WorkError(409))).toMatchObject({ status: 409, retryable: false });
});
