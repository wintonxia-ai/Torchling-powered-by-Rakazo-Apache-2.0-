import { useCallback, useLayoutEffect, useState } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryUserId } from "../../../lib/query/query";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import type { Directory } from "../../../shell-v3/directory";
import { bindTaskPageSpace } from "./api";
import { QuickDetail } from "./QuickForm";
import { TaskDetail } from "./TaskDetail";
import type { TaskFilter, TaskPosition } from "./TaskList";
import { TaskList } from "./TaskList";
import { WorkScopeBar } from "./wave5/WorkScopeBar";

const CREATE_HINT = "请在工作台对话中直接交办任务";

export function TasksPage({
  projectId,
  directory,
}: {
  projectId?: string;
  directory?: Directory;
} = {}) {
  const uid = useQueryUserId();
  const [params] = useSearchParams();
  const shell = useLocation().pathname.startsWith("/w/tasks");
  const spaceId = useBoundSpaceId() ?? params.get("spaceId") ?? params.get("space");
  const quick = params.get("quick");
  if (params.get("mode") === "create")
    return <Navigate replace to="/w/tasks/list" state={{ hint: CREATE_HINT }} />;
  if (shell && quick && spaceId)
    return <QuickDetail key={JSON.stringify([uid, spaceId, quick])} id={quick} spaceId={spaceId} />;
  if (shell && !params.get("workId"))
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <WorkScopeBar key={uid} directory={directory} />
      </div>
    );
  return (
    <ScopedTasks
      key={JSON.stringify([uid, spaceId, projectId])}
      spaceId={spaceId}
      projectId={projectId}
    />
  );
}

function ScopedTasks({ spaceId, projectId }: { spaceId: string | null; projectId?: string }) {
  const [position, remember] = useState<TaskPosition>();
  const [filter, change] = useState<TaskFilter>({ state: "", q: "" });
  const [params, setParams] = useSearchParams();
  const [refreshKey, setRefreshKey] = useState(0);
  const workId = params.get("workId") ?? "";
  const { state } = useLocation();
  const origin = state?.fromWorkbench;
  const uid = useQueryUserId();
  const navigate = useNavigate();
  const fromWorkbench =
    !!uid &&
    !!spaceId &&
    origin?.uid === uid &&
    origin.spaceId === spaceId &&
    origin.workId === workId &&
    typeof origin.entry === "string";
  useLayoutEffect(() => bindTaskPageSpace(spaceId), [spaceId]);

  const inSpace = useCallback(() => new URLSearchParams(spaceId ? { spaceId } : {}), [spaceId]);
  const goList = useCallback(() => {
    const back =
      state?.uid === uid && typeof state?.returnTo === "string"
        ? new URLSearchParams(state.returnTo)
        : inSpace();
    setParams(back, { replace: false });
  }, [setParams, inSpace, state, uid]);

  const goDetail = useCallback(
    (id: string, targetSpace?: string) => {
      const p = inSpace();
      p.set("workId", id);
      if (targetSpace) p.set("spaceId", targetSpace);
      setParams(p, { replace: false, state });
    },
    [setParams, inSpace, state],
  );

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  return (
    <div className="flex flex-1 flex-col overflow-auto">
      {!workId && (
        <TaskList
          filter={filter}
          position={position}
          change={(next) => {
            remember(undefined);
            change(next);
          }}
          spaceId={spaceId}
          key={`list-${refreshKey}`}
          onOpen={(id, offset) => {
            remember({ id, offset });
            goDetail(id);
          }}
        />
      )}
      {!!workId && (
        <TaskDetail
          spaceId={spaceId}
          projectId={projectId}
          key={workId}
          workId={workId}
          sourceGoal={params.get("fromGoal")}
          fromWorkbench={fromWorkbench ? origin : undefined}
          onBack={fromWorkbench ? () => navigate(-1) : goList}
          onChanged={refresh}
        />
      )}
    </div>
  );
}
