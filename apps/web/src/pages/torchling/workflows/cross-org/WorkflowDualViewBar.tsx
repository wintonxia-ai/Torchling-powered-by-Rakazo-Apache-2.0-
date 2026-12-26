import { Button, Input, ToggleGroup, ToggleGroupItem } from "@rakazo/ui-web";
import { Activity, History, Menu, Pause, Settings2 } from "lucide-react";
import type { ReactNode } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import type { Flow } from "./schemas";
import { label } from "./schemas";

export const statuses = {
  active: "已启用",
  paused: "已暂停",
  draft: "草稿",
  pending_peer: "待确认",
  archived: "已归档",
};

type Props = {
  internal?: boolean;
  switchView: () => void;
  manager?: { open: boolean; toggle: () => void; count: number };
  flow?: Flow;
  name?: string;
  creating?: boolean;
  dirty?: boolean;
  layoutOnly?: boolean;
  disabled?: boolean;
  pending?: boolean;
  rename?: (value: string) => void;
  settings?: () => void;
  cancel?: () => void;
  saveDraft?: () => void;
  tasks?: () => void;
  count?: number;
  audit?: () => void;
  pause?: () => void;
  primary?: ReactNode;
};

export function WorkflowDualViewBar({
  internal,
  switchView,
  manager,
  flow,
  name,
  creating,
  dirty,
  layoutOnly,
  disabled,
  pending,
  rename,
  settings,
  cancel,
  saveDraft,
  tasks,
  count,
  audit,
  pause,
  primary,
}: Props) {
  const [editing, edit] = useState(!!creating);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);
  const header = useRef<HTMLElement>(null);
  const [width, measure] = useState(() => window.innerWidth);
  useLayoutEffect(() => {
    const target = header.current;
    if (!target) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) measure(entry.contentRect.width);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  const compact = width < 840;
  const full = width >= 1300;
  const title = label(name, "未命名工作流");
  const details = (creating || flow) && (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <div className="min-w-0 flex-1" style={{ maxWidth: full ? 320 : 240 }}>
        {editing && rename ? (
          <Input
            size="sm"
            aria-label="工作流名称"
            placeholder="工作流名称"
            value={name ?? ""}
            disabled={disabled}
            ref={input}
            onChange={(e) => rename(e.target.value)}
            onBlur={() => {
              if (!creating) edit(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
            }}
          />
        ) : rename ? (
          <button
            type="button"
            className="block w-full truncate rounded-lg px-2 py-1 text-left font-medium hover:bg-accent"
            aria-label="编辑工作流名称"
            title={title}
            disabled={disabled}
            onClick={() => edit(true)}
          >
            {title}
          </button>
        ) : (
          <span className="block truncate font-medium" title={title}>
            {title}
          </span>
        )}
      </div>
      <span className="shrink-0 rounded-full bg-muted px-2 py-1 text-label">
        {dirty ? "未保存" : flow ? statuses[flow.status] : "草稿"}
        {flow?.readonlySubgraph && " 只读"}
      </span>
      {settings && (
        <Button
          size="icon"
          variant="ghost"
          title="流程设置"
          aria-label="流程设置"
          disabled={disabled}
          onClick={settings}
        >
          <Settings2 />
        </Button>
      )}
      <div className="ms-auto flex shrink-0 items-center">
        {creating || dirty ? (
          <>
            <Button variant="ghost" size="sm" disabled={pending} onClick={cancel}>
              取消
            </Button>
            {!layoutOnly && (
              <Button variant="ghost" size="sm" disabled={disabled} onClick={saveDraft}>
                存草稿
              </Button>
            )}
          </>
        ) : (
          flow && (
            <>
              <Button
                variant="ghost"
                size="sm"
                title="在途任务"
                aria-label={`在途任务 (${count ?? "…"})`}
                onClick={tasks}
              >
                <Activity />
                {full && "在途任务 "}
                {count ?? "…"}
              </Button>
              {audit && (
                <Button
                  variant="ghost"
                  size={full ? "sm" : "icon"}
                  title="审计记录"
                  aria-label="审计记录"
                  onClick={audit}
                >
                  <History />
                  <span className={full ? "" : "sr-only"}>审计记录</span>
                </Button>
              )}
              {pause && (
                <Button
                  variant="ghost"
                  size={full ? "sm" : "icon"}
                  title="暂停流程"
                  aria-label="暂停流程"
                  onClick={pause}
                  disabled={disabled}
                >
                  <Pause />
                  {full && "暂停流程"}
                </Button>
              )}
            </>
          )
        )}
      </div>
    </div>
  );
  return (
    <>
      <header
        ref={header}
        data-testid="workflow-bar"
        className="flex min-w-0 shrink-0 items-center gap-2 border-b border-border px-2"
        style={{ height: 50 }}
      >
        {manager && (
          <Button
            data-cwf-home=""
            variant="ghost"
            size={compact ? "icon" : "sm"}
            aria-label="流程管理"
            aria-expanded={manager.open}
            title="流程管理"
            onClick={manager.toggle}
          >
            <Menu />
            {!compact && (
              <>
                流程管理
                <span className="rounded-full bg-muted px-1.5 text-label text-muted-foreground">
                  {manager.count}
                </span>
              </>
            )}
          </Button>
        )}
        <ToggleGroup
          variant="segmented"
          size="sm"
          spacing={1}
          aria-label="工作流视图"
          value={[internal ? "internal" : "cross"]}
          onValueChange={(values) => {
            if (values.length && !pending) switchView();
          }}
        >
          <ToggleGroupItem value="cross" aria-label="跨组织工作流" disabled={pending}>
            {compact ? "跨组织" : "跨组织工作流"}
          </ToggleGroupItem>
          <ToggleGroupItem value="internal" aria-label="组织内部工作流" disabled={pending}>
            {compact ? "组织内" : "组织内部工作流"}
          </ToggleGroupItem>
        </ToggleGroup>
        {!compact && details}
        {primary && <div className="ms-auto shrink-0">{primary}</div>}
      </header>
      {compact && details && (
        <div className="flex min-w-0 items-center border-b border-border px-2 py-1">{details}</div>
      )}
    </>
  );
}
