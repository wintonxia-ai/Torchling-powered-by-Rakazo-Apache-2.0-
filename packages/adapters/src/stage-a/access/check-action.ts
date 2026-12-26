import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  Effect,
  Gate,
  PermissionFourLayerCheck,
  PolicyLayers,
} from "@rakazo/contracts/stage-a";
import {
  EffectSchema,
  PermissionFourLayerCheckSchema,
  ScopeSchema,
} from "@rakazo/contracts/stage-a";
import type { CalendarPrivacy } from "@rakazo/core";
import type { AccessFacts, AccessSubject } from "@rakazo/db";
import { governs, resources, visible } from "@rakazo/db";

import { readOnlyStorageNames } from "../../storage/storage.tool-definition.js";
import { isNativeTool } from "../../tools/native-work/native-work.tool-definition.js";
import { evaluatePolicy } from "../composition/effective-policy.js";
import { MANAGED_DESKTOP_ACTION_TOOLS } from "../composition/paid-tools.js";
import { isStageRead } from "../composition/personal-tools.js";

type PolicyFacts = AccessFacts & {
  policyLayers?: PolicyLayers;
  tainted?: boolean;
  managedDesktop?: boolean;
};
// Only the verified calendar operation receives the server proof, through commit.
const verifiedTarget = new AsyncLocalStorage<{
  runId: string;
  operationId: string;
  action: string;
  contentDigest: string;
  calendar: CalendarPrivacy;
}>();
export function withCalendarTarget<T>(
  runId: string,
  operationId: string,
  action: string,
  contentDigest: string,
  calendar: CalendarPrivacy,
  work: () => T,
) {
  return verifiedTarget.run({ runId, operationId, action, contentDigest, calendar }, work);
}
// Populated only for the replay of an approved native ExternalEffect. This
// scope encloses the gate and its serializable recheck, never the tool handler.
const approved = new AsyncLocalStorage<{
  id: string;
  runId: string;
  scope: AccessSubject["scope"];
  initial: PermissionFourLayerCheck;
}>();
export function exitActionAccess<T>(work: () => T): T {
  return verifiedTarget.exit(() => approved.exit(work));
}
export function withApprovedTool<T>(
  id: string,
  runId: string,
  scope: AccessSubject["scope"],
  initial: PermissionFourLayerCheck,
  work: () => T,
) {
  return approved.run({ id, runId, scope, initial }, work);
}
export function nativeApprovalId(runId: string, operationId: string) {
  const proof = approved.getStore();
  return proof && proof.runId === runId && proof.initial.action.operationId === operationId
    ? proof.id
    : undefined;
}
const pass: Gate = { result: "pass", reason: "通过" };
const skip: Gate = { result: "skipped", reason: "前置检查未通过" };
const deny = (reason: string): Gate => ({ result: "deny", reason });
export function approvalDigest(c: AccessSubject, e: Effect, f: PolicyFacts) {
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
        ...(f.policyLayers ? [f.policyLayers] : []),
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
function confirm(c: AccessSubject, f: PolicyFacts, e: Effect, now: number): Gate {
  const a = f.confirmation;
  const target = verifiedTarget.getStore();
  const calendar =
    target &&
    target.runId === c.trace.runId &&
    target.operationId === e.operationId &&
    target.action === e.action &&
    target.contentDigest === e.contentDigest &&
    c.scope.channel === "native"
      ? target.calendar
      : undefined;
  if (
    isNativeTool(e.action) &&
    (c.purpose !== "chat" || !f.member || f.object.spaceId !== c.scope.spaceId)
  )
    return deny("个人业务工具仅限本人私人会话");
  const meeting = c.scope.channel === "live_meeting";
  if (
    meeting &&
    (f.space !== "public" || !f.member || f.terminal || f.object.spaceId !== c.scope.spaceId)
  )
    return deny("在线会议授权范围无效");
  const { decision } = evaluatePolicy({
    calendar,
    action: e.action,
    layers: f.policyLayers,
    count: e.count,
    bytes: e.bytes,
    write: e.action !== "send" && !isStageRead(e.action),
    project:
      c.purpose === "chat" &&
      (c.scope.channel === "service" || c.scope.channel === "supervision") &&
      f.space === "project" &&
      f.member &&
      f.object.spaceId === c.scope.spaceId,
    personal: c.scope.channel === "native" && f.space === "private" && f.owner === c.scope.userId,
    actorId: c.scope.userId,
    group: meeting || c.scope.channel === "group",
    tainted: meeting || f.tainted,
    sources: meeting ? [{ source: "live_meeting_transcript", tainted: true }] : undefined,
    now,
  });
  if (decision === "deny") return deny("有效策略拒绝");
  if (a.review === "unavailable" && (a.receipt || e.approvalId || approved.getStore()))
    return deny("复核服务不可用");
  if (a.review === "deny") return deny("企业策略拒绝");
  const proof = approved.getStore();
  if (proof && !a.receipt) {
    const { approvalId, ...operation } = e;
    const initial = proof.initial;
    return (!approvalId || approvalId === proof.id) &&
      proof.runId === c.trace.runId &&
      isDeepStrictEqual(proof.scope, c.scope) &&
      a.reviewer === c.scope.userId &&
      c.scope.channel === "native" &&
      initial.actorMode === c.actorMode &&
      initial.policyRev === f.policyRev &&
      Date.parse(initial.validUntil) > now &&
      isDeepStrictEqual(initial.action, operation)
      ? pass
      : deny("审批与当前操作不匹配");
  }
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
    decision === "manual_confirm" ||
    (decision === "auto_review" && a.review !== "safe") ||
    a.required.some(
      (risk) =>
        !(
          risk === "mandatory" &&
          ((f.managedDesktop && MANAGED_DESKTOP_ACTION_TOOLS.has(e.action)) ||
            calendar ||
            (readOnlyStorageNames.has(e.action) && f.object.allowed && a.review === "safe"))
        ),
    ) ||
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
  f: PolicyFacts,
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
