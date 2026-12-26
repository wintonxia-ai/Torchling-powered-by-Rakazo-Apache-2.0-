import { Button } from "@rakazo/ui-web";
import type { LucideIcon } from "lucide-react";
import {
  Boxes,
  List,
  Map as MapIcon,
  Maximize2,
  Minus,
  Network,
  Plus,
  Redo2,
  Route,
  SquarePlus,
  Undo2,
  Workflow,
} from "lucide-react";
import type { FlowCanvasXYProps } from "./contracts";

type Tool = {
  icon: LucideIcon;
  label: string;
  run: () => void;
  disabled?: boolean;
  pressed?: boolean;
  caption?: boolean;
};

function Action({ icon: Icon, label, disabled, pressed, run, caption }: Tool) {
  return (
    <Button
      aria-label={label}
      title={label}
      variant="ghost"
      size={caption ? "lg" : "icon-lg"}
      disabled={disabled}
      aria-pressed={pressed}
      onClick={run}
    >
      <Icon />
      {caption && <span>{label}</span>}
    </Button>
  );
}

type Props = Pick<
  FlowCanvasXYProps,
  "editable" | "history" | "organize" | "showList" | "inspect"
> & {
  zoom: number;
  fit: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  grouped: boolean;
  toggleGroups: () => void;
  map: boolean;
  toggleMap: () => void;
  add: () => void;
};

export function CanvasHud({
  editable,
  history,
  organize,
  showList,
  inspect,
  zoom,
  fit,
  zoomIn,
  zoomOut,
  grouped,
  toggleGroups,
  map,
  toggleMap,
  add,
}: Props) {
  const full = editable && editable.nodes.length >= 24;
  const edgeLimit = editable && editable.edges.length >= 48;
  return (
    <fieldset className="wf-hud" aria-label="画布工具">
      <div>
        <Action label="缩小" icon={Minus} run={zoomOut} disabled={zoom <= 0.25} />
        <span className="text-label tabular-nums">{Math.round(zoom * 100)}%</span>
        <Action label="放大" icon={Plus} run={zoomIn} disabled={zoom >= 2} />
        <Action label="全景居中" icon={Maximize2} run={fit} />
        <Action label="空间分组" icon={Boxes} run={toggleGroups} pressed={grouped} />
        <Action label="小地图" icon={MapIcon} run={toggleMap} pressed={map} />
      </div>
      {editable && (
        <div>
          <Action label="撤销" icon={Undo2} disabled={!history.canUndo} run={history.undo} />
          <Action label="重做" icon={Redo2} disabled={!history.canRedo} run={history.redo} />
          <Action
            label="自动布局"
            icon={Workflow}
            run={organize}
            disabled={!editable.nodes.length}
          />
          <Action
            label="添加连线"
            icon={Route}
            run={() => inspect({ kind: "connect" })}
            disabled={editable.nodes.length < 2 || edgeLimit}
          />
          <Action label="添加节点" icon={SquarePlus} run={add} disabled={full} caption />
        </div>
      )}
      <div>
        <Action label="流程图" icon={Network} run={fit} pressed />
        <Action label="结构清单" icon={List} run={showList} pressed={false} caption />
      </div>
      {(full || edgeLimit) && (
        <span className="wf-limit text-label" role="status">
          {full ? "已达 24 个节点上限" : "已达 48 条连线上限"}
        </span>
      )}
    </fieldset>
  );
}
