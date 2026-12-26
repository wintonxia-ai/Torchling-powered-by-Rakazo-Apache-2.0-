import type { Wave5Mechanism } from "./torchling-wave5-collab.js";
import type { WorkDecisionSummary } from "./torchling-work-decisions.js";
export function supportsGoalsAndMeetings(space: {
  kind?: string;
  lifecycle?: { state?: string } | null;
  archivedAt?: string | null;
  archived?: boolean;
  pausedAt?: string | null;
  deletingAt?: string | null;
  readOnly?: boolean;
}) {
  return (
    (space.kind === "private" || space.kind === "project" || space.kind === "ai-organization") &&
    space.lifecycle?.state !== "archived" &&
    !space.archivedAt &&
    !space.archived &&
    !space.pausedAt &&
    !space.deletingAt &&
    !space.readOnly
  );
}

export const wave5TaskPermissions = [
  "work_read",
  "work_schedule_read",
  "work_schedule_write",
  "work_supplement",
  "work_trace_read",
] as const;
export const wave5GoalPermissions = [
  "goal_read",
  "goal_evidence_submit",
  "goal_evidence_verify",
  "goal_complete",
  "goal_schedule_write",
] as const;
export type Wave5Grant = { objectId: string; granteeUserId: string; revoke: boolean } & (
  | { objectType: "task"; permission: (typeof wave5TaskPermissions)[number] }
  | { objectType: "goal"; permission: (typeof wave5GoalPermissions)[number] }
);
export type Wave5Origin =
  | "manual"
  | "workbench"
  | "messaging"
  | "native_group"
  | "managed_group"
  | "routine";
export type Wave5Person = { id: string; name: string };
export type Wave5IntentInput = {
  spaceId?: string;
  idempotencyKey: string;
  title: string;
  objective: string;
  scope: string;
  deliverable: string;
  leadBotId: string;
  reviewerId?: string | null;
  criteria?: string | null;
  collabMechanism?: Wave5Mechanism;
  originKind: Wave5Origin;
  source?: { threadId: string; messageId: string } | null;
};
export type Wave5IntentResult = { ok: true; formalWorkOrderCreated: false; dispatched: false } & (
  | { outcome: "advisory_only" | "selection_required"; spaceIds: string[] }
  | {
      outcome: "incomplete" | "ready_to_confirm";
      intentId: string;
      intentRevision: number;
      reservedSerialNo: number;
      reservedDisplayCode: string;
      spaceId: string;
      leadBot: Wave5Person;
      missingFields: ("criteria" | "reviewerId")[];
      collabMechanism: Wave5Mechanism;
      recommendedSummary: string;
    }
);
export type Wave5BusinessState = "open" | "pending_review" | "returned" | "approved";
export type Wave5WorkItem = {
  workId: string;
  taskNo: string;
  spaceId: string;
  spaceName: string;
  title: string;
  leadBot: Wave5Person;
  businessState: Wave5BusinessState;
  executionState: string;
  openDecisionCount: number;
  pendingDecision: WorkDecisionSummary | null;
  currentAttemptNo: number | null;
  stepProgress: { done: number; total: number | null };
  blockedReason: string | null;
  nextAction: string | null;
  dueLocalDate: string | null;
  dueSpaceTz: string | null;
  goalRef: { goalId: string; goalNo: string } | null;
  sourceKind: Wave5Origin;
  externalSource: string | null;
  collabMechanism: Wave5Mechanism;
  parentRef: { workId: string; taskNo: string } | null;
  dynamicCard?: {
    kind: "work_card";
    workId: string;
    spaceId: string;
    hostKind: Wave5WorkCard["hostKind"] | "supervision";
    threadId: string;
    messageId: string;
    botId: string;
    assignmentId?: string;
    groupId?: string;
  } | null;
  mine: boolean;
  allowedActions: string[];
};
export type Wave5WorkOverview = {
  ok: true;
  scope: "allVisible" | "locked" | "selected";
  lockedSpaceId: string | null;
  spaceRevoked: boolean;
  visibleSpaces: (Wave5Person & { kind: string })[];
  counts: Record<
    | Wave5BusinessState
    | "total"
    | "mineDeduplicated"
    | "incompleteIntents"
    | "openDecisions"
    | "myOpenDecisions",
    number
  >;
  groups: { spaceId: string; spaceName: string; count: number }[];
  items: Wave5WorkItem[];
  nextCursor: string | null;
};
export type Wave5WorkCard = {
  hostKind: "workbench" | "service_message" | "managed_group" | "native_group";
  threadId: string;
  messageId: string;
  workId: string | null;
  intentId: string | null;
  taskNo: string;
  latestRevision: number;
  spaceId: string;
  draft: string;
  autoSend: false;
};
export type Wave5Supplement = {
  requestId: string;
  expectedRevision: number;
  threadId: string;
  messageId?: string;
  diffSummary: string;
};
