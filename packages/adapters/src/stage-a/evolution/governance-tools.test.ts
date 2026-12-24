import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { Scope as BoundScope } from "@rakazo/contracts/stage-a";
import { PLATFORM_DEFAULT_GOVERNANCE_SKILLS } from "@rakazo/db/stage-a";
import { expect, it, vi } from "vitest";
import type { Deps, Scope } from "../../models/torchling-router/turn-routing.js";
import { failedSkillRef, resolveSkill } from "../composition/runtime.js";
import { explicitSkill, projectRuntimeSkills } from "../composition/runtime-defaults.js";
import type { Runtime } from "../composition/tenant.js";
import { directEvolution, evolutionGate } from "./evolution-tools.js";

const main: BoundScope = {
  orgId: "o",
  spaceId: "s",
  botId: "b",
  userId: "u",
  threadId: "t",
  channel: "native",
};
const scope = {
  trigger: "user",
  allowHandoff: true,
  cleanOwnerTurn: async () => true,
  botId: "b",
  spaceId: "s",
  userId: "u",
  messageRef: "msg",
  taskId: "task",
} as Scope;
const kinds = ["create_ai_org", "org_charter", "enterprise_standard"];
async function equip(admin: boolean, leader: string, patch: Partial<Scope> = {}) {
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
  const query = async (sql: string) => {
    if (sql.includes("current_user as role"))
      return { rows: [{ role: "rakazo_app", zone: "UTC" }] };
    if (sql.includes("FROM torchling_governance.personal_workspaces"))
      return {
        rows: [{ personal: true, leader, thread: "t", admin, revoked: false, id: "s", epoch: "1" }],
      };
    if (sql.includes("allowed_kinds")) return { rows: [{ allowed_kinds: kinds }] };
    return { rows: [], rowCount: 1 };
  };
  const runtime = {
    pool: { connect: async () => ({ query, release: () => undefined }) },
    signal: new AbortController().signal,
    policies: {
      evolutionRollout: {
        mode: "allowlist",
        orgIds: ["o"],
        personalSpaceIds: ["s"],
        personalAllowedKinds: kinds,
      },
    },
  } as unknown as Runtime;
  const deps = {
    runLease: { runId: "run", owner: "owner", fence: 1 },
    runtime: { describe: () => ({ id: "pi" }) },
  } as unknown as Deps;
  const request = {
    runId: "run",
    threadId: "t",
    botId: "b",
    tools: [],
  } as unknown as AgentRunRequest;
  return evolutionGate(runtime, main, "run").equip(deps, { ...scope, ...patch }, request);
}
async function tools(admin: boolean, leader: string) {
  return (await equip(admin, leader)).tools;
}
it("checks the live owner turn before granting and again before proposing", async () => {
  let clean = true;
  const owner = { cleanOwnerTurn: async () => clean };
  const request = await equip(false, "b", owner);
  expect(request.tools.some((tool) => tool.name === "propose_ai_org")).toBe(true);
  clean = false;
  await expect(request.executeTool!("propose_ai_org", {}, "call")).resolves.toMatchObject({
    ok: false,
    status: 403,
  });
  for (const patch of [owner, { cleanOwnerTurn: undefined }, { userId: "other" }]) {
    expect((await equip(false, "b", patch)).tools.some((t) => t.name === "propose_ai_org")).toBe(
      false,
    );
  }
});
it("resolves a private main bot slash command and skill_read to the same versioned guide", () => {
  const skills = projectRuntimeSkills(
    main,
    "ROLE-001",
    false,
    PLATFORM_DEFAULT_GOVERNANCE_SKILLS,
    undefined,
    true,
  );
  const refs = skills.map(({ skill, revision, version, name }) => ({
    name,
    ref: { id: skill, rev: revision, digest: version },
  }));
  const name = "torchling-org-creator";
  const named = explicitSkill(`/${name}\n起草`, refs);
  expect(named?.ref.id).toBe("platform:gov:org-creator");
  expect(resolveSkill({ skillId: name }, refs)).toBe(named);
  expect(resolveSkill({ name }, refs)).toBe(named);
  expect(() =>
    resolveSkill(
      { name },
      refs.filter((x) => x !== named),
    ),
  ).toThrow("未挂载");
});

it("blocks another reviewer and a sixth position before submitting an organization proposal", async () => {
  const request = await equip(false, "b");
  const args = {
    name: "组",
    summary: "测试",
    positioning: "支持",
    charter: "核验",
    leader: { templateId: "BOT-004" },
  };
  const propose = (extra: object) =>
    request.executeTool!("propose_ai_org", { ...args, ...extra }, "call");
  await expect(propose({ reviewerRef: "other" })).resolves.toMatchObject({ status: 403 });
  await expect(propose({ initialMembers: Array(5).fill(args.leader) })).resolves.toMatchObject({
    code: "META_ROLES",
  });
});
it("restricts enterprise drafting to the personal administrator", async () => {
  const ordinary = [
    "inspect_personal_governance_state",
    "propose_ai_org",
    "propose_org_charter_update",
  ];
  expect((await tools(false, "b")).map((x) => x.name)).toEqual(ordinary);
  expect((await tools(true, "b")).map((x) => x.name)).toEqual([
    ...ordinary,
    "propose_enterprise_standard_update",
  ]);
  expect(await tools(true, "secondary")).toEqual([]);
  for (const channel of ["service", "supervision", "consult"])
    expect(directEvolution(scope, channel)).toBe(false);
  expect(directEvolution({ ...scope, order: {} } as Scope, "native")).toBe(false);
});
it("resolves plain names, badged collisions and IDs without using a hash as a tie breaker", () => {
  const x = PLATFORM_DEFAULT_GOVERNANCE_SKILLS[0]!;
  const builtin = { name: x.name, ref: { id: x.skill, digest: x.version, rev: "1" } };
  const custom = { name: "建立 AI 组织", ref: { id: "custom", digest: "a".repeat(64), rev: "1" } };
  expect(resolveSkill({ name: custom.name }, [builtin])).toBe(builtin);
  expect(resolveSkill({ name: custom.name }, [builtin, custom])).toBe(custom);
  expect(resolveSkill({ name: x.name }, [builtin, custom])).toBe(builtin);
  const same = { ...custom, name: x.name };
  expect(() => resolveSkill({ name: x.name, version: x.version }, [builtin, same])).toThrow(
    "技能名称有歧义",
  );
  expect(resolveSkill({ skillId: x.skill }, [builtin, same])).toBe(builtin);
  expect(() => resolveSkill({ skillId: x.skill, version: custom.ref.digest }, [builtin])).toThrow(
    "版本已变更",
  );
});

it("resolves a stale short name against the current skill without guessing collisions", () => {
  const p = PLATFORM_DEFAULT_GOVERNANCE_SKILLS[0]!;
  const current = { name: p.name, ref: { id: p.skill, digest: p.version, rev: "1" } };
  const args = { name: "建立 AI 组织", version: "0".repeat(64) };
  expect(() => resolveSkill(args, [current])).toThrow("版本已变更");
  expect(failedSkillRef(args, [current])).toEqual(current.ref);
  expect(
    failedSkillRef(args, [current, { ...current, ref: { ...current.ref, id: "another" } }]),
  ).toBeNull();
  expect(failedSkillRef({ ...args, skillId: "mismatch" }, [current])).toBeNull();
});
