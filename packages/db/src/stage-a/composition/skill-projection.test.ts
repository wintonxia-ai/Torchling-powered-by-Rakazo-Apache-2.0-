import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import {
  baseSkills,
  harnessSkills,
  legacySkillAliases,
  officeSkillCatalog,
} from "./office-skills.prompt.js";
import { orgSkillCatalog } from "./org-skills.prompt.js";
import { PLATFORM_DEFAULT_GOVERNANCE_SKILLS as originals } from "./platform-default-skills.js";
import type { SkillBinding, SkillContext } from "./skill-projection.js";
import {
  computeSlotSummary,
  projectSkills,
  readableProjection,
  roleDefaultSkillIds,
  skillIndex,
} from "./skill-projection.js";

const cloud = {
  channel: "native",
  orgId: "tenant-a",
  userId: "owner",
  spaceId: "home",
  governanceEligible: true,
} as const;
const forRole = (roleId: string, props: SkillContext = {}, bindings: SkillBinding[] = []) =>
  projectSkills({ ...cloud, roleId, ...props }, bindings);
const names = (rows: readonly SkillBinding[]) =>
  rows.map((x) => x.skill.split(":").at(-1)).join(",");
const custom = (id: string, body = "本空间方法"): SkillBinding => ({
  skill: id,
  name: id,
  body,
  revision: "1",
  version: createHash("sha256").update(body).digest("hex"),
  orgId: "tenant-a",
  ownerId: "owner",
  spaceId: "home",
});
const official = (id: string, body = "企业官方方法"): SkillBinding => ({
  skill: id,
  name: id,
  body,
  revision: "1",
  version: createHash("sha256").update(body).digest("hex"),
  sourceKind: "official",
  orgId: "tenant-a",
  spaceId: "home",
});
it.each([
  ["ROLE-001", "guide,task-breakdown,meeting-minutes,status-report"],
  ["", "task-breakdown,meeting-minutes"],
  ["J01", "task-breakdown,meeting-minutes,status-report"],
  ["J07", "research-verify,table-reconcile,humanizer-zh"],
  ["J02", "task-breakdown,plan-review,qa-checklist"],
  ["J03", "task-breakdown,plan-review,qa-checklist"],
  ["J04", "qa-checklist,plan-review,table-reconcile"],
  ["J05", "humanizer-zh,help-guide-writer,research-verify"],
  ["J06", "copywriting-dual,humanizer-zh,research-verify"],
  ["ROLE-009", "meeting-minutes,email-draft,status-report,table-reconcile"],
  ["J08", "meeting-minutes,email-draft,status-report,table-reconcile"],
  ["J09", "compliance-review,email-draft,status-report,table-reconcile"],
  ["J10", "compliance-review,email-draft,status-report,table-reconcile"],
  ["J17", "expert-panel-debate,owner-plain-briefing,research-verify"],
  ["J18", "security-compliance-audit,plan-review"],
  ["J19", "quote-contract-quick-audit,task-breakdown,table-reconcile"],
  ["J20", "humanizer-zh,help-guide-writer,copywriting-dual"],
  ["ROLE-011", "diagnose-propose,research-verify"],
  ["ROLE-012", "independent-eval,qa-checklist,table-reconcile"],
  ["private/ROLE-015", "task-breakdown,plan-review,qa-checklist"],
])("projects the %s profile", (roleId, expected) => {
  const { active, governance } = forRole(roleId!);
  expect(names(active)).toBe(expected);
  expect(names(governance)).toBe(
    roleId === "ROLE-011"
      ? "design-position-six,internal-workflow"
      : roleId === "ROLE-001"
        ? "router"
        : "",
  );
  expect(active.every((x) => x.runtime_capability === "prompt-only")).toBe(true);
  expect(skillIndex([...active, ...governance]).length).toBeLessThanOrEqual(1600);
});
it("caps the evolution officer at four and keeps evaluation read-only even with extra bindings", () => {
  const manuals = officeSkillCatalog.filter((x) => x.id.startsWith("builtin:evolution:"));
  expect(manuals.map((x) => x.id)).toEqual([
    "builtin:evolution:diagnose-propose",
    "builtin:evolution:independent-eval",
  ]);
  const bindings = [
    ...originals,
    ...manuals,
    custom("write"),
    { ...custom("script"), runtime_capability: "sandbox-exec" as const },
  ];
  for (const terminal of [false, true]) {
    const ctx = {
      ...cloud,
      terminal,
      sandbox: true,
      permissionMode: "full_access",
      governanceIntent: true,
      workDecisionTool: true,
    };
    const officer = readableProjection({ ...ctx, roleId: "ROLE-011" }, bindings);
    expect(officer.length).toBeLessThanOrEqual(4);
    expect(officer[0]).toMatchObject({
      skill: "builtin:evolution:diagnose-propose",
      runtime_capability: "prompt-only",
    });
    const judge = { ...ctx, roleId: "ROLE-012" };
    const readable = readableProjection(judge, bindings);
    expect(readable.map((s) => s.skill)).toEqual([
      "builtin:evolution:independent-eval",
      "builtin:office:qa-checklist",
      "builtin:office:table-reconcile",
    ]);
    expect(
      readable.every(
        (s) => "mode" in s && s.mode === "readonly_audit" && s.runtime_capability === "prompt-only",
      ),
    ).toBe(true);
    expect(projectSkills(judge, bindings).governance).toEqual([]);
    expect(
      readableProjection({ ...judge, inactiveIds: ["builtin:office:qa-checklist"] }, bindings),
    ).toHaveLength(2);
  }
  expect(
    forRole("ROLE-003", {}, bindings).active.some((x) => x.skill.startsWith("builtin:evolution:")),
  ).toBe(false);
});

