import { expect, it } from "vitest";
import { allows, available, resolveTarget, targetSummaryLabel } from "./harness-target-resolver";
import { computer, laptop, target } from "./harness-target-resolver.test-support";

it("never resolves a target on a device with a withdrawn client or no supported mode", () => {
  expect(resolveTarget({ ...computer, incompatible: "client_withdrawn" }, target)).toBeUndefined();
  const agent = { ...laptop.agents[0]!, supportedPermissionModes: [target.permissionMode] };
  expect(available(laptop, agent)).toBe(false);
  expect(resolveTarget({ ...laptop, agents: [agent] })).toBeUndefined();
});

it("drops stale write authority and uses the other device's supported default effort", () => {
  for (const mode of ["approve_writes", "workspace_write_approved"] as const) {
    expect(allows(laptop, laptop.agents[0]!, mode)).toBe(false);
    expect(
      resolveTarget(
        {
          ...laptop,
          isolationVerified: true,
          agents: laptop.agents.map((a) => ({ ...a, supportedPermissionModes: ["read_only"] })),
        },
        { ...target, permissionMode: mode },
      ),
    ).toEqual({
      ...target,
      deviceId: laptop.deviceId,
      modelId: "compact",
      reasoningEffort: "high",
      permissionMode: "read_only",
    });
  }
  expect(resolveTarget({ ...computer, isolationVerified: false }, target)).toBeUndefined();
  expect(resolveTarget({ ...laptop, isolationVerified: true }, target)?.permissionMode).toBe(
    "read_only",
  );
});

it("keeps a supported effort on model change, then falls back to a valid default or first effort", () => {
  const draft = { ...target, modelId: "compact" };
  expect(resolveTarget(computer, { ...draft, reasoningEffort: "low" })?.reasoningEffort).toBe(
    "low",
  );
  expect(resolveTarget(computer, draft)?.reasoningEffort).toBe("high");
  const agent = laptop.agents[0]!;
  expect(
    resolveTarget({
      ...laptop,
      isolationVerified: true,
      agents: [{ ...agent, models: [{ ...agent.models[0]!, defaultReasoningEffort: "medium" }] }],
    })?.reasoningEffort,
  ).toBe("low");
});

it("shows the device, engine and model labels instead of their ids", () => {
  expect(targetSummaryLabel(computer, { ...target, permissionMode: "read_only" })).toBe(
    "本机 · Codex · GPT-5.4 · 中 · 只读",
  );
});
