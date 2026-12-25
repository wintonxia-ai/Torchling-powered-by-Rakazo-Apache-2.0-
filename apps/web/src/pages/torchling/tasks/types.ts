import type { WorkDecisionSummary } from "./decisions/types";

export type UUID = string;
export type ISO = string;

export interface Ref {
  spaceName?: string;
  id: string;
  name: string;
}

export interface Source {
  threadId: string;
  messageId: string;
}

export type WorkState = "open" | "pending_review" | "returned" | "approved";
export type WorkAction = "create" | "submit" | "setReviewer" | "approve" | "return";
export type Decision = "approve" | "return";

export interface Options {
  me: Ref;
  space: Ref;
  bots: Ref[];
  reviewers: Ref[];
  defaultBotId: string | null;
  linkedWorkId: UUID | null;
}

export interface Draft {
  spaceId: string;
  source: Source | null;
  title: string;
  objective: string;
  scope: string;
  deliverable: string;
  criteria: string;
  leadBotId: string;
  reviewerId: string;
}

export interface PreviewInput extends Draft, IntentBinding {
  confirmId: UUID;
  previewRevision: number | null;
}

export interface Preview {
  review?: { status: "pass" | "conflict" | "revise" | "exempt"; conditions: string[] };
  confirmId: UUID;
  previewRevision: number;
  previewDigest: string;
  draft: Draft;
  defaultBot: Ref;
  leadBot: Ref;
  reviewer: Ref;
  requiresReassignment: boolean;
}

export interface CreateInput extends IntentBinding {
  confirmId: UUID;
  previewRevision: number;
  previewDigest: string;
  draft: Draft;
  reassignmentDigest: string | null;
}

export interface Change {
  requestId: UUID;
  expectedRevision: number;
}

export interface SubmitInput extends Change {
  previousDeliveryId: UUID | null;
  criteriaVersion: number;
  summary: string;
  version: string;
  evidence: string;
}

export interface SetReviewerInput extends Change {
  reviewerId: string;
}

export interface ReviewInput extends Change {
  deliveryId: UUID;
  criteriaVersion: number;
  decision: Decision;
  reason: string | null;
}

export interface Result {
  workId: UUID;
  revision: number;
  state: WorkState;
  action: WorkAction;
  deliveryId: UUID | null;
  replayed: boolean;
}

export interface Work extends WorkProjection {
  id: UUID;
  title: string;
  state: WorkState;
  revision: number;
  criteriaVersion: number;
  currentDeliveryId: UUID | null;
  creator: Ref;
  reviewer: Ref;
  leadBot: Ref;
  createdAt: ISO;
  updatedAt: ISO;
  summary?: string;
  space?: Ref;
  projectName?: string | null;
  assignee?: Ref & { kind: "bot" };
  sourceLabel?: string | null;
  spaceName?: string | null;
  cooperatingBots?: string | null;
  workflowName?: string | null;
}

export interface ListResult {
  me: Ref;
  space: Ref;
  items: Work[];
  counts?: Record<WorkState, number>;
  total?: number;
  hasMore: boolean;
}

export interface DeliveryReview {
  reviewer: Ref;
  decision: Decision;
  reason: string | null;
  reviewedAt: ISO;
}

export interface Delivery {
  id: UUID;
  batchNo: number;
  submitter: Ref;
  submittedAt: ISO;
  submitterKind: "human" | "bot";
  delegatedBy: Ref | null;
  summary: string;
  version: string;
  evidence: string;
  criteriaVersion: number;
  review: DeliveryReview | null;
}

export interface WorkEvent {
  revision: number;
  action: WorkAction;
  actor: Ref;
  actorKind: "human" | "bot";
  at: ISO;
  deliveryId: UUID | null;
  previousReviewer: Ref | null;
  reviewer: Ref;
}

export type ExecState =
  | "not_dispatched"
  | "running"
  | "completed"
  | "unverified"
  | "failed"
  | "conflict";

type ReceiptRef = {
  name?: string;
  verified?: boolean;
  kind: string;
  id: string;
  rev: string;
  digest: string;
};
export interface WorkDelegationItem {
  dispatchId: string;
  delegationId: string;
  attemptId: string;
  roundNo?: number;
  memberBotId: string;
  memberBotName: string;
  runRole: string;
  state: string;
  required: boolean;
  acceptedAt: string | null;
  completedAt: string | null;
  acceptedReceiptId: string | null;
  resultReceiptId: string | null;
  inputRefs: ReceiptRef[];
  outputRefs: ReceiptRef[];
  evidenceRefs: ReceiptRef[];
  outputSummary: string | null;
  gaps: string[];
  usageState: string;
  costMicros: string | null;
  failureCode: string | null;
}
export interface WorkDelegationSummary {
  dispatchId: string | null;
  round: number;
  deniedCount?: number;
  requiredTotal: number;
  requiredReturned: number;
  optionalGaps: string[];
  costStatus: "settled" | "reconciling" | "unknown" | "none";
  totalCostMicros: string | null;
  items: WorkDelegationItem[];
}
export interface WorkDetailBody extends Work {
  supplements?: Supplement[];
  supplementVersion?: number;
  threadChoices?: ConversationTarget[];
  delegations?: WorkDelegationSummary;
  objective: string;
  scope: string;
  deliverable: string;
  criteria: string;
  source: Source | null;
  sourceGroupId?: string | null;
  reviewerActive: boolean;
  executionReceipt?: { at: string; revision: string; digest: string };
  execState?: ExecState | null;
}