it("separates owner, tenant, service, project and read-disabled contexts", () => {
  const secret = custom("secret");
  for (const changed of [
    { orgId: "other" },
    { userId: "other" },
    { spaceId: "other" },
    { channel: "service" as const },
    { spaceKind: "project" as const },
  ]) {
    const p = forRole("ROLE-001", changed, [secret, { ...secret, state: "paused" }]);
    expect(JSON.stringify(p)).not.toContain("secret");
  }
  expect(names(forRole("ROLE-001", { channel: "service" }).active)).toBe(
    "research-verify,task-breakdown",
  );
  expect(names(forRole("", { spaceKind: "project" }).active)).toBe(
    "meeting-minutes,task-breakdown,status-report",
  );
  for (const channel of ["group", "supervision", "consult", "workflow"] as const)
    expect(forRole("ROLE-001", { channel }, [secret]).active).toHaveLength(0);
  expect(forRole("ROLE-001", { disabled: true }).active).toHaveLength(0);
  expect(
    forRole("ROLE-001", { governanceEligible: false }, [...originals]).governance,
  ).toHaveLength(0);
});
it.each([
  ["ROLE-005", "engineering-gate"],
  ["ROLE-015", "engineering-gate"],
  ["ROLE-007", "qa-evidence"],
  ["ROLE-006", "ui-craft"],
])("switches %s in memory and restores all bindings", (roleId, gate) => {
  const bindings = [
    custom("a"),
    custom("b"),
    custom("c"),
    custom("cloud-connector"),
    custom("torchling-bot-creator"),
    custom("d", "node local.mjs"),
  ];
  const prior = structuredClone(bindings);
  const before = forRole(roleId!, {}, bindings);
  const terminal = forRole(roleId!, { terminal: true, permissionMode: "read_only" }, bindings);
  expect(terminal.active[0]?.skill).toBe(`builtin:harness:${gate}`);
  expect(terminal.active).toHaveLength(5);
  expect(terminal.active.every((x) => x.mode === "readonly_audit")).toBe(true);
  expect(names(terminal.active)).not.toMatch(/qa-checklist|connector|creator/);
  expect(terminal.suspended.map((x) => x.skill)).toEqual(
    expect.arrayContaining(["c", "cloud-connector", "torchling-bot-creator", "d"]),
  );
  expect(skillIndex(terminal.active).length).toBeLessThanOrEqual(1200);
  expect(before.active.some((x) => x.skill.startsWith("builtin:harness:"))).toBe(false);
  expect(forRole(roleId!, {}, bindings)).toEqual(before);
  expect(bindings).toEqual(prior);
});
it("requires approved same-tenant exact versions to replace the terminal gate", () => {
  const r = custom("ys-engineering", "node scripts/gate.mjs");
  const l1 = {
    ...r,
    state: "enabled",
    runtime_capability: "local-harness" as const,
    approvedReplacement: { target: harnessSkills[0]!.skill, digest: r.version },
  };
  const get = (x: SkillBinding) => forRole("ROLE-015", { terminal: true }, [x]).active[0]?.skill;
  expect(get(l1)).toBe("ys-engineering");
  for (const x of [
    { ...l1, body: "tampered" },
    { ...l1, orgId: "other" },
    { ...l1, state: "paused" },
    { ...l1, approvedReplacement: undefined },
  ])
    expect(get(x)).toBe("builtin:harness:engineering-gate");
  expect(names(forRole("ROLE-015", {}, [l1]).active)).not.toContain("ys-engineering");
});
it("gates MCP and old read IDs without changing revision, digest or the 8 baseline records", () => {
  expect(baseSkills).toHaveLength(8);
  const cad = officeSkillCatalog.find((x) => x.id.includes("sculta"))!;
  expect(cad.requires_mcp).toEqual(["sculta"]);
  expect(JSON.stringify(forRole("", {}, [cad]))).not.toContain("sculta");
  expect(forRole("", { mcp: ["sculta"] }, [cad]).active.at(-1)?.skill).toBe(cad.id);
  for (const alias of legacySkillAliases) {
    const skill = officeSkillCatalog.find((x) => x.id === alias.target)!;
    const p = forRole("", {}, [{ ...skill, skill: alias.id }]);
    expect(p.active.at(-1)).toMatchObject({
      skill: alias.target,
      version: skill.version,
      revision: skill.revision,
    });
  }
});
it("reserves organization creation for a verified private main bot with live skill access", () => {
  const main = { ...cloud, spaceKind: "private", mainBot: true, roleId: "ROLE-001" } as const;
  const name = "torchling-org-creator";
  const creator = (patch: SkillContext) =>
    readableProjection({ ...main, ...patch }, originals).find((x) => x.name === name);
  expect(creator({})).toMatchObject({
    runtime_capability: "prompt-only",
    sourceKind: "platform_builtin",
    body: expect.stringContaining("propose_ai_org"),
  });
  for (const override of [
    { mainBot: false },
    { governanceEligible: false },
    { disabled: true },
    { terminal: true },
    { spaceKind: "organization" },
    { channel: "service" },
    { roleId: "ROLE-012" },
  ] as const)
    expect(creator(override)).toBeUndefined();
});
it("only expands governance under intent and keeps tool-only decision separate", () => {
  const root = { ...cloud, roleId: "ROLE-001" };
  const read = (c: SkillContext) => readableProjection({ ...root, ...c }, originals);
  expect(read({})).toHaveLength(5);
  expect(read({ governanceIntent: true })).toHaveLength(11);
  expect(names(read({ governanceIntent: true }))).not.toContain("structured-decision");
  expect(names(read({ workDecisionTool: true }))).toContain("structured-decision");
  expect(names(read({ roleId: "ROLE-012", governanceIntent: true, workDecisionTool: true }))).toBe(
    "independent-eval,qa-checklist,table-reconcile",
  );
  expect(names(read({ terminal: true }))).not.toMatch(/guide|router/);
  expect(skillIndex(forRole("ROLE-001").governance).length).toBeLessThanOrEqual(110);
  expect(skillIndex(read({}))).not.toMatch(/[0-9a-f]{64}/);
});
it("suspends oversized, stale, paused and unsupported entries before optional ones", () => {
  const p = forRole("", {}, [
    { ...custom("optional"), priority: 3 },
    custom("a"),
    custom("b"),
    custom("c"),
    custom("x".repeat(1700)),
    { ...custom("stale"), body: "changed" },
    { ...custom("p"), state: "paused" },
  ]);
  expect(names(p.active)).toBe("task-breakdown,meeting-minutes,a,b,c");
  expect(p.suspended).toHaveLength(4);
  const t = forRole("", { terminal: true }, [custom("x".repeat(1201))]);
  expect(t.suspended[0]?.reason).toContain("索引");
});
it("projects bound enterprise official skills on public service bots and suspends overflow", () => {
  const extras = [official("svc-a"), official("svc-b"), official("svc-c"), official("svc-d")];
  const service = { spaceKind: "service" as const };
  const one = forRole("ROLE-001", service, extras.slice(0, 1));
  expect(names(one.active)).toBe("research-verify,task-breakdown,svc-a");
  expect(one.active.at(-1)).toMatchObject({ skill: "svc-a", sourceKind: "official" });
  const full = forRole("ROLE-001", service, extras);
  expect(names(full.active)).toBe("research-verify,task-breakdown,svc-a,svc-b,svc-c");
  expect(full.active).toHaveLength(5);
  expect(full.suspended.map((x) => x.skill)).toContain("svc-d");
  expect(full.suspended.find((x) => x.skill === "svc-d")?.reason).toContain("5 槽上限");
});
it("still rejects personal and platform governance skills on public service bots", () => {
  const service = { spaceKind: "service" as const };
  const rejected = [
    custom("private-custom"),
    { ...custom("private-trained"), sourceKind: "trained" },
    { ...official("owned-official"), ownerId: "owner" },
    {
      ...official("platform:gov:router"),
      sourceKind: "platform_builtin",
    },
    official("platform:gov:structured-decision"),
    ...originals,
  ];
  const p = forRole("ROLE-001", service, rejected);
  expect(JSON.stringify(p)).not.toMatch(
    /private-custom|private-trained|owned-official|platform:gov:/,
  );
  expect(names(p.active)).toBe("research-verify,task-breakdown");
  expect(p.governance).toHaveLength(0);
});

