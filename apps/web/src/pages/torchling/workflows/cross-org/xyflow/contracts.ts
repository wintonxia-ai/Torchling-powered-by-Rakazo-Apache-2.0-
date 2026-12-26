import type { Inspect } from "../FlowCanvas";
import type { Design } from "../InspectorDrawer";
import type { Point } from "../layout";
import type { DisplayEdge, DisplayGraph, DisplayNode, Graph, Run, Space } from "../schemas";

export type FlowNodeVariant = "trigger" | "ai_seat" | "review_gate" | "archive" | "masked";

export type ConnectionBlockReason =
  | "SELF_NODE"
  | "SAME_SPACE"
  | "DUPLICATE"
  | "CYCLE"
  | "EDGE_LIMIT";
export type ConnectionDiagnosis = "OK" | ConnectionBlockReason;

export type StudioNodeData = {
  node: DisplayNode;
  variant: FlowNodeVariant;
  isStart: boolean;
  isEnd: boolean;
  incomingCount: number;
  outgoingCount: number;
  runState: "idle" | "active" | "completed" | "waiting_review" | "paused";
  activeRunCount: number;
  editable: boolean;
  dimmed: boolean;
  blockReason?: ConnectionBlockReason;
};

export type StudioEdgeData = {
  edge: DisplayEdge;
  fromTitle: string;
  toTitle: string;
  paused: boolean;
  active: boolean;
  runningDeliveryState?: "delivered" | "pending_review" | "paused_by_revoke" | "idle";
  editable: boolean;
};

// Backdrops are derived from real nodes. Their IDs never belong in saved layouts.
export type SpaceGroupData = {
  label: string;
  nodeIds: readonly string[];
  editable: boolean;
};

export type HistoryEntry = { design: Design; layoutOnly: boolean };

export type DesignHistoryApi = {
  canUndo: boolean;
  canRedo: boolean;
  push: (previous: HistoryEntry, coalesce?: "name") => void;
  undo: () => void;
  redo: () => void;
  clear: () => void;
};

export type DesignHistoryOptions = {
  current?: HistoryEntry;
  enabled: boolean;
  restore: (entry: HistoryEntry) => void;
};

export type QuickAddRequest = {
  spaceId: string;
  variant: Exclude<FlowNodeVariant, "masked">;
  position: Point;
};

export type CanvasSelection = { kind: "node" | "edge"; id: string };

export type FlowCanvasXYProps = {
  graph: DisplayGraph;
  // Only a current, authorized design may enable edits, including keyboard shortcuts.
  editable?: Graph;
  paused: boolean;
  active: boolean;
  runs: readonly Run[];
  // Only the workflow directory supplies quick-add candidates.
  spaces: readonly Space[];
  inspect: (choice: Inspect) => void;
  closeInspector: () => void;
  move: (nodeId: string, point: Point) => void;
  // A group drag commits absolute positions in one layout-only history entry.
  moveGroup: (positions: Readonly<Record<string, Point>>) => void;
  organize: () => void;
  quickAdd: (request: QuickAddRequest) => void;
  requestDelete: (selection: CanvasSelection) => void;
  showList: () => void;
  openInternalWorkflow: (spaceId: string) => void;
  history: Pick<DesignHistoryApi, "canUndo" | "canRedo" | "undo" | "redo">;
};
