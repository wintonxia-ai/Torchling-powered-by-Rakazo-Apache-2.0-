import {
  Button,
  Checkbox,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  Textarea,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

type Person = { name: string; id: string };
type QuickOptions = { people: Person[]; bots: (Person & { executable: boolean; kind: string })[] };
type QuickFields = {
  creator: Person;
  assignee: Person;
  reviewer: Person;
  dueAt: string;
  dueSpaceTz: string;
  aiWorkId: string | null;
  specification: Record<keyof typeof labels, string>;
};

import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useQueryUserId, useSave } from "../../../lib/query/query";
import { authorizedList } from "../../../shell-v3/navigation-cache";
import { useLiveRefresh } from "../../../stage-a/live/transport";
import { request, WorkApiError } from "./api";
import { ExecutionForm } from "./TaskCreate";
import type { OverviewItem } from "./types";
import {
  deleteQuickWork,
  isPersonalLightweightTask,
  useWorkChanges,
  writeWork,
} from "./wave5/work-overview-api";

const labels = { objective: "目标", scope: "范围", deliverable: "交付物", criteria: "验收标准" };
const fields = Object.keys(labels) as (keyof typeof labels)[];
const stale = [["torchling", "work-schedule"]];
export function QuickForm({
  spaceId,
  close,
  onCreated,
  candidate,
  decision,
  liveMeetingDecisionId,
}: {
  spaceId: string;
  close: () => void;
  onCreated: (id: string) => void;
  candidate?: string;
  decision?: { summary: string; meeting_decision_id: string };
  liveMeetingDecisionId?: string;
}) {
  const uid = useQueryUserId();
  const options = useQuery({
    queryKey: ["quick-options", uid, spaceId],
    ...authorizedList,
    queryFn: ({ signal }) =>
      request<QuickOptions>("/quick/options", undefined, { signal, spaceId }),
  });
  const [title, setTitle] = useState(
    () => decision?.summary.replace(/\s+/g, " ").slice(0, 200) ?? "",
  );
  const [assignee, setAssignee] = useState(""),
    [reviewer, setReviewer] = useState(""),
    [due, setDue] = useState("");
  const [bot, setBot] = useState(candidate ?? "");
  const [spec, setSpec] = useState({ objective: "", scope: "", deliverable: "", criteria: "" });
  const [requestId] = useState(() => crypto.randomUUID());
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const people =
    options.data?.people.map((p) => ({
      value: p.id,
      label: p.id === uid ? p.name + "（我）" : p.name,
    })) ?? [];
  const allowed = options.data?.bots.filter((b) => b.executable) ?? [];
  const advisory = options.data?.bots.filter((b) => !b.executable) ?? [];
  useEffect(() => {
    if (!options.isSuccess) return;
    if (bot && !allowed.some((entry) => entry.id === bot)) setBot("");
  }, [allowed, bot, options.isSuccess]);
  const selected = allowed.find((b) => b.id === bot);
  const save = useSave({
    save: () =>
      writeWork<{ workId: string }>(spaceId, "/quick", {
        requestId,
        title,
        spaceId,
        assigneeId: assignee,
        reviewerId: reviewer || undefined,
        dueAt: due,
        timeZone: zone,
        botId: selected?.id,
        decisionId: liveMeetingDecisionId ? undefined : decision?.meeting_decision_id,
        liveMeetingDecisionId,
        specification: spec,
      }),
    stale,
    failed: "创建任务失败",
    onSaved: (r) => onCreated(r.workId),
  });
  const hintId = useId();
  const missingFields = [!title.trim() && "标题", !assignee && "负责人", !due && "截止时间"].filter(
    Boolean,
  ) as string[];
  const disabledHint = save.pending
    ? ""
    : options.isError
      ? "成员读取失败，请先点击重试"
      : !options.isSuccess
        ? "正在读取成员与空间信息…"
        : bot && !selected
          ? "所选协助 Bot 无执行权限，请改为同事处理或更换 Bot"
          : missingFields.length
            ? `请先填写${missingFields.join("、")}`
            : "";
  const submitDisabled =
    save.pending ||
    !title.trim() ||
    !assignee ||
    !due ||
    !options.isSuccess ||
    (!!bot && !selected);
  return (
    <TorchlingModal
      title="创建任务"
      onClose={close}
      busy={save.pending}
      footer={
        <>
          {disabledHint && (
            <p id={hintId} role="status" className="me-auto text-caption text-muted-foreground">
              {disabledHint}
            </p>
          )}
          <Button variant="outline" onClick={close} disabled={save.pending}>
            取消
          </Button>
          <Button
            disabled={submitDisabled}
            aria-describedby={disabledHint ? hintId : undefined}
            onClick={() => save.run()}
          >
            创建任务
          </Button>
        </>
      }
    >
      <FieldGroup className="shrink-0 gap-4">
        <Field>
          <FieldLabel htmlFor="quick-title">标题</FieldLabel>
          <Input
            id="quick-title"
            required
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="quick-responsible">负责人</FieldLabel>
            <OptionSelect
              id="quick-responsible"
              value={assignee}
              onValueChange={setAssignee}
              placeholder="选择同事"
              options={people}
            />
          </Field>
          <Field className="min-w-0">
            <FieldLabel htmlFor="quick-due">截止时间 · {zone}</FieldLabel>
            <Input
              id="quick-due"
              type="datetime-local"
              required
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="quick-reviewer">验收人（选填）</FieldLabel>
            <OptionSelect
              id="quick-reviewer"
              value={reviewer || "default"}
              onValueChange={(v) => setReviewer(v === "default" ? "" : v)}
              options={[{ value: "default", label: "默认由我验收" }, ...people]}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="quick-bot">协助 Bot（选填）</FieldLabel>
            <OptionSelect
              id="quick-bot"
              value={bot || "none"}
              onValueChange={(v) => setBot(v === "none" ? "" : v)}
              options={[
                { value: "none", label: "仅同事处理" },
                ...allowed.map((b) => ({ value: b.id, label: b.name + " · " + b.kind })),
              ]}
            />
          </Field>
        </div>
        {options.isError && (
          <Button variant="outline" onClick={() => void options.refetch()}>
            成员读取失败，重试
          </Button>
        )}
        {options.isSuccess && bot && !selected && (
          <Button variant="outline" onClick={() => setBot("")}>
            该 Bot 无执行权限，改为同事处理
          </Button>
        )}
        {!!advisory.length && (
          <details className="text-body-sm text-muted-foreground">
            <summary>仅可咨询 · {advisory.length} 位</summary>当前空间未授予执行权限 ·{" "}
            {advisory.map((b) => b.name).join("、")}
          </details>
        )}
        <details className="space-y-3">
          <summary className="cursor-pointer text-body-sm font-medium">
            AI 自动执行高级规格（选填）
          </summary>
          <p className="text-body-sm text-muted-foreground">
            创建后可在任务详情中补齐规格并确认转为 AI 工单。
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((k) => (
              <Field key={k}>
                <FieldLabel htmlFor={"quick-" + k}>{labels[k]}</FieldLabel>
                <Textarea
                  id={"quick-" + k}
                  rows={2}
                  maxLength={4000}
                  value={spec[k]}
                  onChange={(e) => setSpec({ ...spec, [k]: e.target.value })}
                />
              </Field>
            ))}
          </div>
        </details>
      </FieldGroup>
    </TorchlingModal>
  );
}
type Item = OverviewItem &
  QuickFields & {
    statusNote?: string | null;
    followupRoutineId?: string | null;
    isPersonalLightweight?: boolean;
    parked?: boolean;
  };
