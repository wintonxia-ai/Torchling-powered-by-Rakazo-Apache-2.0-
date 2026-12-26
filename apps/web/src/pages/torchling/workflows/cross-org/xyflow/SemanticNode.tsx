import type { NodeProps } from "@xyflow/react";
import { Handle, Position } from "@xyflow/react";
import { Archive, Bot, CircleDot, LockKeyhole, Plus, ShieldCheck, UserRound } from "lucide-react";
import { createContext, useContext } from "react";
import { label, spaceLabel } from "../schemas";
import type { StudioNodeData } from "./contracts";
import type { CardNode } from "./mapper";

export const CanvasActions = createContext<{
  start: (id: string) => void;
  edge: (id: string) => void;
} | null>(null);

const variants = {
  trigger: [CircleDot, "起点"],
  ai_seat: [Bot, "协作席位"],
  review_gate: [ShieldCheck, "人工审批"],
  archive: [Archive, "交付归档"],
  masked: [LockKeyhole, "脱敏"],
} as const;

function hint({ node, variant, incomingCount }: StudioNodeData) {
  if ("isAuthorizedMemberNode" in node) return null;
  if (variant === "trigger") {
    const policy = node.initiatorPolicy;
    return policy?.mode === "designated_principals"
      ? `指定 ${policy.principalIds.length} 人`
      : "起点空间成员";
  }
  if (variant === "review_gate") return node.assigneeUserId ? "真人负责人" : "交接前需审批";
  if (incomingCount > 1) return node.joinMode === "any" ? "任一路到达" : "全部到齐";
  return null;
}

export function SemanticNode({ id, data, selected, isConnectable }: NodeProps<CardNode>) {
  const actions = useContext(CanvasActions);
  const { node, variant, runState, activeRunCount, editable } = data;
  const [Icon, badge] = variants[variant];
  const title = label(node.title);
  const detail = hint(data);
  const state =
    runState === "waiting_review"
      ? "待审批"
      : runState === "paused"
        ? "已暂停"
        : runState === "completed"
          ? "已完成"
          : activeRunCount
            ? `在途 ${activeRunCount}`
            : null;
  return (
    <div
      data-point={data.index}
      data-variant={variant}
      data-dimmed={data.dimmed}
      data-wf-run-state={runState}
      className="wf-card"
    >
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={isConnectable}
        isConnectableStart={false}
      />
      <button
        type="button"
        aria-pressed={selected}
        aria-label={title}
        disabled={data.blockReason === "SELF_NODE"}
        className="wf-face"
      >
        <span className="wf-row text-label">
          <span className="wf-badge">
            <Icon size={13} />
            {badge}
          </span>
          <span className="truncate text-muted-foreground">{spaceLabel(node)}</span>
        </span>
        <strong className="truncate text-heading3 font-medium">{title}</strong>
        <span className="line-clamp-2 text-body-sm text-muted-foreground">
          {label(node.duty, "待填写职责")}
        </span>
        <span className="wf-row text-label">
          <UserRound size={13} />
          <span className="truncate">{label(node.assigneeLabel, "待指派")}</span>
          <span className="ms-auto shrink-0 text-muted-foreground">{state ?? detail}</span>
        </span>
      </button>
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={isConnectable}
        isConnectableEnd={false}
        isConnectableStart={isConnectable}
        onClick={(event) => {
          event.stopPropagation();
          if (editable) actions?.start(id);
        }}
      >
        {editable && (
          <button
            className="wf-port"
            type="button"
            aria-label={`从${title}连线`}
            title="拖动或点击后选择目标"
          >
            <Plus size={12} />
          </button>
        )}
      </Handle>
    </div>
  );
}
