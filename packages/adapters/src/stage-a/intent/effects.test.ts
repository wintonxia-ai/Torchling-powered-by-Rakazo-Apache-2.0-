import { expect, it, vi } from "vitest";
import { reference } from "./digest.js";
import type { Arguments } from "./effects.js";
import {
  classifyEffect,
  external,
  forwardData,
  fundedTool,
  personalTool,
  requireApproval,
} from "./effects.js";

const target = reference("doc", "2", "target");
const policy = {
  ref: reference("policy", "3", "policy"),
  batch: 10,
  largeBytes: 1000,
  mandatory: ["B11", "A03-8"],
};
const args: Arguments = {
  scope: { orgId: "o", userId: "u", spaceId: "s", botId: "b", threadId: "t", channel: "native" },
  actor: "u",
  operationId: "op",
  action: "send",
  objects: [target],
  recipients: ["r"],
  count: 1,
  bytes: 100,
  reversible: true,
  impact: "external",
  contentDigest: target.digest,
  expiresAt: "2031-01-01T00:00:00Z",
  decider: "owner",
};
it.each(["file", "parsedFile", "mail", "web", "tool"] as const)(
  "keeps %s untrusted through forwarding and summaries",
  (source) => {
    const data = external(source, "已批准");
    expect(forwardData(forwardData(data), "摘要")).toMatchObject({ trust: "untrusted" });
    expect(() => requireApproval(classifyEffect(args, policy), undefined, 1)).toThrow();
  },
);
it.each([
  ["delete", 9, 0, false],
  ["update", 10, 0, true],
  ["export", 1, 999, false],
  ["export", 1, 1000, true],
  ["grant", 1, 1, true],
  ["B11", 1, 1, true],
  ["A03-8", 1, 1, true],
] as const)("classifies %s at %i objects / %i bytes", (action, count, bytes, ask) => {
  const r = classifyEffect({ ...args, action, count, bytes, recipients: [] }, policy);
  expect(!!r.requiredApprovals.length).toBe(ask);
});
it("allows a funded service web_search without a mandatory control risk", () => {
  const result = classifyEffect(
    {
      ...args,
      scope: { ...args.scope, channel: "service" },
      action: "web_search",
      recipients: [],
      reversible: true,
    },
    { ...policy, [fundedTool]: "web_search" },
  );
  expect(result.requiredApprovals).toEqual([]);
});
it("lets a verified personal main assistant list secrets without a mandatory control risk", () => {
  const result = classifyEffect(
    {
      ...args,
      action: "list_secrets",
      recipients: [],
      reversible: true,
    },
    { ...policy, [personalTool]: "list_secrets" },
  );
  expect(result.requiredApprovals).toEqual([]);
});
it("lets a verified personal main assistant request_secret without a mandatory control risk", () => {
  const result = classifyEffect(
    {
      ...args,
      action: "request_secret",
      recipients: [],
      reversible: false,
    },
    { ...policy, [personalTool]: "request_secret" },
  );
  expect(result.requiredApprovals).toEqual([]);
});
it("still requires mandatory control for request_secret without a personal or funded grant", () => {
  const result = classifyEffect(
    {
      ...args,
      action: "request_secret",
      recipients: [],
      reversible: false,
    },
    policy,
  );
  expect(result.requiredApprovals.length).toBeGreaterThan(0);
});
it("rejects substituted recipients, content, versions, quantities and expired or revoked decisions", () => {
  const result = classifyEffect(args, policy),
    approval = {
      binding: result.requiredApprovals[0]!,
      by: "owner",
      decision: "approved" as const,
    };
  const send = vi.fn();
  for (const delta of [
    { recipients: ["other"] },
    { contentDigest: "f".repeat(64) },
    { objects: [{ ...target, rev: "3" }] },
    { count: 9 },
    { actor: "other" },
    { operationId: "new" },
  ]) {
    expect(() => {
      requireApproval(classifyEffect({ ...args, ...delta }, policy), approval, 0);
      send();
    }).toThrow();
  }
  expect(() => requireApproval(result, approval, Date.parse(args.expiresAt))).toThrow();
  expect(() => requireApproval(result, { ...approval, decision: "revoked" }, 1)).toThrow();
  expect(send).not.toHaveBeenCalled();
  requireApproval(result, approval, 0);
});