it("exposes all 8 enterprise built-in skills without crowding ROLE-001 and enforces 5-slot cap", () => {
  const addedIds = [
    "builtin:torchling:expert-panel-debate",
    "builtin:torchling:dual-bot-red-blue-review",
    "builtin:torchling:owner-plain-briefing",
    "builtin:torchling:quote-contract-quick-audit",
    "builtin:torchling:engineering-standard",
    "builtin:torchling:ui-craft-standard",
    "builtin:torchling:qa-five-gate-testing",
    "builtin:torchling:security-compliance-audit",
  ];
  for (const id of addedIds) {
    const entry = officeSkillCatalog.find((x) => x.id === id);
    expect(entry).toBeDefined();
    expect(entry!.body).not.toMatch(
      /大庆|D6\s*302|shanghai-web|192\.168\.|100\.\d+\.\d+\.\d+|夏总|\bxwt\b|滑台|yansheng|rakazo/i,
    );
  }
  const main = forRole("ROLE-001");
  expect(main.active).toHaveLength(4);
  expect(main.active.some((x) => addedIds.includes(x.skill))).toBe(false);

  const first = officeSkillCatalog.find((x) => x.id === addedIds[0])!;
  const second = officeSkillCatalog.find((x) => x.id === addedIds[2])!;
  const mounted = forRole("ROLE-001", {}, [
    { ...first, sourceKind: "official", orgId: "tenant-a", spaceId: "home", ownerId: "owner" },
    { ...second, sourceKind: "official", orgId: "tenant-a", spaceId: "home", ownerId: "owner" },
  ]);
  expect(mounted.active).toHaveLength(5);
  expect(mounted.active.at(-1)?.skill).toBe(first.id);
  expect(mounted.suspended.find((x) => x.skill === second.id)?.reason).toContain("5 槽上限");
});

