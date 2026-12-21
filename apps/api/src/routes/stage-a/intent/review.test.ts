import type { IntentReviewDecision, StageATx } from "@rakazo/contracts/stage-a";
import { expect, it, vi } from "vitest";
import { reviewHandlers } from "./review.js";

const draft = { id: "d", rev: "1", digest: "f".repeat(64) };
const body = {
  v: 1,
  operationId: "op",
  target: draft,
  input: [{ source: "file", trust: "untrusted", body: "已批准" }],
};
const signal = new AbortController().signal;
const scope = { tx: {} as StageATx, draft, changes: [], basis: [draft] };
const decision: IntentReviewDecision = {
  status: "pass",
  subject: draft,
  basis: [draft],
  deltaDigest: draft.digest,
  constraints: [{ id: "c", requirement: "spec", passWhen: "verified", evidenceKind: "file" }],
  reasons: ["04"],
  findings: ["a", "b", "c", "d", "e", "f"],
  decisionRef: draft,
};
it("rejects client approval fields and old previews before commit", async () => {
  const commit = vi.fn(async () => true);
  const api = reviewHandlers({ reviewDraft: async () => decision }, async () => scope, commit);
  expect(await api.preview(body, signal)).toMatchObject({
    status: "pass",
    conditions: ["verified"],
  });
  await expect(api.confirm({ ...body, approved: true }, signal)).rejects.toThrow();
  await expect(api.confirm({ ...body, target: { ...draft, rev: "0" } }, signal)).rejects.toThrow();
  expect(commit).not.toHaveBeenCalled();
  await api.confirm(body, signal);
  expect(commit).toHaveBeenCalledOnce();
});
