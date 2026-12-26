import type {
  VisualIterateRequest,
  VisualReferenceItem,
  VisualRoundSummary,
  VisualSession,
  VisualSketchGroup,
} from "../visual-studio/index.js";

export const COMPANION_SKILL_SLOT_IDS = Object.freeze(["visual-studio"] as const);
export type CompanionSkillSlotId = (typeof COMPANION_SKILL_SLOT_IDS)[number];

export interface CompanionSummaryChip {
  id: string;
  kind: "underlay" | "conflict" | "sketch" | "want" | "avoid";
  label: string;
  colorToken?: VisualSketchGroup["colorSlot"];
  removable: boolean;
  tone?: "neutral" | "positive" | "negative" | "warning";
}

interface CompanionTarget {
  skillSlotId: CompanionSkillSlotId;
  sessionId: string;
}

export interface SetDraftContextPayload extends CompanionTarget {
  baseRoundNo: number;
  targetRoundNo: number;
  hasActionableChanges: boolean;
  hasUnsentSketches: boolean;
  summaryChips: CompanionSummaryChip[];
  payload: Omit<VisualIterateRequest, "baseRoundNo">;
}

export interface ApplyTurnPatchPayload {
  session: VisualSession;
  references: VisualReferenceItem[];
  draft: VisualRoundSummary | null;
  versions: VisualRoundSummary[];
  busy: boolean;
  busyBy?: string;
  readOnlyReason?: string;
  resolveConflict?: { id: string; choice: "replace" | "keep_both" };
  removeChip?: Pick<CompanionSummaryChip, "kind" | "id">;
  hoverHighlightGroupId?: string | null;
}

export type CompanionAsset =
  | { entryId: string; docAssetId?: never }
  | { docAssetId: string; entryId?: never };

/** A cache invalidation hint after server approval. Only a refetch may change card state. */
export type CommitApprovalPayload = CompanionTarget & { approvedRoundNo: number } & (
    | { finalEntryId: string; finalDocAssetId?: never }
    | { finalDocAssetId: string; finalEntryId?: never }
  );

export interface RevokeOrClosePayload extends CompanionTarget {
  reason: "revoked" | "space_changed" | "logout" | "close";
}

export interface TorchlingCompanionBridge {
  readonly version: "1.0";
  setDraftContext(context: SetDraftContextPayload): void;
  applyTurnPatch(patch: ApplyTurnPatchPayload): void;
  commitApproval(approval: CommitApprovalPayload): void;
  revokeOrClose(event: RevokeOrClosePayload): void;
}

export interface CompanionHostAdapter {
  setDraftContext(context: SetDraftContextPayload | null): void;
  setReviewFirst(reviewFirst: boolean): void;
  invalidateCard(sessionId: string): void | Promise<void>;
  openAsset(asset: CompanionAsset): void | Promise<void>;
}
