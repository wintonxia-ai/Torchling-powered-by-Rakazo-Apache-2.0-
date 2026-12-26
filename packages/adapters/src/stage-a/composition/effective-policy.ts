import type { PolicyLayers } from "@rakazo/contracts/stage-a";
import {
  effectivePolicy,
  mandatoryPolicyActions,
  mandatoryPolicyTools,
  policyCategory,
  stricterPolicy,
} from "@rakazo/contracts/stage-a";
import type { CalendarPrivacy } from "@rakazo/core";
import { isPersonalCalendarWrite, privateCalendarWrite, toolRequiresApproval } from "@rakazo/core";
import { readOnlyStorageNames } from "../../storage/storage.tool-definition.js";
import { isNativeTool } from "../../tools/native-work/native-work.tool-definition.js";
import { isProjectTask } from "../../tools/project-work/project-work.tool-definition.js";
import { digest } from "../intent/digest.js";
import {
  isStageRead,
  localComputerTools,
  needsTaintConfirmation,
  personalWrites,
} from "./personal-tools.js";

export { type EffectivePolicy, effectivePolicy } from "@rakazo/contracts/stage-a";
// The shared storage registry also contains attachment_read. Meetings never inherit
// new tools by virtue of a registry entry being marked read-only.
export function isMeetingRead(name: string): name is "space_list" | "space_read" {
  return (name === "space_list" || name === "space_read") && readOnlyStorageNames.has(name);
}
export type PolicyEvaluation = {
  action: string;
  layers?: PolicyLayers;
  count?: number;
  bytes?: number;
  write?: boolean;
  connector?: boolean;
  requiresApproval?: boolean;
  actorId?: string;
  calendar?: CalendarPrivacy;
  now?: number;
  sources?: readonly {
    source: string;
    tainted?: boolean;
    refId?: string;
    contentDigest?: string;
    scopeRef?: string;
    expiresAt?: string;
  }[];
  tainted?: boolean;
  project?: boolean;
  personal?: boolean;
  group?: boolean;
};
// Inputs come from the resolved action and trusted run context. In particular,
// calendar is the server's verifyCalendarTarget result, never model arguments.
export function evaluatePolicy(input: PolicyEvaluation) {
  const { action, actorId, calendar, count = 1, bytes = 0, now } = input;
  const policy = effectivePolicy(input.layers);
  const category = policyCategory(action);
  const matches = (set: readonly string[]) => set.includes(action) || set.includes(category);
  const meeting = input.sources?.some((x) => x.source === "live_meeting_transcript");
  const tainted =
    meeting ||
    !!input.tainted ||
    !!calendar?.tainted ||
    !!input.sources?.some(
      (x) => x.tainted || ["external_mail", "mail", "web", "file", "parsedFile"].includes(x.source),
    );
  const calendarWrite = isPersonalCalendarWrite(action);
  const writes =
    calendarWrite ||
    mandatoryPolicyTools.some((x) => x === action) ||
    mandatoryPolicyActions.some((a) => a === category) ||
    action === "meta_create" ||
    personalWrites.has(action) ||
    localComputerTools.has(action) ||
    (action !== "torchling_project_task_list" && (input.write ?? !isStageRead(action)));
  const confirmTainted =
    tainted &&
    input.personal === true &&
    !input.connector &&
    !input.group &&
    needsTaintConfirmation(action);
  const expired =
    !!policy.validUntil && (!Number.isFinite(now) || Date.parse(policy.validUntil) <= now!);
  let decision = policy.decision;
  const privateCalendar =
    calendarWrite && !input.group && privateCalendarWrite(action, actorId ?? "", calendar);
  // The core gate also bills media tools. A funded internal generation is
  // not an external delivery. Its native funding and authorization checks remain.
  const media =
    !input.connector &&
    (action === "generate_image" ||
      action === "generate_video" ||
      action === "comfy_generate_2d" ||
      action === "comfy_image_to_3d");
  const consequential =
    input.requiresApproval ||
    (input.connector && writes) ||
    (!media && !privateCalendar && toolRequiresApproval(action, !!input.connector, !writes));
  if (writes && (policy.approvalFloor !== "auto_review" || consequential))
    decision = stricterPolicy(decision, policy.approvalFloor);
  if (
    !action.trim() ||
    (isProjectTask(action) && (!input.project || input.group || input.connector)) ||
    (isNativeTool(action) && (!input.personal || input.group || input.connector)) ||
    expired ||
    ![count, bytes].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    matches(policy.deny) ||
    (policy.allow !== null && !matches(policy.allow)) ||
    (writes && (policy.readOnly || (tainted && !confirmTainted))) ||
    (tainted && (action === "personal_memory" || (input.group && action === "list_secrets"))) ||
    (meeting &&
      (input.connector || (!isMeetingRead(action) && action !== "read" && action !== "send"))) ||
    (input.group && action === "personal_memory")
  )
    decision = "deny";
  else if (
    confirmTainted ||
    (input.personal && localComputerTools.has(action) && action !== "user_computer_list") ||
    matches(policy.manual) ||
    (writes && (count >= policy.batch || bytes >= policy.largeBytes)) ||
    (calendarWrite && !privateCalendar)
  )
    decision = stricterPolicy(decision, "manual_confirm");
  else if (matches(policy.auto)) decision = stricterPolicy(decision, "auto_review");
  return { policy, decision, tainted, effectivePolicyDigest: digest(policy) };
}
