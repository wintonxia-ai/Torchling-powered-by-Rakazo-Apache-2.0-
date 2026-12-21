import type { BotAvatarSet } from "@rakazo/contracts";
import type { ConversationTarget, Ref } from "../types";

export type WorkDecisionSummary = {
  decisionId: string;
  question: string;
  optionCount: number;
  recommendedIndex: number;
  targetUserId: string;
  createdAt: string;
  version: number;
};

type Check = { checkId: string; scriptSha256: string; pass: boolean };
export type ExternalWriteback = {
  decisionKind: "lead_review" | "asset_review" | "microgrid_control";
  resourceId: string;
  ifMatchVersion: string;
  requiresConfirmIdentity: boolean;
  requiresDisclaimerAck: boolean;
  disclaimerText: string | null;
  writebackStatus:
    | "pending_decision"
    | "queued"
    | "succeeded"
    | "dead_letter"
    | "conflict_412"
    | "rejected";
  conflictNotice: string | null;
  gate: {
    attestationId: string;
    stationId: string;
    scriptSha256: string;
    diffUnified: string;
    staticCheck: Check & { violations: string[]; checkedAt: string };
    simulation: Check & {
      simId: string;
      riskLevel: "low" | "medium" | "high";
      impactSummary: string;
      metrics: Record<string, unknown>;
      simulatedAt: string;
    };
    expiresAt: string;
  } | null;
};

export type WorkDecisionRecord = Omit<WorkDecisionSummary, "optionCount" | "targetUserId"> & {
  externalWriteback?: ExternalWriteback | null;
  orgId: string;
  spaceId: string;
  spaceName: string;
  workItemId: string;
  taskNo: string;
  workTitle: string;
  workflowRunId: string | null;
  workflowNodeId: string | null;
  source: {
    hostKind: ConversationTarget["hostKind"];
    threadId: string;
    messageId: string;
    botId: string;
    groupId: string | null;
    assignmentId: string | null;
  };
  requesterBot: Ref & { color: string; avatarSet: BotAvatarSet };
  targetUser: Ref;
  context: string;
  options: { label: string; summary: string }[];
  status: "open" | "answered" | "canceled" | "superseded";
  selectedOptionIndex: number | null;
  customReply: string | null;
  answeredBy: string | null;
  answeredAt: string | null;
  canAnswer: boolean;
  updatedAt: string;
};

export type DecisionPage = {
  ok: true;
  counts: { open: number; mineOpen: number; answered: number; total: number };
  items: WorkDecisionRecord[];
  nextCursor: string | null;
};

export type DecisionAnswer = {
  expectedVersion: number;
  selectedOptionIndex: number | null;
  customReply?: string | null;
  disclaimerAcknowledged?: true;
};

export function toConversationTarget(decision: WorkDecisionRecord): ConversationTarget {
  const { source, spaceId } = decision;
  return {
    ...source,
    spaceId,
    groupId: source.groupId ?? undefined,
    assignmentId: source.assignmentId ?? undefined,
  };
}
