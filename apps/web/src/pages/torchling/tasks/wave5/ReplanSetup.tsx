import { Button, Field, FieldGroup, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../../components/Notice";
import { useSave } from "../../../../lib/query/query";
import type { WorkBlock } from "../../connected/model";
import { scheduleBlocks } from "../../connected/model";
import {
  displayCode,
  displayText,
  fetchWorkItems,
  previewMove,
  workScheduleKey,
} from "../../connected/wave5/schedule-work-api";
import type { Replan, ReplanProps } from "./CrossDomainReplanDialog";
import { getWorkOverview } from "./work-overview-api";

function useTasks(uid: string, space: string) {
  return useQuery({
    enabled: !!space,
    gcTime: 0,
    retry: false,
    queryKey: [...workScheduleKey, "replan", uid, space],
    queryFn: async ({ signal }) =>
      scheduleBlocks(await fetchWorkItems(uid, undefined, undefined, "UTC", signal, space)).filter(
        (b) => b.spaceId === space && b.canReschedule && b.fieldKind === "due_date",
      ),
  });
}

export async function prepareTarget(item: WorkBlock, spaceName: string, date: string) {
  const after = { dueLocalDate: date, dueSpaceTz: item.zone };
  const preview = await previewMove(item, after, new AbortController().signal);
  const choice = preview.choices?.find(
    (c) => c.id === "move_with_risk" || c.id === "move_no_risk",
  )?.id;
  if (choice !== "move_with_risk" && choice !== "move_no_risk") throw Error("请重新核对改期风险。");
  return {
    spaceId: item.spaceId,
    spaceName,
    displayCode: item.code,
    beforeLabel: item.day || "未排期",
    afterLabel: date + " · " + item.zone + (preview.riskSummary ? " · " + preview.riskSummary : ""),
    move: {
      objectType: "task" as const,
      objectId: item.objectId,
      fieldKind: "due_date" as const,
      baseDateVersion: item.dateVersion,
      after,
    },
    choice: choice as "move_with_risk" | "move_no_risk",
  };
}

export function ReplanSetup({
  uid,
  spaceId,
  workId,
  preview,
  onPreview,
}: Pick<ReplanProps, "uid" | "spaceId" | "workId"> & {
  preview: (spaceId: string, p: NonNullable<ReplanProps["proposal"]>) => Promise<Replan>;
  onPreview: (plan: Replan) => void;
}) {
  const [other, choose] = useState(""),
    [task, select] = useState("");
  const [first, changeFirst] = useState(""),
    [second, changeSecond] = useState("");
  const choices = useQuery({
    queryKey: ["torchling", "replan-spaces", uid, spaceId],
    queryFn: ({ signal }) => getWorkOverview(new URLSearchParams({ limit: "1" }), signal),
    gcTime: 0,
    retry: false,
  });
  const spaces = choices.data?.visibleSpaces ?? [];
  const peers = spaces.filter((s) => s.id !== spaceId);
  const peer = peers.find((s) => s.id === other);
  const current = useTasks(uid, spaceId),
    remote = useTasks(uid, peer?.id ?? "");
  const source = current.data?.find((b) => b.objectId === workId),
    target = remote.data?.find((b) => b.objectId === task);
  const save = useSave<void, Replan>({
    save: async () => {
      if (!source || !target || !peer || !first || !second) throw Error("请先选择任务和日期。");
      const targets = await Promise.all([
        prepareTarget(source, spaces.find((s) => s.id === spaceId)?.name ?? "当前空间", first),
        prepareTarget(target, peer.name, second),
      ]);
      return preview(spaceId, { targets });
    },
    failed: "请核对两项任务的日期和改期权限。",
    onSaved: onPreview,
  });
  if (choices.isError || current.isError)
    return <Notice tone="warning">暂时无法读取跨空间日程。</Notice>;
  if (choices.isPending || current.isPending) return <p>正在核对可排期任务…</p>;
  if (!source || !peers.length) return <p>需要当前任务的改期权限和另一个可访问的空间。</p>;
  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="replan-first">
          当前任务 {displayCode(source.code)} · 新截止日期
        </FieldLabel>
        <Input
          id="replan-first"
          type="date"
          disabled={save.pending}
          value={first}
          onChange={(e) => changeFirst(e.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel>关联空间</FieldLabel>
        <OptionSelect
          aria-label="关联空间"
          disabled={save.pending}
          value={other}
          placeholder="选择另一个空间"
          onValueChange={(v) => {
            choose(v);
            select("");
            changeSecond("");
          }}
          options={peers.map((s) => ({ value: s.id, label: displayText(s.name) }))}
        />
      </Field>
      {peer &&
        (remote.isError ? (
          <Notice tone="warning">无法读取该空间，请重新选择。</Notice>
        ) : remote.isPending ? (
          <p>正在读取日程…</p>
        ) : !remote.data.length ? (
          <p>该空间没有可改期的任务。</p>
        ) : (
          <>
            <Field>
              <FieldLabel>关联任务</FieldLabel>
              <OptionSelect
                aria-label="关联任务"
                disabled={save.pending}
                value={task}
                placeholder="选择可改期的任务"
                onValueChange={(v) => {
                  select(v);
                  changeSecond("");
                }}
                options={remote.data.map((b) => ({
                  value: b.objectId,
                  label: displayCode(b.code) + " · " + displayText(b.title),
                }))}
              />
            </Field>
            {target && (
              <Field>
                <FieldLabel htmlFor="replan-second">关联任务 · 新截止日期</FieldLabel>
                <Input
                  id="replan-second"
                  type="date"
                  disabled={save.pending}
                  value={second}
                  onChange={(e) => changeSecond(e.target.value)}
                />
              </Field>
            )}
          </>
        ))}
      <Button
        disabled={
          save.pending ||
          !target ||
          !first ||
          !second ||
          first === source.day ||
          second === target.day
        }
        onClick={() => save.run()}
      >
        预演重排
      </Button>
    </FieldGroup>
  );
}
