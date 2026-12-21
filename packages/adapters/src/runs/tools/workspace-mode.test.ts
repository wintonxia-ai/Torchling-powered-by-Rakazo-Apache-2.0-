import { planActionGate } from "@rakazo/core";
import { expect, it } from "vitest";
import { ruleAction, workspaceMode } from "./org-policy.js";

it("requires human approval even when the entire workspace waives it", () => {
  const rule = ruleAction(
    { mode: "run_all", ask: [], never: ["write"], connectors: ["terminal"] },
    ["write"],
    "terminal",
  );
  expect(rule).toBe("allow");
  const mode = workspaceMode(rule, true, false);
  expect(mode).toBe("auto");
  if (!mode) throw Error();
  for (const decision of ["allow", "deny"] as const) {
    expect(
      planActionGate({
        mode,
        mandatory: true,
        checkerConfigured: true,
        consequential: true,
        resolved: { decision, source: "default", matchingRules: [], decisiveRules: [] },
      }),
    ).toBe(decision === "deny" ? "deny" : "ask");
  }
  expect(workspaceMode(rule, false, true)).toBe("auto");
  expect(workspaceMode(rule, false, false)).toBe("never");
  expect(workspaceMode("ask", true, false)).toBe("ask");
  expect(workspaceMode(undefined, true, false)).toBeUndefined();
});
