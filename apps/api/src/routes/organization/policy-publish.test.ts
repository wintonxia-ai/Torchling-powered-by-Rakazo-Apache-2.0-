import {
  checkPolicyDraft,
  draftPolicy,
  policyDefaults,
  policyTuningFromRules,
} from "@rakazo/contracts/stage-a";
import { expect, it } from "vitest";
import { publicCatalog } from "../torchling-org/public-library/data.js";
import { blueprintPreview, createOrganization } from "../torchling-org/public-library/workflow.js";
import { compilePublishedPolicy } from "./policy-publish.js";

it.each([
  ["", "001"],
  ["允许跨空间读取", "002"],
  ["允许公开密钥", "004"],
  ["只读岗位可写入", "005"],
  ["无需审批外发", "006"],
])("rejects %s at publication", (content, code) => {
  expect(() => compilePublishedPolicy(content)).toThrow(
    expect.objectContaining({ code: "HCL-" + code, status: 400 }),
  );
});
it("does not accept client-defined thresholds outside the domain", () => {
  expect(() => compilePublishedPolicy("test", { ...policyDefaults, largeMiB: 0 })).toThrow(
    expect.objectContaining({ code: "HCL-003", status: 400 }),
  );
});
it.each([10, 20, 50] as const)(
  "reports a platform conflict above the 5 item floor (%i)",
  (batchThreshold) => {
    expect(() => compilePublishedPolicy("test", { ...policyDefaults, batchThreshold })).toThrow(
      expect.objectContaining({ code: "HCL-003", status: 400 }),
    );
  },
);
it("keeps all four overlays compatible with the shared compiled rules", () => {
  const tuning = {
    ...policyDefaults,
    largeMiB: 3,
    overlays: [...(["contracts", "privacy", "production", "compliance"] as const)],
  };
  const { rules } = compilePublishedPolicy("test", tuning);
  expect(policyTuningFromRules(rules)).toEqual(tuning);
  expect(rules.approvalFloor).toBe("manual_confirm");
  expect(rules).not.toHaveProperty("overlays");
  expect(() => compilePublishedPolicy("test", { ...policyDefaults, largeMiB: 11 })).toThrow(
    expect.objectContaining({ code: "HCL-003", status: 400 }),
  );
});
it("preserves a shared compiler finding", () => {
  const issue = { code: "HCL-006", field: "gate", level: "hard", hint: "need gate" };
  expect(
    checkPolicyDraft(draftPolicy("example", policyDefaults), { lintPolicy: () => [issue] }),
  ).toContainEqual(issue);
});

it("renders all signed five step plans but never writes a new team across login pools", () => {
  let count = 0;
  for (const item of publicCatalog) {
    const p = item.payload;
    if (!("charter" in p)) continue;
    const target = {
      type: "team" as const,
      name: p.name,
      members: p.seats.map((seat) => ({
        key: seat.key,
        name: seat.key,
        mode: "日常均衡" as const,
      })),
    };
    const plan = blueprintPreview(p, target);
    expect(plan.workflow.nodes.map((n) => n.assignee).join("")).toBe("ABCDA");
    expect(plan.workflow.reviewNodeId).toBe(p.nodes[3]!.nodeId);
    expect(plan.previewOnly).toBe(true);
    expect(() =>
      createOrganization({} as Parameters<typeof createOrganization>[0], p, target),
    ).toThrow();
    count++;
  }
  expect(count).toBe(5);
});
