import type { SubagentProgress } from "@rakazo/contracts/stage-a";
import { SubagentProgressSchema } from "@rakazo/contracts/stage-a";
import { Button } from "@rakazo/ui-web/components/ui/button";
import type { ReactNode } from "react";
import { useState } from "react";
import { z } from "zod";
import { SubagentCard } from "./SubagentCard";

const tree = z.strictObject({
  spaceId: z.string().min(1).max(256),
  runId: z.string().min(1).max(256),
  nodes: z.array(SubagentProgressSchema).min(1).max(32),
});
function parse(data?: string) {
  if (!data || data.length > 65536) return;
  try {
    return tree.parse(JSON.parse(data));
  } catch {
    return;
  }
}
export function RuntimeTree({
  agentId,
  data,
  live,
}: {
  agentId: string;
  data?: string;
  live: boolean;
}) {
  const state = parse(data);
  if (!state || agentId !== `runtime:${state.runId}`)
    return (
      <p role="status" className="text-body-sm text-muted-foreground">
        子任务进度暂不可用
      </p>
    );
  const { spaceId, runId, nodes } = state;
  const stop = async (subagentId: string) => {
    const response = await fetch("/api/v1/torchling/stage-a/runtime/runs/cancel-subagent", {
      method: "POST",
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: { "content-type": "application/json", "x-rakazo-space-id": spaceId },
      body: JSON.stringify({ runId, subagentId }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok || (await response.json()).ok !== true) throw Error("stop unavailable");
  };
  return (
    <SubagentTreeGroup key={runId} runId={runId} nodes={nodes} onStop={live ? stop : undefined} />
  );
}

const remembered = new Map<string, Set<string>>();
export function SubagentTreeGroup({
  runId,
  nodes,
  onStop,
}: {
  runId: string;
  nodes: SubagentProgress[];
  onStop?: (id: string) => Promise<unknown>;
}) {
  const [expanded, setExpanded] = useState(() => remembered.get(runId) ?? new Set<string>());
  const setOpen = (ids: Set<string>) => {
    if (remembered.size >= 100) remembered.delete(remembered.keys().next().value ?? "");
    remembered.set(runId, ids);
    setExpanded(ids);
  };
  const all = nodes.every((n) => expanded.has(n.subagentId));
  const counts = (["running", "completed", "failed", "stopped"] as const)
    .map((status) => {
      const count = nodes.filter((n) => n.status === status).length;
      const label = { running: "执行中", completed: "已完成", failed: "失败", stopped: "已停止" }[
        status
      ];
      return count ? `${count} ${label}` : "";
    })
    .filter(Boolean);
  const seen = new Set<string>();
  function render(node: SubagentProgress, depth: number): ReactNode {
    const id = node.subagentId;
    if (seen.has(id)) return null;
    seen.add(id);
    const children = nodes.filter(
      (child) => child.parentSubagentId === id && !seen.has(child.subagentId),
    );
    const stopped = node.status === "stopped";
    const status = node.status === "stopped" ? "failed" : node.status;
    return (
      <SubagentCard
        key={id}
        nested={depth > 0}
        expanded={expanded.has(id)}
        onExpanded={(open) => {
          const next = new Set(expanded);
          if (open) next.add(id);
          else next.delete(id);
          setOpen(next);
        }}
        block={{
          kind: "subagent",
          agentId: JSON.stringify([runId, id]),
          name: node.name,
          task: node.task,
          status,
          canCancel: node.canCancel,
          steps: node.steps,
          result: stopped ? "stopped" : node.summary,
          reason: node.error ?? (stopped ? node.summary : undefined),
        }}
        onStop={onStop && node.canCancel ? () => onStop(id) : undefined}
      >
        {children.length ? (
          <div
            className={depth < 3 ? "mt-3 space-y-2 border-s border-border ps-3" : "mt-3 space-y-2"}
          >
            {children.map((child) => render(child, depth + 1))}
          </div>
        ) : null}
      </SubagentCard>
    );
  }
  const roots = nodes.filter((n) => !n.parentSubagentId).map((n) => render(n, 0));
  return (
    <section aria-label="子智能体进度" className="w-full min-w-0 max-w-md space-y-2">
      {nodes.length > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-1 text-body-sm">
          <span className="text-muted-foreground tabular-nums" aria-live="polite">
            {nodes.length} 个子智能体 · {counts.join(" · ")}
          </span>
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={all}
            onClick={() => setOpen(new Set(all ? [] : nodes.map((n) => n.subagentId)))}
          >
            {all ? "全部收起" : "全部展开"}
          </Button>
        </div>
      ) : null}
      {roots}
      {nodes.filter((n) => !seen.has(n.subagentId)).map((n) => render(n, 0))}
    </section>
  );
}
