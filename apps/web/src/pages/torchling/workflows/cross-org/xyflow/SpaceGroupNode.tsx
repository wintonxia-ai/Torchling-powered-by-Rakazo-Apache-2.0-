import type { NodeProps } from "@xyflow/react";
import { GripHorizontal } from "lucide-react";
import type { GroupNode } from "./mapper";

export function SpaceGroupNode({ data }: NodeProps<GroupNode>) {
  return (
    <div className="wf-space" data-editable={data.editable}>
      <span className="wf-space-head text-label" title={data.editable ? "拖动整个空间" : undefined}>
        {data.editable && <GripHorizontal size={14} />}
        <span className="truncate">{data.label}</span>
        <span>{data.nodeIds.length}</span>
      </span>
    </div>
  );
}
