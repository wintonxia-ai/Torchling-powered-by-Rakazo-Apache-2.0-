import { useCallback, useLayoutEffect, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryUserId } from "../../../lib/query/query";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import type { Directory } from "../../../shell-v3/directory";
import { bindTaskPageSpace } from "./api";
import { QuickDetail } from "./QuickForm";
import { TaskCreate } from "./TaskCreate";
import { TaskDetail } from "./TaskDetail";
import type { TaskFilter, TaskPosition } from "./TaskList";
import { TaskList } from "./TaskList";
import type { Source } from "./types";
import { WorkScopeBar } from "./wave5/WorkScopeBar";

type View = "list" | "detail" | "create";

function resolveView(params: URLSearchParams): View {
  if (params.get("mode") === "create") return "create";
  if (params.get("workId")) return "detail";
  return "list";
}

type SourceResult = { kind: "none" } | { kind: "group"; source: Source } | { kind: "incomplete" };

function resolveSource(params: URLSearchParams): SourceResult {
  const threadId = params.get("threadId");
  const messageId = params.get("messageId");
  if (
    threadId?.trim() &&
    messageId?.trim() &&
    params.getAll("threadId").length === 1 &&
    params.getAll("messageId").length === 1
  )
    return { kind: "group", source: { threadId, messageId } };
  if (threadId !== null || messageId !== null) return { kind: "incomplete" };
  return { kind: "none" };
}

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
  if (shell && quick && spaceId)
    return <QuickDetail key={JSON.stringify([uid, spaceId, quick])} id={quick} spaceId={spaceId} />;
  if (shell && resolveView(params) === "list")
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
  const view = resolveView(params);
  const workId = params.get("workId") ?? "";
  const sourceResult = resolveSource(params);

  const { state, pathname } = useLocation();
  const quickCreate = pathname.startsWith("/w/tasks") && sourceResult.kind === "none";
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

  const goCreate = useCallback(() => {
    const p = inSpace();
    p.set("mode", "create");
    setParams(p, { replace: false });
  }, [setParams, inSpace]);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  return (
    <div className="flex flex-1 flex-col overflow-auto">
      {view === "list" && (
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
          onCreate={goCreate}
        />
      )}
      {view === "detail" && workId && (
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
      {view === "create" && (
        <TaskCreate
          quick={quickCreate}
          useIntents
          spaceId={spaceId}
          onSelectSpace={(id) => {
            const next = new URLSearchParams(params);
            next.set("spaceId", id);
            setParams(next);
          }}
          key={JSON.stringify([sourceResult, params.get("leadBotId")])}
          candidate={
            sourceResult.kind === "group" ? undefined : (params.get("leadBotId") ?? undefined)
          }
          source={sourceResult.kind === "group" ? sourceResult.source : null}
          sourceIncomplete={sourceResult.kind === "incomplete"}
          onCancel={goList}
          onCreated={(id, targetSpace) => {
            if (quickCreate && spaceId) {
              setParams({ spaceId, focus: id }, { replace: true });
              return;
            }
            remember(undefined);
            refresh();
            goDetail(id, targetSpace);
          }}
        />
      )}
    </div>
  );
}
