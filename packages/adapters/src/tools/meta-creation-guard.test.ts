import { buildSkillMd } from "@rakazo/core";
import { expect, it } from "vitest";
import { metaCreationSkills } from "./meta-creation.prompt.js";
import type { CreationKind } from "./meta-creation-guard.js";
import {
  creationRefusal,
  guardCreation,
  isMetaIntent,
  l0Violation,
  privateTermDigests,
  validateRecipe,
} from "./meta-creation-guard.js";

const facts = {
  orgId: "tenant",
  ownerUserId: "owner",
  effectKey: "effect",
  day: "2026-12-23",
  depth: 0,
  tainted: false,
  eligible: true,
  creatorPermissions: ["read"],
};
const receipt = {
  ...facts,
  kind: "bot" as CreationKind,
  used: 0,
  humanConfirmed: true,
  permissions: ["read"],
  deduplicated: true,
  atomicReservation: true,
  expiryEnforced: true,
};
const draft = {
  redSamples: ["漏列责任人"],
  practiceInput: "按记录梳理",
  expectedOutput: "逐项列出负责人",
};
const recipe = (body: string) =>
  buildSkillMd({ name: "纪要复核", description: "纪要缺少责任人时", body });
it("publishes only three temporary recipes", () => {
  expect(Object.keys(metaCreationSkills)).toHaveLength(3);
  for (const [name, skill] of Object.entries(metaCreationSkills)) {
    expect(isMetaIntent(name)).toBe(true);
    expect(l0Violation(skill.body)).toBeUndefined();
    expect(skill.runtime_capability).toBe("prompt-only");
  }
  expect(isMetaIntent("constructor")).toBe(false);
  expect(isMetaIntent("torchling-org-creator")).toBe(false);
});
it("validates full RED and A/B examples, lines, bytes, trigger and private terms", () => {
  const md = recipe("逐项核对责任人");
  expect(validateRecipe(md, draft)).toBeUndefined();
  for (const value of [
    { redSamples: [] },
    { redSamples: ["x", "y", "z"] },
    { redSamples: [" "] },
    { practiceInput: "" },
    { expectedOutput: "漏列责任人" },
  ])
    expect(validateRecipe(md, { ...draft, ...value })).toBeTruthy();
  for (const body of ["x\n".repeat(121), "样例内容".repeat(800), "a".repeat(170), "node demo.mjs"])
    expect(validateRecipe(recipe(body), draft)).toBeTruthy();
  expect(validateRecipe(md.replace("纪要缺少责任人时", "先提取再排版"), draft)).toBeTruthy();
  expect(privateTermDigests).toHaveLength(10);
  expect(new Set(privateTermDigests).size).toBe(10);
  for (const digest of privateTermDigests) expect(digest).toMatch(/^[a-f0-9]{64}$/);
  const extra = ["AbC", "合成样例", "Ｆｉｘｔｕｒｅ－４２"];
  for (const sample of ["前缀Ａ_ＢＣ后缀", "合成\u200b—样 例", "prefixture‐42post"])
    expect(l0Violation(sample, extra)).toBe("含有私域标识");
  expect(l0Violation("ＡＢ", extra)).toBeUndefined();
  expect(l0Violation("abc", ["  - "])).toBeUndefined();
  expect(l0Violation("https://www.example.org")).toBeUndefined();
});
it.each([
  ["bot", 3],
  ["skill", 5],
  ["organization", 1],
] as const)("checks %s per tenant, owner, day and retry key", (kind, cap) => {
  const args = { roles: [1, 2, 3, 4, 5], permissions: ["read"] };
  const verified = { ...receipt, kind, used: cap - 1 };
  expect(creationRefusal(kind, { ...facts, receipt: verified }, args)).toBeUndefined();
  for (const patch of [
    { used: cap },
    { used: -1 },
    { ownerUserId: "foreign" },
    { orgId: "other" },
    { day: "old" },
    { effectKey: "replay" },
    { humanConfirmed: false },
    { deduplicated: false },
    { atomicReservation: false },
    { expiryEnforced: false },
    { permissions: ["write"] },
  ])
    expect(
      creationRefusal(kind, { ...facts, receipt: { ...verified, ...patch } }, args),
    ).toBeTruthy();
  expect(creationRefusal(kind, facts, { ...args, receipt: verified })).toBeTruthy();
  if (kind === "organization")
    expect(
      creationRefusal(kind, { ...facts, receipt: verified }, { roles: [1, 2, 3, 4, 5, 6] }),
    ).toBeTruthy();
});
it("rejects child, taint, privilege escalation, public output, excessive skills and unsafe routines", () => {
  for (const patch of [
    { depth: 1 },
    { depth: 2 },
    { tainted: true },
    { eligible: false },
    { orgId: "" },
    { ownerUserId: "" },
  ])
    expect(creationRefusal("bot", { ...facts, ...patch, receipt }, {})).toBeTruthy();
  for (const args of [
    { permissions: ["write"] },
    { scope: "public" },
    { owner_user_id: "foreign" },
    { skills: Array(6).fill("x") },
    { skills: ["torchling-skill-creator"] },
    { skills: ["x".repeat(1600)] },
    { runtime_capability: "local-harness" },
  ])
    expect(creationRefusal("bot", { ...facts, receipt }, args)).toBeTruthy();
  const auth = { ...facts, receipt: { ...receipt, kind: "routine" as const } };
  const args = { idempotencyKey: "stable", deliveryTarget: "owner", budget: 2, failureLimit: 3 };
  expect(creationRefusal("routine", auth, args)).toBeUndefined();
  for (const patch of [
    { idempotencyKey: "" },
    { deliveryTarget: "" },
    { failureLimit: 4 },
    { budget: 0 },
  ])
    expect(creationRefusal("routine", auth, { ...args, ...patch })).toBeTruthy();
});
it.each(["skill_create", "skill_update"])(
  "rejects %s before executing under both fresh and approved replay",
  async (name) => {
    const ctx = {
      bot: { parentBotId: "parent" },
      run: { userId: "owner" },
      state: { tainted: true },
    };
    for (const bypassApproval of [true, false]) {
      const call = {
        args: { content: recipe("操作"), ...draft },
        name,
        effectKey: "key",
        nextApprovedTool: name,
        bypassApproval,
        claimedEffect: true,
      };
      expect(await guardCreation("skill", ctx as never, call as never)).toMatchObject({
        code: "META_WRITE_BLOCKED",
      });
      expect(
        await guardCreation(
          "skill",
          ctx as never,
          { ...call, args: { ...call.args, redSamples: [] } } as never,
        ),
      ).toMatchObject({ code: "INVALID_SKILL_DRAFT" });
    }
  },
);
