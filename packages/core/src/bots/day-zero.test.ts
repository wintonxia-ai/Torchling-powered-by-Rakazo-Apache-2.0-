import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { findBotTemplate } from "./bot-templates.js";
import {
  dayZeroMode,
  defaultPosition,
  generalAssistance,
  LEGACY_BOT_001_HASHES,
  legacyNeutral,
  supplementalInstructions,
} from "./day-zero.js";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
it("only suppresses the exact historical template and provenance-checked placeholder", () => {
  const original = findBotTemplate("BOT-001")!.instructions;
  expect(hash(original.trim())).toBe(LEGACY_BOT_001_HASHES[0]);
  expect(supplementalInstructions(" " + original + "\n", hash)).toBe("");
  const changed = original.replace("岗位定位", "岗位定制");
  expect(supplementalInstructions(changed, hash)).toBe(changed);
  expect(supplementalInstructions(legacyNeutral, hash)).toBe(legacyNeutral);
  expect(supplementalInstructions(legacyNeutral, hash, true)).toBe("");
  expect(supplementalInstructions(legacyNeutral + "!", hash, true)).toBe(legacyNeutral + "!");
});
it("hydrates the six-field defaults without a synthetic blank role", () => {
  expect(Object.values(generalAssistance).flat().join("")).toHaveLength(114);
  expect(defaultPosition()).toBe(generalAssistance);
  for (const role of ["ROLE-001", "ROLE-011", "ROLE-012"])
    expect(defaultPosition(role).positioning).toContain(
      findBotTemplate(
        role === "ROLE-001" ? "BOT-001" : role === "ROLE-011" ? "BOT-E01" : "BOT-E02",
      )!.profile!.role.name,
    );
});
it.each([
  ["ROLE-001", "50/75/75/75/50/75"],
  ["", "50/75/75/75/50/50"],
  ["J07", "75/50/50/100/75/50"],
  ["ROLE-015", "25/100/75/75/75/50"],
  ["J09", "25/75/25/100/100/50"],
  ["ROLE-011", "75/75/50/100/75/75"],
  ["ROLE-012", "25/100/25/100/100/50"],
  ["J01", "25/75/75/75/50/100"],
  ["ROLE-006", "75/75/75/75/50/50"],
  ["constructor", "50/75/75/75/50/50"],
])("uses the frozen grid for %s", (role, expected) => {
  expect(Object.values(dayZeroMode(role).dims).join("/")).toBe(expected);
});
