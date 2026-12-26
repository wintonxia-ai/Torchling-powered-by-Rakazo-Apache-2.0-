import type { EdgeProps } from "@xyflow/react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath } from "@xyflow/react";
import { useContext, useId } from "react";
import { label } from "../schemas";
import type { CanvasEdge } from "./mapper";
import { CanvasActions } from "./SemanticNode";

export function HandoffEdge(props: EdgeProps<CanvasEdge>) {
  const actions = useContext(CanvasActions);
  const marker = useId();
  const [path, x, y] = getBezierPath(props);
  const { data, id, selected } = props;
  if (!data) return null;
  const { edge, fromTitle, toTitle, paused, active, runningDeliveryState: state } = data;
  const stopped = paused || state === "paused_by_revoke";
  const granted = !stopped && active && edge.grantActive;
  const flowing = granted && (state === "pending_review" || state === "delivered");
  const tone = stopped
    ? "paused"
    : !granted
      ? "draft"
      : state === "pending_review"
        ? "review"
        : flowing
          ? "running"
          : "active";
  const caption = edge.requireReview
    ? "需审批"
    : label(data.caption, "交接").replace(/(.+)分支$/, "$1");
  return (
    <>
      <g data-tone={tone} className="wf-line">
        <defs>
          <marker
            id={marker}
            viewBox="0 0 8 8"
            markerWidth="8"
            markerHeight="8"
            markerUnits="userSpaceOnUse"
            refX="8"
            refY="4"
            orient="auto"
          >
            <path d="M0 0 L8 4 L0 8 Z" fill="currentColor" />
          </marker>
        </defs>
        <BaseEdge
          path={path}
          data-link=""
          className={flowing ? "wf-flowing" : undefined}
          markerEnd={`url(#${marker})`}
          strokeDasharray={granted ? undefined : "6 5"}
          interactionWidth={22}
        />
      </g>
      <EdgeLabelRenderer>
        <button
          type="button"
          className="wf-handoff nodrag nopan text-caption"
          data-compact={
            props.targetX - props.sourceX < 72 && Math.abs(props.targetY - props.sourceY) < 148
          }
          aria-pressed={selected}
          aria-label={`连线 ${fromTitle} → ${toTitle}`}
          style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
          title={`${caption}，${edge.allowedFields.length} 项字段。${label(edge.contract, "待补充交接要求")}`}
          onClick={() => actions?.edge(id)}
        >
          {edge.requireReview && <span className="wf-review-dot" />}
          <span className="truncate">{caption}</span>
          <span className="shrink-0 text-muted-foreground">{edge.allowedFields.length} 项</span>
        </button>
      </EdgeLabelRenderer>
    </>
  );
}
