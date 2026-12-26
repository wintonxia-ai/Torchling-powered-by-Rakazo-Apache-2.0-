import type { A2Ports, Effect, Ref, Scope } from "@rakazo/contracts/stage-a";
import {
  EffectSchema,
  IdListSchema,
  IdSchema,
  RefListSchema,
  RefSchema,
  ScopeSchema,
  sameRef,
  UntrustedFragmentSchema,
  UtcSchema,
} from "@rakazo/contracts/stage-a";
import { isProjectTool } from "../../tools/project-work/project-work.tool-definition.js";
import { isMeetingRead } from "../composition/effective-policy.js";
import { isPersonalTool } from "../composition/personal-tools.js";
import { digest, reference } from "./digest.js";

type Source = "file" | "parsedFile" | "mail" | "web" | "tool";
export function external(source: Source, body: string) {
  return UntrustedFragmentSchema.parse({
    source: source === "parsedFile" ? "file" : source,
    trust: "untrusted",
    body,
  });
}
export function forwardData(input: ReturnType<typeof external>, body = input.body) {
  const { source } = UntrustedFragmentSchema.parse(input);
  return UntrustedFragmentSchema.parse({ source, trust: "untrusted", body });
}
export type Arguments = {
  scope: Scope;
  actor: string;
  operationId: string;
  action: string;
  objects: readonly Ref[];
  recipients: readonly string[];
  count: number;
  bytes: number;
  reversible: boolean;
  impact: string;
  contentDigest: string;
  expiresAt: string;
  decider: string;
};
export const personalTool = Symbol("verified personal main assistant tool");
export const fundedTool = Symbol("server-authorized tool");
export type Policy = {
  ref: Ref;
  batch: number;
  largeBytes: number;
  [fundedTool]?: string;
  [personalTool]?: string;
  mandatory: readonly string[];
};
export function classifyEffect(args: Arguments, policy: Policy) {
  ScopeSchema.parse(args.scope);
  if (
    args.scope.channel === "live_meeting" &&
    !isMeetingRead(args.action) &&
    !["read", "send"].includes(args.action)
  )
    throw Error("在线会议禁止此动作");
  UtcSchema.parse(args.expiresAt);
  RefSchema.parse(policy.ref);
  IdSchema.parse(args.actor);
  IdSchema.parse(args.decider);
  const objects = RefListSchema.parse(args.objects),
    recipients = IdListSchema.parse(args.recipients);
  const { operationId, action, contentDigest, count, bytes, reversible } = args;
  if (
    !objects.length ||
    (["send", "mail", "share"].includes(action) && !recipients.length) ||
    count < objects.length ||
    !args.actor ||
    !args.decider ||
    !args.impact.trim() ||
    !Number.isFinite(Date.parse(args.expiresAt)) ||
    ![policy.batch, policy.largeBytes].every((x) => Number.isSafeInteger(x) && x > 0)
  )
    throw Error("未核实动作参数");
  const effect = EffectSchema.parse({
    operationId,
    action,
    target: objects[0],
    contentDigest,
    count,
    bytes,
    reversible,
  });
  const risks: string[] = [];
  if (recipients.length || ["send", "publish", "share", "mail", "external"].includes(action))
    risks.push("外发");
  if (["delete", "update", "move", "overwrite"].includes(action) && count >= policy.batch)
    risks.push("批量删改");
  if (["grant", "revoke", "permission", "changeOwner"].includes(action)) risks.push("改权限");
  if (action === "export" && bytes >= policy.largeBytes) risks.push("大文件导出");
  // A live, tenant-scoped capability only admits the registered operation to
  // the native approval gate. Explicit enterprise asks still take precedence.
  const personal =
    args.scope.channel === "native" && policy[personalTool] === action && isPersonalTool(action);
  const funded =
    policy[fundedTool] === action &&
    (((args.scope.channel === "service" || args.scope.channel === "supervision") &&
      isProjectTool(action)) ||
      (args.scope.channel === "service" && action === "web_search") ||
      (args.scope.channel === "native" &&
        [
          "message_bot",
          "handoff_to_bot",
          "generate_image",
          "generate_video",
          "comfy_generate_2d",
          "comfy_image_to_3d",
          "computer_observe",
          "browser_snapshot",
          "list_files",
          "read_file",
          "list_secrets",
          "request_takeover",
          "space_list",
          "space_read",
        ].includes(action)) ||
      (args.scope.channel === "live_meeting" && isMeetingRead(action)));
  if (
    (!personal && !funded && !reversible) ||
    ["B11", "A03-8", "transferOwner", "changeCharter", "changeMembers"].includes(action) ||
    policy.mandatory.includes(action) ||
    (!personal &&
      !funded &&
      !["read", "delete", "update", "move", "overwrite", "export"].includes(action) &&
      !risks.length)
  )
    risks.push("强制控制");
  const binding = { ...args, objects, recipients, risks, policy };
  const requiredApprovals = risks.length ? [reference(operationId, policy.ref.rev, binding)] : [];
  return { effect, requiredApprovals, risks, binding };
}
export type Approval = { binding: Ref; by: string; decision: "approved" | "denied" | "revoked" };
export function requireApproval(
  result: ReturnType<typeof classifyEffect>,
  approval: Approval | undefined,
  now: number,
) {
  const expected = result.requiredApprovals[0];
  if (
    expected &&
    (approval?.decision !== "approved" ||
      approval.by !== result.binding.decider ||
      !sameRef(expected, approval.binding) ||
      !Number.isFinite(now) ||
      Date.parse(result.binding.expiresAt) <= now)
  )
    throw Error("等待当前参数的有效批准");
}
export function effectPort(
  load: (
    effect: Effect,
    ref: Ref,
    signal: AbortSignal,
  ) => Promise<{ args: Arguments; policy: Policy }>,
): A2Ports["classifyEffect"] {
  return async (effect, ref, signal) => {
    signal.throwIfAborted();
    const { args, policy } = await load(EffectSchema.parse(effect), RefSchema.parse(ref), signal);
    const result = classifyEffect(args, policy);
    const { approvalId: _ignored, ...requested } = effect;
    if (!sameRef(ref, policy.ref) || digest(result.effect) !== digest(requested))
      throw Error("动作参数或策略已变化");
    signal.throwIfAborted();
    return { effect: result.effect, requiredApprovals: result.requiredApprovals };
  };
}
