import { Button, Field, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import type { RefObject } from "react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Notice } from "../../../../components/Notice";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { useSave } from "../../../../lib/query/query";
import { getWork } from "../../tasks/api";
import { conversationUrl, focusConversation } from "../../tasks/wave5/WorkSupplementDrawer";
import type { WorkBlock } from "../model";
import { localParts, wallInstants, workLayers } from "../model";
import type { MoveChoice, ProposedDate } from "./schedule-work-api";
import {
  confirmMoves,
  displayCode,
  displayText,
  impactSummaries,
  previewMove,
  useRequestId,
  WaveError,
  workScheduleKey,
} from "./schedule-work-api";

type Props = {
  item: WorkBlock;
  uid: string;
  date?: string;
  hour?: number;
  close: () => void;
  refresh: () => void;
  returnFocus?: RefObject<HTMLButtonElement | null>;
};
function destination(item: WorkBlock) {
  const q = new URLSearchParams({ spaceId: item.spaceId });
  if (!item.spaceId) return;
  if (item.objectType === "task") {
    q.set("workId", item.objectId);
    return `/w/tasks/list?${q}`;
  }
  if (item.goalId) {
    q.set("goalId", item.goalId);
    return `/w/tasks/goals?${q}`;
  }
}
export function ReschedulePreviewDialog({
  item,
  uid,
  date,
  hour,
  close,
  refresh,
  returnFocus,
}: Props) {
  const navigate = useNavigate();
  const requestId = useRequestId();
  const exec = item.fieldKind === "exec_block";
  const start = item.startUtc ? localParts(item.startUtc, item.viewerTz) : null;
  const [day, pick] = useState(date ?? start?.day ?? (item.day || item.planned || ""));
  const [time, changeTime] = useState(
    hour !== undefined && hour >= 0
      ? `${String(hour).padStart(2, "0")}:${start?.time.slice(3) ?? "00"}`
      : (start?.time ?? ""),
  );
  const [offset, choose] = useState("");
  const [clear, clearDate] = useState(false);
  const [requested, request] = useState(!!date);
  const choices = exec && day && time ? wallInstants(`${day}T${time}`, item.viewerTz) : [];
  const instant = choices.length === 1 ? choices[0] : choices.find((o) => o.offset === offset);
  function proposed(): ProposedDate | undefined {
    if (!item.canReschedule) return;
    if (exec) {
      if (!instant || !item.durationMs || item.durationMs <= 0) return;
      return {
        execStartUtc: instant.utc,
        execEndUtc: new Date(Date.parse(instant.utc) + item.durationMs).toISOString(),
        execTz: item.zone,
      };
    }
    if (!day && !clear) return;
    if (item.fieldKind === "milestone_date") return { plannedLocalDate: day, spaceTz: item.zone };
    return { dueLocalDate: clear ? null : day, dueSpaceTz: clear ? null : item.zone };
  }
  const after = proposed();
  const changed = exec
    ? instant && Date.parse(instant.utc) !== Date.parse(item.startUtc ?? "")
    : clear || day !== item.day;
  const ready = !!after && !!changed;
  const preview = useQuery({
    queryKey: [
      "torchling",
      "move",
      uid,
      item.spaceId,
      item.objectId,
      item.fieldKind,
      item.dateVersion,
      after,
    ],
    enabled: ready && requested,
    queryFn: ({ signal }) => {
      if (!after) throw Error("请先选择日期。");
      return previewMove(item, after, signal);
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const result =
    requested && ready && preview.isSuccess && !preview.isFetching ? preview.data : null;
  const risk = result && result.signedPayload.riskLevel !== "none";
  const goal = item.fieldKind === "goal_due";
  const choice: MoveChoice = goal ? "goal_due_confirmed" : risk ? "move_with_risk" : "move_no_risk";
  const save = useSave({
    save: async () => {
      if (!result || !item.canReschedule) throw Error("请重新预演。");
      const batch = requestId([uid, item.spaceId, result.previewToken, choice]);
      const res = await confirmMoves(item.spaceId, batch, [{ preview: result, choice }]);
      if (
        !res.committedItems?.some((c) => c.itemSeq === 1 && c.afterDateVersion > item.dateVersion)
      )
        throw Error("尚未取得改期回执，请刷新核对。");
    },
    stale: [workScheduleKey, ["torchling", "goals", uid]],
    onSaved: close,
    failed: "改期未完成，请刷新核对。",
    onFailed: (e) => {
      if (e instanceof WaveError && [401, 403, 404, 409].includes(e.status)) refresh();
    },
  });
  const replan = useSave({
    save: async () => {
      const work = item.conversation
        ? undefined
        : (await getWork(item.objectId, { spaceId: item.spaceId })).work;
      const target =
        item.conversation ??
        work?.dynamicCard ??
        (work?.source && work.sourceGroupId
          ? { ...work.source, hostKind: "managed_group" as const, groupId: work.sourceGroupId }
          : undefined);
      const url = target && conversationUrl(target, item.spaceId);
      if (
        !target ||
        !url ||
        !target.threadId ||
        (target.spaceId && target.spaceId !== item.spaceId)
      )
        throw Error("未找到可访问的原对话，请从任务详情选择。");
      return { target, url };
    },
    failed: "无法定位原对话，请从任务详情选择。",
    onSaved: ({ target, url }) => {
      const text = [
        displayCode(item.code),
        "请预演重排",
        `${before} → ${next}`,
        displayText(result?.riskSummary),
        "保持目标期限，等我确认。",
      ].join(" ");
      close();
      focusConversation(url, target.hostKind, text, target.messageId, target, uid);
      navigate(url);
    },
  });
  const busy = save.pending || replan.pending;
  const link = destination(item);
  const before = start ? `${start.day} ${start.time} ${start.offset}` : item.day || "未排期";
  const next = clear ? "移回未排期" : exec ? `${day} ${time} ${instant?.offset ?? ""}` : day;
  const allowed = result && (!result.choices || result.choices.some((c) => c.id === choice));
  return (
    <TorchlingModal
      title={`${workLayers[item.layer]} · ${displayCode(item.code) || displayText(item.title)}`}
      subtitle={displayText(item.title)}
      onClose={close}
      busy={busy}
      returnFocus={returnFocus}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={busy}>
            {item.canReschedule ? "取消" : "关闭"}
          </Button>
          {result && risk && item.objectType === "task" && (
            <Button variant="outline" onClick={() => replan.run()} disabled={busy}>
              回到原对话让 AI 重排
            </Button>
          )}
          {item.canReschedule &&
            (result ? (
              <Button disabled={!allowed || busy} onClick={() => save.run()}>
                {goal
                  ? "确认调整目标期限"
                  : risk
                    ? "仅改本任务并标风险"
                    : clear
                      ? "确认清空日期"
                      : "确认改期"}
              </Button>
            ) : preview.isError &&
              preview.error instanceof WaveError &&
              [401, 403, 404, 409].includes(preview.error.status) ? (
              <Button onClick={refresh}>刷新并重新核对</Button>
            ) : (
              <Button
                disabled={!ready || preview.isFetching}
                onClick={() => (requested ? void preview.refetch() : request(true))}
              >
                {preview.isFetching ? "正在预演…" : "预演改期"}
              </Button>
            ))}
        </>
      }
    >
      <div className="flex flex-wrap justify-between gap-2 text-body-sm">
        <p>
          {before} {result && ` → ${next}`}
        </p>
        {link && (
          <Link className="text-link hover:underline" to={link}>
            查看{item.objectType === "task" ? "任务" : "目标"}详情
          </Link>
        )}
      </div>
      <p className="text-label text-muted-foreground">
        {exec ? `${item.viewerTz} · 实际时长 ${(item.durationMs ?? 0) / 60000} 分钟` : item.zone}
        {!item.canReschedule && " · 仅可查看"}
      </p>
      {item.canReschedule && !result && (
        <>
          <Field>
            <FieldLabel htmlFor="move-day">{exec ? "开始日期" : "调整到"}</FieldLabel>
            <Input
              id="move-day"
              type="date"
              disabled={clear || preview.isFetching}
              value={day}
              onChange={(e) => {
                pick(e.target.value);
                request(false);
                choose("");
              }}
            />
          </Field>
          {exec && (
            <Field>
              <FieldLabel htmlFor="move-time">开始时间</FieldLabel>
              <Input
                id="move-time"
                type="time"
                value={time}
                disabled={preview.isFetching}
                onChange={(e) => {
                  changeTime(e.target.value);
                  request(false);
                  choose("");
                }}
              />
              {day && time && !choices.length && (
                <Notice tone="warning">当地没有这个时刻，请重选。</Notice>
              )}
              {choices.length > 1 && (
                <OptionSelect
                  aria-label="选择重复时刻的时差"
                  placeholder="当地时刻重复，请选择时差"
                  options={choices.map((o) => ({ value: o.offset, label: o.offset }))}
                  value={offset || null}
                  onValueChange={choose}
                />
              )}
            </Field>
          )}
          {item.day && !exec && item.fieldKind !== "milestone_date" && (
            <Button
              variant="ghost"
              disabled={preview.isFetching}
              onClick={() => {
                clearDate(!clear);
                request(false);
              }}
            >
              {clear ? "保留日期" : "清空日期，移回未排期"}
            </Button>
          )}
        </>
      )}
      {result && (
        <>
          {risk ? (
            <Notice tone="warning">
              {displayText(result.riskSummary) || "改期存在风险，请核对影响。"}
            </Notice>
          ) : (
            <p>预演未发现冲突。</p>
          )}
          {impactSummaries(result).map((summary, i, list) => (
            <p
              key={JSON.stringify([summary, list.slice(0, i).filter((s) => s === summary).length])}
            >
              {summary}
            </p>
          ))}
          {item.objectType === "task" && <p>只调整本任务，里程碑和目标期限保持不变。</p>}
          <Button variant="text" disabled={busy} onClick={() => request(false)}>
            重新选择日期
          </Button>
        </>
      )}
      {requested && preview.isError && (
        <Notice tone="error">
          {preview.error instanceof WaveError ? preview.error.message : "无法完成预演，请重试。"}
        </Notice>
      )}
    </TorchlingModal>
  );
}
