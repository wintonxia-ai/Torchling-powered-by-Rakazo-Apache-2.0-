import { createHash } from "node:crypto";
import type { Effect, Gate, PermissionFourLayerCheck } from "@rakazo/contracts/stage-a";
import {
  EffectSchema,
  PermissionFourLayerCheckSchema,
  ScopeSchema,
} from "@rakazo/contracts/stage-a";
import type { AccessFacts, AccessSubject } from "@rakazo/db";
import { governs, resources, visible } from "@rakazo/db";

const pass: Gate = { result: "pass", reason: "通过" };
const skip: Gate = { result: "skipped", reason: "前置检查未通过" };
const deny = (reason: string): Gate => ({ result: "deny", reason });
export function approvalDigest(c: AccessSubject, e: Effect, f: AccessFacts) {
  const { approvalId: _, ...action } = EffectSchema.parse(e);
  return createHash("sha256")
    .update(
      JSON.stringify([
        ScopeSchema.parse(c.scope),
        c.actorMode,
        c.identity,
        c.trace.requestId,
        c.rootId,
        c.trace.dispatchId,
        c.trace.stepId,
        c.goal,
        c.criteria,
        c.review,
        c.position?.appointment,
        c.position?.contentDigest,
        c.binding,
        c.selectedModel,
        c.skills,
        c.authEpoch,
        f.policyRev,
        f.epoch,
        f.domain,
        f.dependencies,
        f.confirmation.terminalRule,
        f.object,
        f.confirmation.required,
        f.confirmation.reviewer,
        action,
      ]),
    )
    .digest("hex");
}
function confirm(c: AccessSubject, f: AccessFacts, e: Effect, now: number): Gate {
  const a = f.confirmation;
  if (a.review === "unavailable" && (a.receipt || e.approvalId)) return deny("复核服务不可用");
  if (a.review === "deny") return deny("企业策略拒绝");
  if (e.approvalId || a.receipt) {
    const r = a.receipt;
    return r &&
      r.state === "approved" &&
      r.id === e.approvalId &&
      r.decider === a.reviewer &&
      r.digest === approvalDigest(c, e, f) &&
      Date.parse(r.validUntil) > now
      ? pass
      : deny("批准已失效，重新申请");
  }
  const privateSpace = f.space === "private" || f.space === "ai";
  // A waiver only relaxes its own layer. Missing enterprise policy means Auto.
  const enterprise = a.enterprise === "run_all" || (!privateSpace && a.exempt);
  const personal =
    !privateSpace ||
    !a.personal ||
    a.personal === "inherit" ||
    a.personal === "run_all" ||
    a.personalExempt;
  const terminal = !f.terminal || a.terminalRule === "allow";
  const waiver = enterprise && personal && terminal;
  if (
    a.required.length ||
    a.review === "unavailable" ||
    a.ask ||
    (f.terminal && a.terminalRule === "ask") ||
    (!waiver && a.review !== "safe")
  )
    return { result: "ask", reason: "需要当前授权人确认" };
  return pass;
}
// Facts come from the locked server-side lookup for this particular effect, never a client DTO.
export function checkAction(
  ctx: AccessSubject,
  action: Effect,
  f: AccessFacts,
  now = Date.now(),
): PermissionFourLayerCheck {
  const e = EffectSchema.parse(action);
  const layers: [Gate, Gate, Gate, Gate] = [skip, skip, skip, skip];
  const exact =
    JSON.stringify(ScopeSchema.parse(f.scope)) === JSON.stringify(ScopeSchema.parse(ctx.scope)) &&
    JSON.stringify(EffectSchema.parse(f.classification)) === JSON.stringify(e);
  layers[0] =
    exact && Date.parse(f.validUntil) > now && governs(f, ctx)
      ? pass
      : deny("组织权限或会话已失效");
  if (layers[0] === pass)
    layers[1] = visible(f, ctx, e) ? pass : deny("空间、参与期或会话权限不足");
  if (layers[1] === pass)
    layers[2] = resources(f, ctx, e, now) ? pass : deny("任职、资源或绑定已变更");
  if (layers[2] === pass) layers[3] = confirm(ctx, f, e, now);
  const decision = layers[3].result === "ask" ? "confirm" : layers[3] === pass ? "allow" : "deny";
  const reason = layers.find((g) => g.result !== "pass")?.reason ?? "允许";
  const refs = new Map(f.grants.map((g) => [g.target.id, g.target]));
  return PermissionFourLayerCheckSchema.parse({
    layers,
    allowed: decision === "allow",
    reason,
    nextAction:
      decision === "allow" ? null : decision === "confirm" ? "确认动作及影响" : "暂停并重新核权",
    decision,
    actorMode: ctx.actorMode,
    action: e,
    policyRev: f.policyRev,
    resourceRevs: decision === "deny" ? [] : [...refs.values()],
    validUntil:
      f.confirmation.receipt && layers[3] === pass
        ? new Date(
            Math.min(Date.parse(f.validUntil), Date.parse(f.confirmation.receipt.validUntil)),
          ).toISOString()
        : f.validUntil,
  });
}
