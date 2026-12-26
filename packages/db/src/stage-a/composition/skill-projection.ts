import { createHash } from "node:crypto";
import type { Scope } from "@rakazo/contracts/stage-a";
import { enterpriseNormDesigner, organizationCreator } from "@rakazo/contracts/stage-a";
import { publicJobRoles } from "@rakazo/core";
import { canonicalSkillId, harnessSkills, officeSkillCatalog } from "./office-skills.prompt.js";
import { allowedOrgSkillIds, orgSkillCatalog } from "./org-skills.prompt.js";
import {
  governanceRouter,
  governanceSkill,
  isPlatformSkill,
  PLATFORM_DEFAULT_GOVERNANCE_SKILLS,
} from "./platform-default-skills.js";

export type SkillContext = Partial<Scope> & {
  roleId?: string | null;
  orgSkillIds?: readonly string[];
  orgSeatRole?: "Lead" | "Producer" | "Reviewer";
  orgKind?: string;
  mainBot?: boolean;
  governanceEligible?: boolean;
  disabled?: boolean;
  spaceKind?: "private" | "personal" | "organization" | "project" | "service" | "public";
  terminal?: boolean;
  permissionMode?: string;
  mcp?: readonly string[];
  sandbox?: boolean;
  inactiveIds?: readonly string[];
  projectAllowlist?: readonly string[];
  governanceIntent?: boolean;
  workDecisionTool?: boolean;
  enterpriseAdmin?: boolean;
  enterpriseEvolutionEnabled?: boolean;
};
type Capability = "prompt-only" | "local-harness" | "sandbox-exec";
export type SkillBinding = {
  skill: string;
  name: string;
  revision: string;
  version: string;
  body: string;
  sourceKind?: string;
  state?: string;
  active?: boolean;
  description?: string;
  runtime_capability?: Capability;
  slot_family?: string;
  priority?: number;
  requires_mcp?: readonly string[];
  orgId?: string;
  spaceId?: string;
  ownerId?: string;
  botId?: string;
  /** Only a verified deployment manifest can supply this target and digest. */
  approvedReplacement?: { target: string; digest: string };
};
export type ProjectedSkill = SkillBinding & {
  runtime_capability: Capability;
  slot_family: string;
  priority: number;
  mode: "readonly_audit" | "standard";
};
export const skillLimits = Object.freeze({
  slots: 5,
  index: 1600,
  terminalIndex: 1200,
  expansion: 4000,
});
const task = "task-breakdown",
  minutes = "meeting-minutes",
  status = "status-report",
  research = "research-verify",
  table = "table-reconcile",
  human = "humanizer-zh",
  plan = "plan-review",
  qa = "qa-checklist",
  mail = "email-draft";
const engineering = [task, plan, qa],
  coordination = [task, minutes, status],
  admin = [minutes, mail, status, table],
  finance = ["compliance-review", mail, status, table];