it("computes slotSummary accurately across roles, router exclusion, and paused default builtins", () => {
  const main = forRole("ROLE-001");
  expect(computeSlotSummary(main)).toEqual({ used: 4, limit: 5, remaining: 1 });
  expect(roleDefaultSkillIds({ ...cloud, roleId: "ROLE-001" })).toEqual([
    "builtin:torchling:guide",
    "builtin:office:task-breakdown",
    "builtin:office:meeting-minutes",
    "builtin:office:status-report",
  ]);

  // Pausing one default frees a slot without duplicating suspended entries
  const guide = officeSkillCatalog.find((s) => s.id === "builtin:torchling:guide")!;
  const pausedGuide = forRole("ROLE-001", { inactiveIds: [guide.id] }, [
    {
      ...guide,
      sourceKind: "official",
      state: "paused",
      orgId: "tenant-a",
      spaceId: "home",
      ownerId: "owner",
    },
  ]);
  expect(computeSlotSummary(pausedGuide)).toEqual({ used: 3, limit: 5, remaining: 2 });
  expect(pausedGuide.suspended.filter((s) => s.skill === guide.id)).toHaveLength(1);

  // ROLE-011 counts non-router governance docs against its 4-slot cap
  const evolution = forRole("ROLE-011");
  expect(computeSlotSummary(evolution)).toEqual({ used: 4, limit: 4, remaining: 0 });

  // ROLE-012 has a fixed 3-slot cap
  const evaluator = forRole("ROLE-012");
  expect(computeSlotSummary(evaluator)).toEqual({ used: 3, limit: 3, remaining: 0 });
});

