import { Button } from "@rakazo/ui-web";
import { List, Network, Plus, Route } from "lucide-react";
import { Suspense, useLayoutEffect, useRef, useState } from "react";
import { lazyComponent } from "../../../../lib/platform/preload-recovery";
import { labels } from "../Builder";
import { label, nodeLabel, spaceLabel } from "./schemas";
import type { FlowCanvasXYProps } from "./xyflow/contracts";

export type Inspect =
  | { kind: "node" | "edge"; id: string }
  | { kind: "connect"; source?: string; target?: string }
  | { kind: "new" | "details" };
export const ink = "var(--foreground)";
export const paper = "var(--card)";

const Canvas = lazyComponent(() => import("./xyflow/FlowCanvasXY").then((m) => m.default));
type Props = Omit<FlowCanvasXYProps, "showList"> & { inspectorOpen: boolean };

export function FlowCanvas({ inspectorOpen, ...props }: Props) {
  const [list, setList] = useState(false);
  const { graph, inspect, editable } = props;
  const showList = () => setList(true);
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const target = frame.current;
    if (!target || list) return;
    // WF-1 owns the viewport. Reuse its public fit control on width changes so
    // opening either panel keeps the entire graph visible without remounting it.
    let previous: number | undefined;
    let tick = 0;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width;
      if (!width || width === previous) return;
      const initial = previous === undefined;
      previous = width;
      if (initial) return;
      cancelAnimationFrame(tick);
      tick = requestAnimationFrame(() => {
        target.querySelector<HTMLButtonElement>('button[aria-label="全景居中"]')?.click();
      });
    });
    observer.observe(target);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(tick);
    };
  }, [list]);
  const inset = inspectorOpen ? "md:mr-[clamp(372px,calc(25vw+24px),404px)]" : "";
  return (
    <div ref={frame} className={`flex min-h-0 min-w-0 flex-1 flex-col ${inset}`}>
      {!list ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="flex flex-1 flex-col items-center justify-center gap-4 rounded-xl bg-muted text-muted-foreground"
            >
              <div aria-hidden className="flex gap-4 motion-safe:animate-pulse">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-16 w-20 rounded-lg border border-border bg-card" />
                ))}
              </div>
              正在加载流程图…
              <Button variant="ghost" onClick={showList}>
                <List />
                结构清单
              </Button>
            </div>
          }
        >
          <Canvas {...props} showList={showList} />
        </Suspense>
      ) : (
        <section aria-label="结构清单" className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap gap-1 p-2">
            <Button variant="ghost" onClick={() => setList(false)}>
              <Network />
              流程图
            </Button>
            {editable && (
              <>
                <Button
                  variant="ghost"
                  disabled={editable.nodes.length >= 24}
                  onClick={() => inspect({ kind: "new" })}
                >
                  <Plus />
                  添加节点
                </Button>
                <Button
                  variant="ghost"
                  disabled={editable.nodes.length < 2 || editable.edges.length >= 48}
                  onClick={() => inspect({ kind: "connect" })}
                >
                  <Route />
                  添加连线
                </Button>
              </>
            )}
          </div>
          <ol className="min-h-0 flex-1 divide-y divide-border overflow-y-auto px-4">
            {graph.nodes.map((n) => (
              <li key={n.nodeId} className="space-y-2 py-3 [overflow-wrap:anywhere]">
                <button
                  type="button"
                  className="flex flex-wrap gap-2 text-left font-medium hover:underline"
                  onClick={() => inspect({ kind: "node", id: n.nodeId })}
                >
                  {label(n.title)} <span className="text-muted-foreground">{spaceLabel(n)}</span>
                </button>
                <p className="text-body-sm text-muted-foreground">
                  {label(n.assigneeLabel)} {label(n.duty)}
                </p>
                {graph.edges
                  .filter((e) => e.fromNodeId === n.nodeId)
                  .map((e) => (
                    <button
                      type="button"
                      key={e.edgeId}
                      className="flex flex-wrap gap-2 rounded-lg bg-muted px-3 py-2 text-left text-body-sm hover:bg-accent"
                      onClick={() => inspect({ kind: "edge", id: e.edgeId })}
                    >
                      <span>→ {nodeLabel(graph, e.toNodeId)}</span>
                      <span>{e.allowedFields.map((k) => labels[k]).join("、")}</span>
                      <span>{e.requireReview ? "需审批" : "直接交接"}</span>
                    </button>
                  ))}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