const defaults: Record<string, string[]> = {
  "ROLE-001": ["guide", ...coordination],
  "ROLE-002": coordination,
  "ROLE-003": [research, table, human],
  "ROLE-004": engineering,
  "ROLE-005": engineering,
  "ROLE-006": [plan, qa, human],
  "ROLE-007": [qa, plan, table],
  "ROLE-008": [human, "help-guide-writer", research],
  "ROLE-009": admin,
  "ROLE-010": [plan, task],
  "ROLE-011": ["diagnose-propose", research],
  "ROLE-012": ["independent-eval", qa, table],
  "ROLE-013": engineering,
  "ROLE-014": [research, table, human],
  "ROLE-015": engineering,
  J06: ["copywriting-dual", human, research],
  J08: admin,
  J09: finance,
  J10: finance,
  J17: ["expert-panel-debate", "owner-plain-briefing", research],
  J18: ["security-compliance-audit", plan],
  J19: ["quote-contract-quick-audit", task, table],
  J20: [human, "help-guide-writer", "copywriting-dual"],
};
function profile(c: SkillContext) {
  const key = c.roleId?.replace(/^private\//, "") ?? "";
  const id = Object.hasOwn(defaults, key)
    ? key
    : Object.hasOwn(publicJobRoles, key)
      ? publicJobRoles[key]!
      : "";
  const service = c.channel === "service" || c.spaceKind === "service" || c.spaceKind === "public";
  const project = c.spaceKind === "project";
  const terminal = c.channel === "local" || c.terminal === true;
  const main =
    c.mainBot === true || (c.mainBot !== false && (id === "ROLE-001" || key === "personal-main"));
  const role = id === "ROLE-001" && !main ? "" : id || (main ? "ROLE-001" : "");
  const enabled =
    !c.disabled && (c.channel === "native" || c.channel === "service" || c.channel === "local");
  const gate = ["ROLE-005", "ROLE-013", "ROLE-015"].includes(role)
    ? "engineering-gate"
    : role === "ROLE-007"
      ? "qa-evidence"
      : role === "ROLE-006"
        ? "ui-craft"
        : undefined;
  return { role, main, service, project, terminal, enabled, gate };
}

export function hasLocalSkillCode(text: string) {
  return /(?:\.(?:mjs|cjs|ps1|bat|cmd|sh|exe)\b|(?:^|\s)(?:node|npm|pnpm|git|powershell|bash)\s+[./\w-]|(?:ys-engineering|ys-qa-testing|torchling-craft|local-harness|sandbox-exec)\b|\b[a-z]:[\\/])/im.test(
    text.normalize("NFKC"),
  );
}
export function skillExpansionCost(text: string) {
  // UTF-8 bytes upper bound byte-level tokenization, including mixed scripts.
  return Buffer.byteLength(text, "utf8");
}
export function skillIndex(rows: readonly (SkillBinding & { mode?: string })[]) {
  return rows
    .map((s) =>
      [s.skill, s.name, s.description ?? "", s.mode === "readonly_audit" ? "仅审阅" : ""]
        .filter(Boolean)
        .join(" · "),
    )
    .join("\n");
}
function projected(
  row: SkillBinding,
  priority: number,
  mode: ProjectedSkill["mode"],
): ProjectedSkill {
  return {
    ...row,
    priority,
    mode,
    slot_family: row.slot_family ?? row.skill,
    runtime_capability: row.runtime_capability ?? "prompt-only",
  };
}
function permitted(c: SkillContext, b: SkillBinding) {
  return (
    (!b.orgId || b.orgId === c.orgId) &&
    (!b.spaceId || b.spaceId === c.spaceId) &&
    (!b.ownerId || b.ownerId === c.userId) &&
    (!b.botId || b.botId === c.botId)
  );
}

export type SlotSummary = {
  used: number;
  limit: number;
  remaining: number;
};

export function roleDefaultSkillIds(context: SkillContext): string[] {
  const { role, service, project, enabled } = profile(context);
  if (!enabled) return [];
  const slots = service
    ? [research, task]
    : project
      ? [minutes, task, status]
      : (defaults[role] ?? [task, minutes]);
  return slots.flatMap((slot) => {
    const recipe = officeSkillCatalog.find(
      (s) => s.slot_family === slot || s.id.endsWith(`:${slot}`),
    );
    return recipe ? [recipe.id] : [];
  });
}

export function computeSlotSummary(projection: {
  active: readonly { skill: string }[];
  governance?: readonly { skill: string }[];
  orgSkills?: readonly { skill: string }[];
  suspended?: readonly { skill: string }[];
  limit: number;
}): SlotSummary {
  const suspendedIds = new Set((projection.suspended ?? []).map((s) => s.skill));
  const occupied = new Set(
    projection.active
      .filter(
        (row) =>
          !isPlatformSkill(row.skill) &&
          !orgSkillCatalog.some((pack) => pack.id === row.skill) &&
          !suspendedIds.has(row.skill),
      )
      .map((row) => row.skill),
  );
  for (const row of [
    ...(projection.governance ?? []),
    ...projection.active.filter((x) => isPlatformSkill(x.skill)),
  ]) {
    if (
      row.skill !== governanceRouter.skill &&
      !orgSkillCatalog.some((pack) => pack.id === row.skill) &&
      !suspendedIds.has(row.skill)
    ) {
      occupied.add(row.skill);
    }
  }
  const used = occupied.size;
  const limit = Math.max(0, projection.limit);
  return { used, limit, remaining: Math.max(0, limit - used) };
}

/** Read-only projection. Bindings are already ACL-filtered rows, never tool arguments. */
export function projectSkills(context: SkillContext, bindings: readonly SkillBinding[]) {
  const c = context;
  // Tenant-scoped inactive IDs are applied after alias normalization.
  const inactive = new Set(c.inactiveIds?.map(canonicalSkillId));
  const { role, main, service, project, terminal, enabled, gate } = profile(c);
  const active: ProjectedSkill[] = [],
    suspended: (ProjectedSkill & { reason: string })[] = [],
    governance: ProjectedSkill[] = [];
  const evaluator = role === "ROLE-012";
  const limit = evaluator ? 3 : role === "ROLE-011" ? 4 : skillLimits.slots;
  const cap = terminal ? skillLimits.terminalIndex : skillLimits.index;
  const mode =
    evaluator ||
    (terminal && c.permissionMode !== "full_access" && c.permissionMode !== "workspace_write")
      ? "readonly_audit"
      : "standard";
  const loaded = new Set<string>();
  const suspend = (v: ProjectedSkill, reason: string) => {
    suspended.push({ ...v, reason });
  };
  const add = (v: ProjectedSkill) => {
    if (
      loaded.has(v.skill) ||
      active.some((x) => x.slot_family === v.slot_family || x.name.trim() === v.name.trim())
    )
      return suspend(v, "同槽已有更高优先级技能");
    if (
      active.length + governance.filter((g) => g.skill !== governanceRouter.skill).length >=
      limit
    )
      return suspend(v, `因${terminal ? "终端" : ""} ${limit} 槽上限暂挂`);
    if (skillIndex([...active, v, ...governance]).length > cap) return suspend(v, "技能索引超限");
    active.push(v);
    loaded.add(v.skill);
  };
  const orgSkills: (ProjectedSkill & {
    consumesSlot: false;
    orgSeatRole: SkillContext["orgSeatRole"];
  })[] = [];
  if (!enabled)
    return { active, suspended, governance, orgSkills, reason: "当前通道未启用技能读取", limit };
  if (
    !terminal &&
    c.channel === "native" &&
    c.spaceKind === "organization" &&
    c.orgSkillIds?.length
  ) {
    const allowed = allowedOrgSkillIds(c.orgKind ?? "custom");
    const orgSeatRole = evaluator ? "Reviewer" : c.orgSeatRole;
    for (const pack of orgSkillCatalog) {
      if (!allowed.includes(pack.id) || !c.orgSkillIds.includes(pack.id) || inactive.has(pack.id))
        continue;
      if (evaluator && c.orgKind !== "evolution") continue;
      const seat =
        orgSeatRole === "Reviewer" ? "独立复核" : orgSeatRole === "Lead" ? "牵头协调" : "执行";
      orgSkills.push({
        ...projected(pack, 1, mode),
        consumesSlot: false,
        orgSeatRole,
        description: orgSeatRole ? `建议分工为${seat}，${pack.description}` : pack.description,
      });
    }
  }
  const official = PLATFORM_DEFAULT_GOVERNANCE_SKILLS;
  const eligible =
    c.governanceEligible ??
    bindings.some(
      (x) =>
        x.active !== false &&
        (!x.state || x.state === "enabled") &&
        official.some((g) => g.skill === x.skill && g.version === x.version && g.body === x.body) &&
        permitted(c, x),
    );
  if (!service && !project && eligible && !evaluator) {
    const rows =
      role === "ROLE-011"
        ? official.filter((g) =>
            ["platform:gov:design-position-six", "platform:gov:internal-workflow"].includes(
              g.skill,
            ),
          )
        : main || role === "ROLE-010"
          ? [governanceRouter]
          : [];
    for (const row of rows) {
      const g = projected({ ...row, description: row.shortPurpose }, 1, mode);
      if (terminal) suspend(g, "终端停用治理");
      else governance.push(g);
    }
  }
  const slots = service
    ? [research, task]
    : project
      ? [minutes, task, status]
      : (defaults[role] ?? [task, minutes]);
  const reserved = new Set<string>();
  if (terminal && gate && !service && !project) {
    const builtin = harnessSkills.find((x) => x.slot_family === gate)!;
    const replacement = bindings.find(
      (x) =>
        x.approvedReplacement?.target === builtin.skill &&
        x.orgId &&
        x.orgId === c.orgId &&
        permitted(c, x) &&
        x.approvedReplacement.digest === x.version &&
        x.runtime_capability === "local-harness" &&
        x.body?.trim() &&
        !/[\r\n]/.test(x.skill + x.name + (x.description ?? "")) &&
        x.version === createHash("sha256").update(x.body).digest("hex") &&
        x.state === "enabled" &&
        x.active !== false &&
        !/^(?:builtin:|platform:|torchling-)/i.test(x.skill) &&
        !x.requires_mcp?.some((m) => !c.mcp?.includes(m)) &&
        skillIndex([x]).length <= cap - 500,
    );
    if (replacement) reserved.add(replacement.skill);
    add(projected({ ...(replacement ?? builtin), slot_family: gate }, 0, mode));
  }
  for (const slot of slots) {
    const recipe = officeSkillCatalog.find(
      (s) => s.slot_family === slot || s.id.endsWith(`:${slot}`),
    )!;
    if (orgSkillCatalog.some((pack) => pack.id === recipe.id)) continue;
    const row = projected(recipe, 1, mode);
    if (inactive.has(row.skill)) suspend(row, "技能已停用");
    else if (terminal && (slot === mail || slot === "guide")) suspend(row, "仅云端可用");
    else if (terminal && !service && !project && gate && slot === qa) suspend(row, "终端同槽替换");
    else add(row);
  }
  for (const b of [...bindings].sort(
    (a, b) => Number(a.priority === 3) - Number(b.priority === 3),
  )) {
    if (!permitted(c, b) || reserved.has(b.skill) || isPlatformSkill(b.skill, b.sourceKind))
      continue;
    const id = canonicalSkillId(b.skill);
    if (orgSkillCatalog.some((pack) => pack.id === id)) continue;
    const recipe = officeSkillCatalog.find((x) => x.id === id);
    const v = projected(recipe ?? b, b.priority === 3 ? 3 : 2, mode);
    if (loaded.has(id) || (inactive.has(id) && suspended.some((x) => x.skill === id))) continue;
    // Public service bots may project bound enterprise official skills into the same 5-slot
    // budget as runtime. Personal custom/trained bindings and platform governance stay out.
    if (
      service &&
      (b.sourceKind !== "official" ||
        !!b.ownerId ||
        isPlatformSkill(b.skill, b.sourceKind) ||
        id.startsWith("platform:gov:"))
    )
      continue;
    if (
      project &&
      (!c.projectAllowlist?.includes(id) ||
        b.sourceKind !== "official" ||
        !b.orgId ||
        !b.spaceId ||
        b.ownerId)
    )
      continue;
    // The evaluator may only read its fixed checklist, even if a slot is vacant.
    if (evaluator || id.startsWith("builtin:evolution:")) {
      suspend(v, "仅允许岗位预置的评测与进化技能");
      continue;
    }
    if (v.requires_mcp?.some((m) => !c.mcp?.includes(m))) continue;
    if (inactive.has(id) || b.active === false || (b.state && b.state !== "enabled")) {
      suspend(v, "绑定已暂停或不可用");
      continue;
    }
    if (
      b.name.trim().toLowerCase() === organizationCreator.name ||
      b.name.trim().toLowerCase() === enterpriseNormDesigner.name.toLowerCase() ||
      b.name.trim().toLowerCase() === enterpriseNormDesigner.slug ||
      /(?:^|:)torchling-(?:bot-creator|org-creator|skill-creator|routine-orchestrator|enterprise-norm-designer)$|^torchling\/skill-engineering$/i.test(
        id,
      )
    ) {
      suspend(v, "元创造仅限受权云端按意图临时读取");
      continue;
    }
    if (!recipe && /^(?:builtin|platform):/i.test(id)) {
      suspend(v, "保留命名空间");
      continue;
    }
    if (recipe && b.version !== recipe.version) {
      suspend(v, "版本已变化");
      continue;
    }
    if (
      !recipe &&
      (!b.body?.trim() || createHash("sha256").update(b.body).digest("hex") !== b.version)
    ) {
      suspend(v, "正文或版本不可验证");
      continue;
    }
    if (
      terminal &&
      (v.slot_family === "cloud-connector" || v.slot_family === "guide" || id === "cloud-connector")
    ) {
      suspend(v, "仅云端可用");
      continue;
    }
    if (
      (v.runtime_capability !== "prompt-only" &&
        !(v.runtime_capability === "sandbox-exec" && c.sandbox && !terminal)) ||
      (v.runtime_capability === "prompt-only" &&
        hasLocalSkillCode([id, v.name, v.description, v.body].join("\n")))
    ) {
      suspend(v, "运行能力不匹配");
      continue;
    }
    if (/[\r\n]/.test(v.name + v.skill + (v.description ?? ""))) {
      suspend(v, "索引含多行内容");
      continue;
    }
    add(v);
  }
  return {
    active,
    suspended,
    governance,
    orgSkills,
    reason: terminal ? "终端" : service ? "公共服务" : project ? "项目" : "云端",
    limit,
  };
}

// A versioned document behind the router. It never displaces a business skill.
export const creatorGuide = Object.freeze(
  projected(
    governanceSkill(
      organizationCreator.id,
      organizationCreator.name,
      organizationCreator.description,
      organizationCreator.body,
    ),
    1,
    "standard",
  ),
);

export const enterpriseNormDesignerGuide = Object.freeze(
  projected(
    governanceSkill(
      enterpriseNormDesigner.id,
      enterpriseNormDesigner.name,
      enterpriseNormDesigner.description,
      enterpriseNormDesigner.body,
    ),
    1,
    "standard",
  ),
);

/** Expand only at explicit read time, never in the resident index. */
export function readableProjection(context: SkillContext, bindings: readonly SkillBinding[]) {
  const { active, governance, orgSkills } = projectSkills(context, bindings);
  const routed = governance.some((g) => g.skill === governanceRouter.skill);
  const creator =
    routed &&
    context.channel === "native" &&
    context.mainBot === true &&
    context.spaceKind === "private" &&
    !context.inactiveIds?.includes(organizationCreator.id)
      ? [creatorGuide]
      : [];
  const normDesigner =
    routed &&
    context.channel === "native" &&
    context.mainBot === true &&
    context.spaceKind === "private" &&
    context.enterpriseAdmin === true &&
    context.enterpriseEvolutionEnabled === true &&
    !context.inactiveIds?.includes(enterpriseNormDesigner.id)
      ? [enterpriseNormDesignerGuide]
      : [];
  const originals = routed
    ? PLATFORM_DEFAULT_GOVERNANCE_SKILLS.filter((g) =>
        g.skill === "platform:gov:structured-decision"
          ? context.workDecisionTool
          : context.governanceIntent,
      )
    : [];
  return [...active, ...governance, ...orgSkills, ...creator, ...normDesigner, ...originals];
}

export type SkillProjectionV1 = Pick<
  ProjectedSkill,
  "revision" | "runtime_capability" | "slot_family" | "priority"
> & {
  canonicalId: string;
  sha256: string;
  tenantScope: Pick<Scope, "orgId" | "spaceId" | "userId" | "botId">;
};
export function skillProjectionV1(
  scope: SkillContext & Scope,
  bindings: readonly SkillBinding[],
): SkillProjectionV1[] {
  const { orgId, spaceId, userId, botId } = scope;
  const { active, governance, orgSkills } = projectSkills(scope, bindings);
  return [...active, ...governance, ...orgSkills].map((s) => ({
    canonicalId: canonicalSkillId(s.skill),
    revision: s.revision,
    sha256: s.version,
    runtime_capability: s.runtime_capability,
    slot_family: s.slot_family,
    priority: s.priority,
    tenantScope: { orgId, spaceId, userId, botId },
  }));
}