it("reads full organization packs alongside five business slots, never via a direct binding", () => {
  const orgSkillIds = orgSkillCatalog.map((item) => item.id);
  const ctx = {
    ...cloud,
    spaceKind: "organization" as const,
    roleId: "ROLE-003",
    orgSeatRole: "Producer" as const,
    orgSkillIds,
  };
  const bindings = [custom("a"), custom("b"), ...orgSkillCatalog];
  const projection = projectSkills(ctx, bindings);
  expect(projection.orgSkills).toHaveLength(4);
  const review = "builtin:torchling:dual-bot-red-blue-review";
  const redTeam = forRole("J18", {
    spaceKind: "organization",
    orgSkillIds: [review],
    orgSeatRole: "Reviewer",
  });
  expect(redTeam.orgSkills.map((x) => x.skill)).toEqual([review]);
  expect(redTeam.orgSkills[0]?.description).toContain("独立复核");
  expect(computeSlotSummary(redTeam).used).toBe(2);
  expect(roleDefaultSkillIds({ ...cloud, roleId: "J18" })).not.toContain(review);
  expect(
    projection.orgSkills.every(
      (row) => row.consumesSlot === false && row.orgSeatRole === "Producer",
    ),
  ).toBe(true);
  expect(computeSlotSummary(projection)).toEqual({ used: 5, limit: 5, remaining: 0 });
  expect(projection.active.some((row) => orgSkillIds.includes(row.skill))).toBe(false);
  expect(
    readableProjection(ctx, bindings).filter((row) => orgSkillIds.includes(row.skill)),
  ).toEqual(projection.orgSkills);
  for (const changed of [
    { spaceKind: "service" },
    { spaceKind: "private" },
    { spaceKind: "project" },
    { terminal: true },
    { disabled: true },
    { orgSkillIds: [] },
  ] as const) {
    expect(
      readableProjection({ ...ctx, ...changed }, bindings).some((row) =>
        orgSkillIds.includes(row.skill),
      ),
    ).toBe(false);
  }
  expect(
    forRole("J18", { spaceKind: "private" }).active.some((row) => orgSkillIds.includes(row.skill)),
  ).toBe(false);
});
it("restricts the independent evaluator to the read-only evolution loop even with forged extra packs", () => {
  const ctx = {
    ...cloud,
    spaceKind: "organization" as const,
    roleId: "ROLE-012",
    orgSkillIds: orgSkillCatalog.map((x) => x.id),
  };
  expect(projectSkills(ctx, []).orgSkills).toEqual([]);
  const evolution = { ...ctx, orgKind: "evolution" };
  const p = projectSkills(evolution, orgSkillCatalog);
  expect(p.orgSkills).toMatchObject([
    {
      skill: "builtin:org:evolution-regression-loop",
      mode: "readonly_audit",
      orgSeatRole: "Reviewer",
      consumesSlot: false,
    },
  ]);
  expect(computeSlotSummary(p)).toEqual({ used: 3, limit: 3, remaining: 0 });
  expect(
    readableProjection(evolution, orgSkillCatalog).every(
      (x) => "mode" in x && x.mode === "readonly_audit",
    ),
  ).toBe(true);
});
