import { expect, it } from "vitest";
import { normalizeRunError } from "./run-error.js";

it("reports a missing computer as setup failure, retaining the diagnostic in Details", () => {
  for (const raw of ["Bot has no computer", "Error: Bot has no computer.", "setup_failed"]) {
    const result = normalizeRunError(raw);
    expect(result.summary).toContain("运行环境");
    expect(result.details).toContain(raw);
    expect(result.recovery).toBeUndefined();
  }
  expect(normalizeRunError("unrelated error").summary).toContain("model provider");
});
