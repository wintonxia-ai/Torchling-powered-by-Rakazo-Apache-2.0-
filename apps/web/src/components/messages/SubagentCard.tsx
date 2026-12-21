import { Trans } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { ThreadMessage } from "@rakazo/contracts";
import type { SubagentProgress } from "@rakazo/contracts/stage-a";
import { helperCardState } from "@rakazo/core";
import { Button } from "@rakazo/ui-web/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@rakazo/ui-web/components/ui/collapsible";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { RuntimeTree } from "./SubagentTreeGroup";

type SubagentBlock = Extract<ThreadMessage["blocks"][number], { kind: "subagent" }> & {
  canCancel?: boolean;
  steps?: SubagentProgress["steps"];
  reason?: string;
};

// A running helper's live card and the saved message that replaces it have different ids, so
// its row mounts again when the helper finishes. Remember open cards by agent id across that.
const openHelpers = new Set<string>();
const openSteps = new Set<string>();

/**
 * A helper's card. It starts folded to its name, status and one line of the task, so a long
 * brief or report does not fill the chat. The header opens it to the full task and the result
 * or progress.
 */
export function SubagentCard({
  block,
  onStop,
  children,
  nested = false,
  expanded,
  onExpanded,
}: {
  block: SubagentBlock;
  children?: ReactNode;
  nested?: boolean;
  expanded?: boolean;
  onExpanded?: (open: boolean) => void;
  onStop?: () => Promise<unknown>;
}) {
  const [localOpen, setOpen] = useState(() => openHelpers.has(block.agentId));
  const open = expanded ?? localOpen;
  const lock = useRef(false);
  const [error, setError] = useState(false);
  const [stopping, setStopping] = useState(false);
  const running = block.status === "running";
  const { stopped, failed, body } = helperCardState(block);
  const canCancel = block.canCancel ?? !!onStop;
  if (block.agentId.startsWith("runtime:"))
    return (
      <RuntimeTree agentId={block.agentId} data={block.result ?? block.progress} live={running} />
    );

  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        if (next) openHelpers.add(block.agentId);
        else openHelpers.delete(block.agentId);
        setOpen(next);
        onExpanded?.(next);
      }}
      data-testid="subagent-card"
      className={
        nested ? "min-w-0 py-1" : "w-full min-w-0 max-w-md rounded-xl bg-muted/60 px-4 py-4"
      }
    >
      <CollapsibleTrigger className="block w-full min-w-0 cursor-pointer rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-muted">
        <span className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 flex-1 items-center text-body-lg font-medium text-foreground">
            <span className="truncate" dir="auto">
              {block.name}
            </span>
          </span>
          <span
            className={`${running ? "motion-safe:animate-[rkPulse_1.2s_ease-in-out_infinite]" : ""} shrink-0 rounded-full px-2.5 py-1 text-body-sm ${
              failed
                ? "bg-destructive/15 text-destructive"
                : running
                  ? "bg-warning/15 text-warning"
                  : stopped
                    ? "bg-muted-foreground/15 text-muted-foreground"
                    : "bg-success/15 text-success"
            }`}
          >
            {block.steps ? (
              running ? (
                "执行中"
              ) : stopped ? (
                "已停止"
              ) : failed ? (
                "失败"
              ) : (
                "已完成"
              )
            ) : running ? (
              <Trans>Running</Trans>
            ) : stopped ? (
              <Trans>Stopped</Trans>
            ) : failed ? (
              <Trans>Failed</Trans>
            ) : (
              <Trans>Completed</Trans>
            )}
          </span>
          <ChevronDown
            data-testid="subagent-chevron"
            aria-hidden
            size={14}
            strokeWidth={1.8}
            className={`shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none ${
              open ? "rotate-180" : ""
            }`}
          />
        </span>
        <span
          data-testid="subagent-task"
          className={`mt-2 block text-body text-muted-foreground ${open ? "wrap-anywhere" : "truncate"}`}
          dir="auto"
        >
          {block.task}
        </span>
      </CollapsibleTrigger>
      {block.reason && (failed || stopped) ? (
        <p className="mt-2 truncate rounded-lg bg-background px-2 py-1 text-body-sm text-foreground">
          {block.reason}
        </p>
      ) : null}
      {running && canCancel && onStop ? (
        <Button
          variant="outline"
          size="sm"
          className="mt-3"
          disabled={stopping}
          aria-label={`停止 ${block.name}`}
          onClick={async () => {
            if (lock.current) return;
            lock.current = true;
            setStopping(true);
            setError(false);
            try {
              await onStop();
            } catch {
              lock.current = false;
              setStopping(false);
              setError(true);
            }
          }}
        >
          {block.steps ? stopping ? "停止中…" : "停止" : <Trans>Stop</Trans>}
        </Button>
      ) : null}
      {error && running ? (
        <p role="alert" className="mt-2 text-body-sm text-foreground">
          停止失败，请重试
        </p>
      ) : null}
      {block.steps?.length || children || body ? (
        <CollapsibleContent>
          {block.steps?.length ? (
            <ol className="mt-3 space-y-1 border-s border-border ps-3 text-body-sm">
              {block.steps.map((step) => {
                const key = JSON.stringify([block.agentId, step.stepId]);
                return (
                  <li key={key}>
                    <details
                      open={openSteps.has(key)}
                      onToggle={(e) => {
                        if (e.currentTarget.open) openSteps.add(key);
                        else openSteps.delete(key);
                      }}
                    >
                      <summary className="cursor-pointer truncate text-muted-foreground">
                        <span className="font-medium text-foreground">{step.category}</span> ·{" "}
                        {
                          {
                            running: "执行中",
                            completed: "已完成",
                            failed: "失败",
                            stopped: "已停止",
                          }[step.status]
                        }{" "}
                        · {step.detail}
                      </summary>
                      <p dir="auto" className="py-1 wrap-anywhere text-foreground">
                        {step.detail}
                      </p>
                    </details>
                  </li>
                );
              })}
            </ol>
          ) : null}
          {children}
          {body ? (
            <div
              data-testid="subagent-body"
              className="mt-2.5 text-body-lg leading-[1.5] text-foreground/75"
            >
              <ChatMarkdown streaming={running}>{body}</ChatMarkdown>
            </div>
          ) : null}
        </CollapsibleContent>
      ) : null}
    </Collapsible>
  );
}
