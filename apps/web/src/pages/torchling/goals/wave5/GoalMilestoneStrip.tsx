import { Button, SectionHeading } from "@rakazo/ui-web";
import { Diamond } from "lucide-react";
import { useRef, useState } from "react";
import type { WorkBlock } from "../../connected/model";
import { ReschedulePreviewDialog } from "../../connected/wave5/ReschedulePreviewDialog";
import { displayText } from "../../connected/wave5/schedule-work-api";
import type { GoalAddress, Readiness } from "./goal-v2-api";
import { goalRights } from "./goal-v2-api";
export function GoalMilestoneStrip({
  data,
  address,
  uid,
  refresh,
  active,
}: {
  data: Readiness;
  address: GoalAddress;
  uid: string;
  refresh: () => void;
  active: boolean;
}) {
  const [item, select] = useState<WorkBlock>();
  const trigger = useRef<HTMLButtonElement>(null);
  const milestones = data.milestones ?? [];
  const date = data.dueLocalDate;
  const change =
    !!(data.spaceTimezone ?? data.dueSpaceTz) &&
    active &&
    goalRights(data).reschedule &&
    !!data.dateVersion;
  if (!milestones.length && !date && !change) return null;
  return (
    <section aria-label="里程碑" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading variant="title">里程碑</SectionHeading>
        <div className="flex flex-wrap items-center gap-2 text-body-sm">
          {date && (
            <span>
              目标到期 <time>{date}</time>
            </span>
          )}
          {change && (
            <Button
              ref={trigger}
              variant="outline"
              onClick={() =>
                select({
                  layer: "goalDue",
                  objectType: "goal",
                  objectId: address.goalId,
                  goalId: address.goalId,
                  spaceId: address.spaceId,
                  code: data.goalNo ?? "",
                  title: "目标期限",
                  fieldKind: "goal_due",
                  dateVersion: data.dateVersion ?? 0,
                  zone: data.spaceTimezone ?? data.dueSpaceTz ?? "",
                  viewerTz: Intl.DateTimeFormat().resolvedOptions().timeZone,
                  canReschedule: true,
                  day: date ?? "",
                  hour: -1,
                  time: "",
                })
              }
            >
              {date ? "调整期限" : "设置期限"}
            </Button>
          )}
        </div>
      </div>
      <ol className="flex flex-wrap gap-y-3">
        {milestones.map((m) => (
          <li key={m.milestoneId} className="relative min-w-36 flex-1 space-y-1">
            <div className="flex items-center">
              <Diamond
                size={16}
                className={`shrink-0 text-primary ${m.reached ? "fill-primary" : ""}`}
              />
              <span className="h-px flex-1 bg-border" />
            </div>
            <p className="wrap-anywhere pe-2 text-body-sm font-medium">
              {displayText(m.title)}
              {m.reached && " · 已达成"}
            </p>
            <time className="text-label text-muted-foreground">{m.plannedLocalDate}</time>
          </li>
        ))}
      </ol>
      {item && change && (
        <ReschedulePreviewDialog
          item={item}
          uid={uid}
          close={() => select(undefined)}
          returnFocus={trigger}
          refresh={refresh}
        />
      )}
    </section>
  );
}
