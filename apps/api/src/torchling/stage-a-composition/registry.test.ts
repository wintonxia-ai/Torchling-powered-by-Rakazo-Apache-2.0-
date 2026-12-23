import { expect, it } from "vitest";
import { executionConfig } from "../stage-a-gateway/operations.js";
import { requestPolicies } from "./registry.js";

it("keeps only the current tenant's billing when review rules are absent", () => {
  const plan = { org: "acme", billing: { models: [] }, configuration: { presets: [] } };
  expect(requestPolicies("acme", plan)).toStrictEqual({ org: "acme", billing: plan.billing });
  expect(requestPolicies("other", plan)).toBeUndefined();
  expect(requestPolicies("acme", { ...plan, standards: false })).toBeUndefined();
  expect(requestPolicies("acme", { ...plan, privateGoal: {} })).toBeUndefined();
  const complete = { ...plan, standards: [] };
  expect(requestPolicies("acme", complete)).toBe(complete);
});

it("requires an explicit dispatch switch and a pinned host", () => {
  const hosts = JSON.stringify([
    {
      deviceId: "device",
      version: "3.0.1-stage-a",
      rootRef: "a".repeat(64),
      hostDigest: "b".repeat(64),
      binaryDigest: "c".repeat(64),
    },
  ]);
  expect(executionConfig({ STAGE_A_READONLY_HOSTS: hosts })).toBeUndefined();
  expect(() =>
    executionConfig({ STAGE_A_READONLY_DISPATCH: "1", STAGE_A_READONLY_HOSTS: "[]" }),
  ).toThrow();
  expect(
    executionConfig({ STAGE_A_READONLY_DISPATCH: "1", STAGE_A_READONLY_HOSTS: hosts }),
  ).toMatchObject({ enabled: true, hosts: JSON.parse(hosts) });
});
