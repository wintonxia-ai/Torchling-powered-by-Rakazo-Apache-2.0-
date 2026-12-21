import { Button } from "@rakazo/ui-web";
import { Check, CircleHelp } from "lucide-react";
import { useState } from "react";
import type { WorkDecisionRecord } from "./types";
import { WorkDecisionDrawer } from "./WorkDecisionDrawer";
import { stateLabels } from "./WritebackDetails";

export function DecisionInlineReceipt({
  decision,
  reload,
}: {
  decision: WorkDecisionRecord;
  reload?: () => void;
}) {
  const [open, show] = useState(false);
  const pending = decision.status === "open";
  if (!pending && decision.status !== "answered") return null;
  const choice =
    decision.selectedOptionIndex === null ? null : decision.options[decision.selectedOptionIndex];
  return (
    <div
      data-decision-receipt={decision.decisionId}
      className="my-1 flex min-w-0 max-w-xl items-center gap-2 py-1 text-start text-body-sm text-muted-foreground"
    >
      {pending ? (
        <>
          <CircleHelp size={15} className="shrink-0 text-action-fill" />
          <span className="truncate" title={decision.question}>
            待决策：{decision.question}
          </span>
          {decision.canAnswer && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => show(true)}
              className="px-1 text-action-fill"
            >
              去拍板
            </Button>
          )}
          {open && decision.canAnswer && (
            <WorkDecisionDrawer decision={decision} reload={reload} close={() => show(false)} />
          )}
        </>
      ) : (
        <>
          <Check size={15} className="shrink-0" />
          <span className="truncate" title={decision.customReply ?? choice?.label}>
            已拍板：{choice?.label ?? "自定义指示"}
          </span>
          {decision.externalWriteback && (
            <>
              <button
                type="button"
                className={
                  "shrink-0 underline underline-offset-4 " +
                  (["conflict_412", "dead_letter"].includes(
                    decision.externalWriteback.writebackStatus,
                  )
                    ? "text-destructive"
                    : "text-foreground")
                }
                onClick={() => show(true)}
              >
                {stateLabels[decision.externalWriteback.writebackStatus]}
              </button>
              {open && (
                <WorkDecisionDrawer decision={decision} close={() => show(false)} reload={reload} />
              )}
            </>
          )}
          {decision.answeredAt && (
            <time className="shrink-0 text-label tabular-nums" dateTime={decision.answeredAt}>
              {new Date(decision.answeredAt).toLocaleString("zh-CN", {
                month: "numeric",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>
          )}
        </>
      )}
    </div>
  );
}
