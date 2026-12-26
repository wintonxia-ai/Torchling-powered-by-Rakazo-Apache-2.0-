import type {
  Effect,
  ExecutionContext,
  Ref,
  RevocationDomain,
  Scope,
} from "@rakazo/contracts/stage-a";
import { sameRef } from "@rakazo/contracts/stage-a";

export { AccessCommitDenied, OperationKeyConflict } from "./commit.js";

export type ResourceGrant = {
  source:
    | "bot"
    | "person"
    | "position"
    | "task"
    | "directory"
    | "engine"
    | "skill"
    | "device"
    | "model"
    | "data";
  subject: string;
  action: string;
  orgId: string;
  spaceId: string;
  target: Ref;
  validUntil: string;
  restriction?: string;
};

export type AccessFacts = {
  scope: Scope;
  identity: Ref;
  actorMode: ExecutionContext["permission"]["actorMode"];
  membership: "owner" | "admin" | "member" | null;
  governance:
    | "enterprise"
    | "project"
    | "organization"
    | "coordinate"
    | "accept"
    | "appointment"
    | "publishSkill"
    | "deploy"
    | "ordinary";
  leader?: string;
  leads?: readonly string[];
  coordinator?: string;
  designated?: string;
  currentStep?: string;
  applicant?: string;
  summer?: string;
  recused?: boolean;
  deploymentOperator?: string;
  space: "private" | "project" | "public" | "ai";
  owner: string;
  member: boolean;
  audience: boolean;
  participant: boolean;
  supervisionStore?: "separate-encrypted";
  access: readonly string[];
  domain: RevocationDomain;
  epoch: string;
  revoked: readonly RevocationDomain[];
  eventSeq?: string;
  periods?: readonly { from: string; until?: string }[];
  enabled: boolean;
  prohibited: boolean;
  appointments: readonly Ref[];
  policyRev: string;
  object: { orgId: string; spaceId: string; ref: Ref; allowed: boolean };
  grants: readonly ResourceGrant[];
  dependencies: readonly Pick<ResourceGrant, "source" | "subject" | "target" | "action">[];
  delegateDisk: boolean;
  currentBinding?: Ref;
  terminal: boolean;
  validUntil: string;
  classification: Effect;
  confirmation: {
    enterprise?: "auto_review" | "run_all";
    personal?: "auto_review" | "run_all" | "inherit";
    ask: boolean;
    exempt: boolean;
    personalExempt?: boolean;
    terminalRule?: "ask" | "allow" | "review";
    required: readonly ("collaboration" | "B11" | "mandatory")[];
    review: "safe" | "ask" | "deny" | "unavailable";
    reviewer: string;
    receipt?: {
      id: string;
      digest: string;
      validUntil: string;
      decider: string;
      state: "approved" | "denied" | "revoked" | "timeout" | "pending";
    };
  };
};

export type AccessSubject = Omit<ExecutionContext, "permission" | "position"> & {
  position: Pick<
    NonNullable<ExecutionContext["position"]>,
    "appointment" | "additions" | "contentDigest"
  > | null;
  actorMode: AccessFacts["actorMode"];
};
export function governs(f: AccessFacts, ctx: AccessSubject) {
  const { userId, botId } = ctx.scope;
  if (!f.membership || !sameRef(ctx.identity, f.identity) || !f.enabled || f.prohibited)
    return false;
  if (f.space === "ai" && f.owner !== userId && f.governance === "organization") return false;
  switch (f.governance) {
    case "enterprise":
      return f.membership === "owner" || f.membership === "admin";
    case "project":
      return f.leads?.length === 1 && f.leads[0] === userId;
    case "organization":
      return f.leader === userId && f.owner === userId;
    case "coordinate":
      return f.coordinator === botId;
    case "accept":
      return f.designated === userId && f.currentStep === ctx.trace.stepId;
    case "appointment":
      return f.summer === userId && f.recused === false && !!f.applicant && f.applicant !== userId;
    case "publishSkill":
      return !!f.applicant && f.applicant !== userId && f.designated === userId;
    case "deploy":
      return f.deploymentOperator === userId;
    case "ordinary":
      return true;
    default:
      return false;
  }
}

