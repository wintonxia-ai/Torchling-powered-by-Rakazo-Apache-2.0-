import {
  Button,
  Input,
  SectionHeading,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@rakazo/ui-web";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { useEventListener } from "../../../../lib/use-event-listener";
import type { decodeCenter, Flow } from "./schemas";
import { label } from "./schemas";
import { statuses } from "./WorkflowDualViewBar";

type Props = {
  flows: ReturnType<typeof decodeCenter>["flows"];
  current?: string;
  canCreate: boolean;
  busy: boolean;
  close: () => void;
  change: (id: string | null) => void;
};

export function FlowManagerDrawer({ flows, current, canCreate, busy, close, change }: Props) {
  const [query, search] = useState("");
  const [status, filter] = useState<Flow["status"]>();
  const [narrow, resize] = useState(() => window.innerWidth < 768);
  useEventListener(window, "resize", () => resize(window.innerWidth < 768));
  const shown = flows.filter(
    (f) =>
      (!status || f.flow?.status === status) &&
      label(f.name).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const dismiss = (
    <Button size="icon" variant="ghost" aria-label="关闭流程管理" onClick={close}>
      <X />
    </Button>
  );
  const body = (
    <>
      <div className="flex flex-col gap-3 px-4">
        {canCreate && (
          <Button variant="secondary" disabled={busy} onClick={() => change(null)}>
            <Plus />
            新建工作流
          </Button>
        )}
        <Input
          aria-label="搜索工作流"
          placeholder="搜索工作流"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <div className="flex flex-wrap gap-1">
          {([undefined, "active", "pending_peer", "draft", "paused", "archived"] as const).map(
            (s) => (
              <button
                type="button"
                key={s ?? "all"}
                aria-pressed={s === status}
                className="rounded-full px-2 py-1 text-label text-muted-foreground hover:bg-accent aria-pressed:bg-accent aria-pressed:text-foreground"
                onClick={() => filter(s)}
              >
                {s ? statuses[s] : "全部"}
              </button>
            ),
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {shown.map(({ id, name, flow, runs }) => {
          const graph = flow?.graph ?? flow?.readonlySubgraph;
          return (
            <button
              key={id}
              type="button"
              aria-current={current === id}
              aria-label={label(name)}
              disabled={busy}
              onClick={() => change(id)}
              className={`flex w-full min-w-0 flex-col gap-1 rounded-lg p-3 text-left hover:bg-accent ${current === id ? "bg-accent" : ""}`}
            >
              <span className="flex w-full min-w-0 items-center gap-2">
                {!!flow?.myPendingSpaces.length && (
                  <span
                    role="img"
                    aria-label="待我确认"
                    title="待我确认"
                    className="size-2 shrink-0 rounded-full bg-warning"
                  />
                )}
                <span className="min-w-0 flex-1 truncate font-medium">{label(name)}</span>
                <span className="shrink-0 rounded-full bg-card px-2 py-1 text-label">
                  {flow ? statuses[flow.status] : "暂不可用"}
                </span>
              </span>
              {graph && (
                <span className="text-label text-muted-foreground">
                  {graph.nodes.length} 节点　{graph.edges.length} 连线　在途 {runs?.length ?? "…"}
                </span>
              )}
            </button>
          );
        })}
        {!shown.length && (
          <p className="p-4 text-center text-body-sm text-muted-foreground">
            {flows.length ? "没有匹配的工作流" : "暂无工作流"}
          </p>
        )}
      </div>
    </>
  );
  if (narrow)
    return (
      <Sheet
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <SheetContent
          side="left"
          aria-modal="true"
          data-testid="flow-manager"
          showCloseButton={false}
          style={{ width: "100vw", maxWidth: "100vw" }}
        >
          <SheetHeader className="flex-row items-center justify-between">
            <SheetTitle>流程管理</SheetTitle>
            {dismiss}
          </SheetHeader>
          {body}
        </SheetContent>
      </Sheet>
    );
  return (
    <aside
      aria-label="流程管理"
      data-testid="flow-manager"
      className="absolute inset-y-0 left-0 z-20 flex shrink-0 flex-col gap-3 border-r border-border bg-sidebar shadow-lg xl:relative xl:shadow-none"
      style={{ width: "clamp(260px, 16vw, 280px)" }}
    >
      <div className="flex items-center justify-between px-4 pt-3">
        <SectionHeading variant="title">流程管理</SectionHeading>
        {dismiss}
      </div>
      {body}
    </aside>
  );
}