export function QuickDetail({ spaceId, id }: { spaceId: string; id: string }) {
  const uid = useQueryUserId(),
    [, set] = useSearchParams(),
    { state } = useLocation(),
    navigate = useNavigate();
  const back = () =>
    set(
      state?.uid === uid && state.returnTo
        ? new URLSearchParams(state.returnTo)
        : { spaceId, focus: id },
      { replace: true },
    );
  const backAfterDelete = () => {
    const next =
      state?.uid === uid && state.returnTo
        ? new URLSearchParams(state.returnTo)
        : new URLSearchParams({ spaceId });
    next.delete("focus");
    next.delete("quick");
    set(next, { replace: true });
  };
  const [convert, start] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const path = "/quick/" + encodeURIComponent(id);
  const detail = useQuery({
    queryKey: ["quick-detail", uid, spaceId, id],
    ...authorizedList,
    queryFn: ({ signal }) => request<{ item: Item }>(path, undefined, { spaceId, signal }),
  });
  useWorkChanges(detail.refetch);
  useLiveRefresh(
    () => detail.refetch(),
    () => {
      back();
    },
    "execution",
  );
  const action = useSave({
    save: (action: string) => writeWork(spaceId, path + "/state", { action }),
    stale,
    failed: "任务状态更新失败",
    onSaved: back,
  });
  const remove = useSave({
    save: () => deleteQuickWork(spaceId, id),
    stale,
    failed: "删除任务失败，请重试。",
    onSaved: () => {
      setConfirmDelete(false);
      setDeleteError("");
      toast.success("任务已删除。");
      backAfterDelete();
    },
    onFailed: (error) => {
      setDeleteError(error instanceof WorkApiError ? error.message : "删除任务失败，请重试。");
    },
  });
  const item = detail.data?.item;
  const source = useMemo(
    () =>
      item?.leadBot
        ? {
            id,
            draft: {
              title: item.title,
              ...item.specification,
              leadBotId: item.leadBot.id,
              reviewerId: item.reviewer.id,
              source: null,
              spaceId,
            },
          }
        : undefined,
    [item, spaceId, id],
  );
  const open = (workId: string) =>
    navigate({ search: new URLSearchParams({ spaceId, workId }).toString() });
  if (detail.isError || !item)
    return (
      <TorchlingModal onClose={back} title="任务详情">
        {detail.isError ? "无法查看此任务，请核对权限。" : "读取中…"}
      </TorchlingModal>
    );
  if (convert && source)
    return (
      <div className="min-h-0 flex-1 overflow-auto">
        <ExecutionForm
          conversion={source}
          spaceId={spaceId}
          source={null}
          candidate={source.draft.leadBotId}
          onCancel={() => start(false)}
          onCreated={open}
        />
      </div>
    );
  const canDelete =
    item.creator.id === uid && (!item.allowedActions || item.allowedActions.includes("delete"));
  const personal = isPersonalLightweightTask({
    ...item,
    quick: true,
    assigneeId: item.assignee.id,
    reviewerId: item.reviewer.id,
  });
  const done = item.businessState === "approved";
  return (
    <>
      <TorchlingModal
        onClose={back}
        title="任务详情"
        busy={action.pending || remove.pending}
        footer={
          <>
            {canDelete && (
              <Button
                variant="outline"
                className="me-auto text-destructive"
                disabled={action.pending || remove.pending}
                onClick={() => {
                  setDeleteError("");
                  setConfirmDelete(true);
                }}
              >
                删除任务
              </Button>
            )}
            {item.aiWorkId && item.creator.id === uid && (
              <Button variant="outline" onClick={() => open(item.aiWorkId ?? "")}>
                查看 AI 工单
              </Button>
            )}
            {!item.aiWorkId &&
              source &&
              item.creator.id === uid &&
              ["open", "returned"].includes(item.businessState) && (
                <Button variant="outline" onClick={() => start(true)}>
                  转 AI 执行
                </Button>
              )}
            {personal ? (
              <Button
                disabled={action.pending || remove.pending}
                onClick={() => action.run(done ? "reopen" : "complete")}
              >
                {done ? "重开任务" : "完成任务"}
              </Button>
            ) : (
              item.needsMe &&
              (item.businessState === "pending_review" ? (
                <>
                  <Button
                    variant="outline"
                    disabled={action.pending || remove.pending}
                    onClick={() => action.run("return")}
                  >
                    退回
                  </Button>
                  <Button
                    disabled={action.pending || remove.pending}
                    onClick={() => action.run("approve")}
                  >
                    验收通过
                  </Button>
                </>
              ) : (
                <Button
                  disabled={action.pending || remove.pending}
                  onClick={() => action.run("submit")}
                >
                  提交验收
                </Button>
              ))
            )}
          </>
        }
      >
        <div className="flex items-start gap-3">
          {personal && (
            <Checkbox
              checked={done}
              disabled={action.pending}
              aria-label={done ? "重开任务" : "完成任务"}
              onCheckedChange={() => {
                if (!action.pending) action.run(done ? "reopen" : "complete");
              }}
            />
          )}
          <h3 className="font-semibold wrap-anywhere">{item.title}</h3>
        </div>
        {item.statusNote ? (
          <p className="flex items-center gap-1 text-body-sm text-muted-foreground">
            {item.followupRoutineId ? <Clock className="size-3.5 shrink-0" aria-hidden /> : null}
            {item.statusNote}
          </p>
        ) : item.followupRoutineId ? (
          <p className="flex items-center gap-1 text-body-sm text-muted-foreground">
            <Clock className="size-3.5 shrink-0" aria-hidden />
            已设一次性跟进
          </p>
        ) : null}
        <p>负责人 {item.assignee.name}</p>
        <p>验收人 {item.reviewer.name}</p>
        <p>创建人 {item.creator.name}</p>
        <p>
          {item.dueAt
            ? `截止 ${new Date(item.dueAt).toLocaleString("zh-CN", { timeZone: item.dueSpaceTz })}`
            : "未设截止日期"}
        </p>
        {item.dueAt ? <p>{item.dueSpaceTz}</p> : null}
        {item.leadBot && <p>协助 Bot {item.leadBot.name}</p>}
        {fields.map(
          (k) =>
            item.specification[k] && (
              <p key={k} className="whitespace-pre-wrap wrap-anywhere">
                {labels[k]} · {item.specification[k]}
              </p>
            ),
        )}
      </TorchlingModal>
      {confirmDelete && (
        <ConfirmDialog
          open={confirmDelete}
          title="删除任务？"
          description={`删除后「${item.title}」将从任务列表中移除，且无法恢复。`}
          confirmLabel={remove.pending ? "删除中…" : "确认删除"}
          busy={remove.pending}
          error={deleteError}
          onCancel={() => {
            setConfirmDelete(false);
            setDeleteError("");
          }}
          onConfirm={() => remove.run()}
        />
      )}
    </>
  );
}