export interface Detail extends WorkProjection {
  me: Ref;
  space: Ref;
  work: WorkDetailBody;
  permissions: {
    canSubmit: boolean;
    canDispatch?: boolean;
    canSetReviewer: boolean;
    canReview: boolean;
    canApprove?: boolean;
    canReturn?: boolean;
  };
  deliveries: Delivery[];
  events: WorkEvent[];
}

export type Mechanism = "single" | "04" | "05" | "06";
export type Execution =
  | ExecState
  | "needs_human"
  | "queued"
  | "blocked"
  | "waiting_input"
  | "needs_input"
  | "disconnected"
  | "reconciling"
  | "succeeded"
  | "submitted"
  | "success"
  | "pending_verification";
export type AllowedAction =
  | "view"
  | "supplement"
  | "dispatch"
  | "submit"
  | "review"
  | "approve"
  | "return"
  | "setReviewer"
  | "reschedule"
  | "claim"
  | "unseal"
  | "seal"
  | "delete";
export interface ConversationTarget {
  hostKind: "workbench" | "service_message" | "managed_group" | "native_group" | "supervision";
  threadId: string;
  messageId?: string;
  botId?: string;
  groupId?: string;
  assignmentId?: string;
  spaceId?: string;
  name?: string;
}
export type WorkCardRef = ConversationTarget & {
  workId: string;
  spaceId: string;
  kind?: "work_card";
};
export type Supplement = {
  supplementVersion: number;
  diffSummary?: string;
  text?: string;
  createdAt?: ISO;
  actor?: Ref;
};
export type BoardSlot = {
  slotKey: string;
  title: string;
  boardVersion: number;
  state: string;
  ownerName?: string | null;
  blockedReason?: string | null;
  canClaim?: boolean;
};
export type CollabProgress = {
  dispatchId?: string;
  targetVersion?: string;
  mechanism: Mechanism;
  roundNo: number;
  maxRounds?: number;
  noImproveStreak?: number;
  sealState?: string;
  lockedCount?: number;
  requiredCount?: number;
  bodyAccessible?: boolean;
  board?: BoardSlot[];
  independentVerified?: boolean;
  budgetExhausted?: boolean;
  unresolvedConflict?: boolean;
  missingEvidence?: boolean;
};
export interface WorkProjection {
  openDecisionCount?: number;
  pendingDecision?: WorkDecisionSummary | null;
  dispatchId?: string;
  taskNo?: string;
  goalRef?: { goalId: string; goalNo: string } | null;
  parentRef?: { workId: string; taskNo: string } | null;
  executionState?: Execution;
  businessState?: WorkState;
  stepProgress?: { done: number; total: number };
  blockedReason?: string | null;
  nextAction?: string | null;
  currentAttemptNo?: number;
  collabMechanism?: Mechanism;
  collabProgress?: CollabProgress;
  allowedActions?: AllowedAction[];
  dynamicCard?: WorkCardRef | null;
}
export interface OverviewItem extends WorkProjection {
  quick?: boolean;
  needsMe?: boolean;
  creator?: Ref;
  assignee?: Ref;
  dueAt?: string;
  workId: string;
  taskNo: string;
  title: string;
  spaceId: string;
  spaceName: string;
  leadBot: Ref | null;
  executionState: Execution;
  businessState: WorkState;
  allowedActions: AllowedAction[];
  dueLocalDate?: string | null;
  sourceKind?: string;
  externalSource?: string | null;
}
export interface Overview {
  ok: boolean;
  scope: string;
  lockedSpaceId: string | null;
  spaceRevoked: boolean;
  visibleSpaces: (Ref & { kind?: string })[];
  counts: Record<WorkState, number> & {
    total: number;
    mineDeduplicated: number;
    incompleteIntents: number;
    openDecisions?: number;
    myOpenDecisions?: number;
  };
  groups: { spaceId: string; spaceName: string; count: number }[];
  items: OverviewItem[];
  needsMe?: OverviewItem[];
  nextCursor: string | null;
}
export interface IntentBinding {
  intentId?: string;
  intentRevision?: number;
}
export type IntentResult =
  | { outcome: "advisory_only" }
  | { outcome: "selection_required"; candidates?: Ref[] }
  | {
      outcome: "incomplete" | "ready_to_confirm";
      intentId: string;
      intentRevision: number;
      reservedDisplayCode: string;
      spaceId: string;
      missingFields: ("reviewerId" | "criteria")[];
      recommendedSummary?: string;
      leadBot?: Ref;
    };
export type GroupLink = { linkedWorkId: string; linkedTaskNo: string; linkedSpaceId: string };
