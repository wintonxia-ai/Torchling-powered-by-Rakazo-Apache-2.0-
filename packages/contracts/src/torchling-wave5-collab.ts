export const wave5Mechanisms = ["single", "04", "05", "06"] as const;
export type Wave5Mechanism = (typeof wave5Mechanisms)[number];
export const wave5Roles = [
  "explorer",
  "author",
  "red",
  "blue",
  "evaluator",
  "arbiter",
  "verifier",
  "reviewer",
  "specialist",
] as const;
export type Wave5Role = (typeof wave5Roles)[number];
export type Wave5Slot = {
  slotKey: string;
  role: Wave5Role;
  required: boolean;
  dependsOn: string[];
};
export type Wave5Config = {
  mechanism: Wave5Mechanism;
  maxParallel: number;
  maxRounds: number;
  maxSteps: number;
  maxDurationSec: number;
  frozenMetric: string;
  slots: Wave5Slot[];
  onGapAction: "list_uncovered" | "return_to_lead" | "halt_for_human";
};
export type Wave5Lineage = {
  actorBotId: string;
  runRole: Wave5Role;
  authorBotIds: string[];
  spawnChainBotIds: string[];
  disputePartyBotIds: string[];
  disputeId: string | null;
  lineageVerified: boolean;
};
export type Wave5SealProgress = { workId: string; roundNo: number } & (
  | {
      mechanism: Wave5Mechanism;
      visibility: string;
      sealState: string;
      lockedCount: number;
      requiredCount: number;
      bodyAccessible: boolean;
      progressLabel: string;
    }
  | {
      mySlotKey: string;
      myLockState: string;
      myDraftVersion: string;
      otherLockedCount: number;
      otherRequiredCount: number;
      otherBodiesAccessible: false;
    }
);
export type Wave5BoardItem = {
  slotKey: string;
  boardVersion: number;
  state: string;
  dependsOnSlots: string[];
  title: string;
  outputRef?: string;
};