export function visible(f: AccessFacts, ctx: AccessSubject, e: Effect) {
  const { scope } = ctx;
  if (!f.access.includes(e.action) || f.revoked.includes(f.domain) || f.epoch !== ctx.authEpoch)
    return false;
  if (e.action === "debug" && f.domain !== "debug") return false;
  if (f.domain === "debug" && !f.access.includes("debug")) return false;
  if (
    scope.channel === "supervision" &&
    (f.supervisionStore !== "separate-encrypted" ||
      !f.access.includes("supervise") ||
      (f.domain === "execution" &&
        !["read", "send", "space_list", "space_read"].includes(e.action) &&
        !(
          f.space === "project" &&
          ["torchling_project_task_list", "torchling_project_task_create"].includes(e.action)
        )))
  )
    return false;
  if (scope.channel === "service" && !f.access.includes("service")) return false;
  if (
    scope.channel === "group" &&
    ["history", "backfill", "search", "notify", "cache"].includes(e.action) &&
    f.eventSeq === undefined
  )
    return false;
  const seq = f.eventSeq;
  if (
    seq !== undefined &&
    !f.periods?.some(
      (p) => BigInt(p.from) <= BigInt(seq) && (!p.until || BigInt(seq) < BigInt(p.until)),
    )
  )
    return false;
  switch (f.space) {
    case "private":
      return f.owner === scope.userId;
    case "project":
      return f.member && f.audience;
    case "public":
      return f.audience;
    case "ai":
      return f.participant && f.audience;
    default:
      return false;
  }
}

export function resources(f: AccessFacts, ctx: AccessSubject, e: Effect, now: number) {
  if (!f.object.allowed || ctx.scope.orgId !== f.object.orgId || !sameRef(f.object.ref, e.target))
    return false;
  if (f.actorMode !== ctx.actorMode || !["delegate", "position"].includes(f.actorMode))
    return false;
  if (
    f.terminal &&
    (!f.currentBinding ||
      !ctx.binding ||
      !sameRef(f.currentBinding, ctx.binding) ||
      !f.confirmation.terminalRule)
  )
    return false;
  if (f.terminal && !f.dependencies.some((d) => d.source === "engine")) return false;
  if (e.action === "disk.delegate" && !f.delegateDisk) return false;
  const p = ctx.position;
  if (
    p &&
    ![p.appointment, ...p.additions.map((a) => a.appointment)].every((a) =>
      f.appointments.some((b) => sameRef(a, b)),
    )
  )
    return false;
  if (f.actorMode === "position" && !p) return false;
  const needed = [...f.dependencies];
  const target = { action: e.action, target: e.target };
  needed.push({ source: "bot", subject: ctx.scope.botId, ...target });
  if (f.actorMode === "delegate")
    needed.push({ source: "person", subject: ctx.scope.userId, ...target });
  else if (p) needed.push({ source: "position", subject: p.appointment.id, ...target });
  if (ctx.purpose === "work")
    needed.push({ source: "task", subject: ctx.trace.workId ?? ctx.rootId, ...target });
  if (e.action === "send" && !ctx.selectedModel) return false;
  if (ctx.selectedModel)
    needed.push({
      source: "model",
      subject: ctx.selectedModel.id,
      target: ctx.selectedModel,
      action: "egress",
    });
  for (const skill of ctx.skills)
    needed.push({ source: "skill", subject: skill.id, target: skill, action: "use" });
  if (f.terminal && ctx.binding)
    needed.push({
      source: "device",
      subject: ctx.binding.id,
      target: ctx.binding,
      action: "execute",
    });
  return needed.every((n) =>
    f.grants.some(
      (g) =>
        g.orgId === ctx.scope.orgId &&
        g.spaceId === f.object.spaceId &&
        g.source === n.source &&
        g.subject === n.subject &&
        g.action === n.action &&
        sameRef(g.target, n.target) &&
        !g.restriction &&
        Date.parse(g.validUntil) > now &&
        Date.parse(g.validUntil) >= Date.parse(f.validUntil),
    ),
  );
}
