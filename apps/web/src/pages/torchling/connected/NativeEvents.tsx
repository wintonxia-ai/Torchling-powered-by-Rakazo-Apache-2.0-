import {
  Button,
  Checkbox,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  Textarea,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useSave } from "../../../lib/query/query";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { titleIssue } from "../../../lib/title-guard";
import { authorizedList, keepScopedData } from "../../../shell-v3/navigation-cache";
import { useLiveRefresh } from "../../../stage-a/live/transport";
import type { Scope, Slot } from "./EventGrid";
import { changeBody, key, localInput, path, writeEvent } from "./EventGrid";
import type { InvitationPreview, InvitationState, NativeEvent } from "./model";
import { isoDay } from "./model";
import { WaveError, waveRequest } from "./wave5/schedule-work-api";

export function useNativeEvents(scope: Scope, from: string, to: string, enabled: boolean) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [...key(scope), from, to],
    enabled: enabled && !!scope.spaceId && !!scope.uid,
    ...authorizedList,
    placeholderData: keepScopedData(scope.uid, scope.spaceId),
    refetchInterval: enabled ? 30000 : false,
    queryFn: ({ signal }) =>
      waveRequest<{ events: NativeEvent[] }>(
        path + "?" + new URLSearchParams({ from, to }),
        scope.spaceId,
        undefined,
        signal,
      ),
  });
  useLiveRefresh(
    () => {
      if (enabled && scope.spaceId) void query.refetch();
    },
    () => client.removeQueries({ queryKey: key(scope) }),
    "execution",
  );
  const rows =
    query.isError || !enabled
      ? []
      : (query.data?.events ?? []).map((e) => ({
          event: e,
          id: "native:" + e.id,
          calendarId: "native",
          calendarName: "我的日程",
          title: (e.reminded ? "即将开始 · " : "") + e.title,
          description: e.notes,
          startsAt: e.startAt,
          endsAt: e.endAt,
          allDay: e.allDay,
          timeZone: e.timeZone,
        }));
  return { rows, query };
}
export function NativeForm({
  scope,
  slot,
  close,
  saved,
  from,
  to,
}: {
  scope: Scope;
  slot: Slot;
  close: () => void;
  saved: (value: Date) => void;
  from: string;
  to: string;
}) {
  const client = useQueryClient();
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const remember = (event: NativeEvent) => {
    client.setQueryData<{ events: NativeEvent[] }>([...key(scope), from, to], (prev) => ({
      events: [...(prev?.events ?? []).filter((item) => item.id !== event.id), event],
    }));
  };
  const [title, setTitle] = useState(""),
    [notes, setNotes] = useState("");
  const [titleError, setTitleError] = useState("");
  const [zone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [allDay, toggle] = useState(slot.allDay);
  const [start, setStart] = useState(localInput(slot.start)),
    [end, setEnd] = useState(slot.allDay ? isoDay(slot.start) + "T00:00" : localInput(slot.end));
  const [frequency, setFrequency] = useState("once"),
    [count, setCount] = useState(4);
  const [attendees, select] = useState<string[]>([]);
  const people = useQuery({
    queryKey: [...key(scope), "people"],
    queryFn: ({ signal }) =>
      waveRequest<{ name: string; userRef: string }[]>(
        path + "/people",
        scope.spaceId,
        undefined,
        signal,
      ),
    ...authorizedList,
  });
  const invalid = allDay ? start.slice(0, 10) > end.slice(0, 10) : start >= end;
  const busy = useQuery({
    queryKey: [...key(scope), "busy", attendees, start, end, zone, allDay],
    enabled:
      attendees.length > 0 &&
      !invalid &&
      !!start &&
      !!end &&
      !allDay &&
      zone === Intl.DateTimeFormat().resolvedOptions().timeZone,
    queryFn: ({ signal }) =>
      waveRequest<{ userRef: string; status: string }[]>(
        path + "/busy",
        scope.spaceId,
        {
          userRefs: attendees,
          start: new Date(start).toISOString(),
          end: new Date(end).toISOString(),
        },
        signal,
      ),
    retry: false,
    gcTime: 0,
  });
  const creating = useRef(false);
  const save = useSave({
    save: async () => {
      const next = new Date(end.slice(0, 10) + "T00:00:00Z");
      next.setUTCDate(next.getUTCDate() + 1);
      const body = {
        attendees,
        repeat: frequency === "once" ? undefined : { frequency, count },
        requestId,
        title,
        allDay,
        notes,
        timeZone: zone.trim(),
        startAt: allDay ? start.slice(0, 10) + "T00:00" : start,
        endAt: allDay ? next.toISOString().slice(0, 10) + "T00:00" : end,
      };
      const result = await writeEvent(scope, "", body);
      remember(result.event);
      return result;
    },
    failed: "日程保存失败，请核对时间和时区",
    stale: [key(scope)],
    onSaved: (result) => {
      remember(result.event);
      setRequestId(crypto.randomUUID());
      saved(new Date(result.event.startAt));
    },
    onFailed: (error) => {
      if (error instanceof WaveError && [401, 403].includes(error.status))
        client.removeQueries({ queryKey: key(scope) });
    },
  });
  useEffect(() => {
    if (save.error) creating.current = false;
  }, [save.error]);
  return (
    <SpaceRpcProvider spaceId={scope.spaceId || null}>
      <TorchlingModal
        onClose={close}
        title="新建日程"
        busy={save.pending}
        footer={
          <>
            <Button variant="outline" disabled={save.pending} onClick={close}>
              取消
            </Button>
            <Button
              type="button"
              disabled={save.pending || !title.trim() || !start || !end || invalid || !zone.trim()}
              title={
                save.pending
                  ? "正在创建日程，请稍候"
                  : !title.trim() || !start || !end || invalid || !zone.trim()
                    ? "请填写日程标题与有效时间"
                    : "创建日程"
              }
              onClick={() => {
                if (creating.current || save.pending) return;
                const issue = titleIssue(title, 200, "标题");
                if (issue) {
                  setTitleError(issue);
                  return;
                }
                setTitleError("");
                if (!title.trim() || !start || !end || invalid || !zone.trim()) return;
                creating.current = true;
                save.run();
              }}
            >
              {save.pending ? "正在创建…" : "创建日程"}
            </Button>
          </>
        }
      >
        <FieldGroup className="shrink-0 gap-4">
          <Field>
            <FieldLabel htmlFor="event-title">标题</FieldLabel>
            <Input
              id="event-title"
              required
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setTitleError("");
              }}
            />
          </Field>
          {titleError && <p role="alert">{titleError}</p>}
          {(!title.trim() || !start || !end || invalid || !zone.trim()) && (
            <p className="text-label text-muted-foreground">请填写日程标题与有效时间</p>
          )}
          <FieldLabel className="flex items-center gap-2">
            <Checkbox checked={allDay} onCheckedChange={(v) => toggle(!!v)} />
            全天
          </FieldLabel>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ["开始时间", start, setStart],
                ["结束时间", end, setEnd],
              ] as const
            ).map(([label, v, set]) => (
              <Field className="min-w-0" key={label}>
                <FieldLabel>{label}</FieldLabel>
                <Input
                  aria-label={label}
                  type={allDay ? "date" : "datetime-local"}
                  value={allDay ? v.slice(0, 10) : v}
                  onChange={(e) =>
                    set(
                      allDay && e.target.value
                        ? e.target.value + (v.slice(10) || "T00:00")
                        : e.target.value,
                    )
                  }
                />
              </Field>
            ))}
          </div>
          <OptionSelect
            aria-label="重复"
            value={frequency}
            onValueChange={setFrequency}
            options={[
              { value: "once", label: "不重复" },
              { value: "daily", label: "每天" },
              { value: "weekly", label: "每周" },
              { value: "monthly", label: "每月" },
            ]}
          />
          {frequency !== "once" && (
            <FieldLabel>
              重复次数
              <Input
                type="number"
                min={2}
                max={64}
                value={count}
                onChange={(e) => setCount(e.target.valueAsNumber)}
              />
            </FieldLabel>
          )}
          <details>
            <summary>邀请同事（{attendees.length}）</summary>
            <p className="text-muted-foreground text-body-sm">
              如需通过邮件邀请，请保存后打开日程。
            </p>
            {people.isError && <p>暂时无法获取同事列表</p>}
            {Array.isArray(people.data) &&
              people.data
                .filter((p) => p.userRef !== scope.uid)
                .map((p) => {
                  const state = busy.data?.find((b) => b.userRef === p.userRef)?.status;
                  return (
                    <FieldLabel key={p.userRef}>
                      <Checkbox
                        checked={attendees.includes(p.userRef)}
                        onCheckedChange={(on) =>
                          select((prev) =>
                            on ? [...prev, p.userRef] : prev.filter((id) => id !== p.userRef),
                          )
                        }
                      />
                      {p.name}
                      {attendees.includes(p.userRef) &&
                        (state === "busy" ? " 忙碌" : state === "free" ? " 空闲" : " 忙闲未知")}
                    </FieldLabel>
                  );
                })}
          </details>
          {invalid && <p role="alert">请核对起止时间。</p>}
          {save.error && (
            <p role="alert">
              {save.error instanceof WaveError
                ? save.error.message
                : "日程保存失败，请核对时间和时区"}
            </p>
          )}
          <p role="status" className="text-body-sm text-muted-foreground">
            已开启：开始前 15 分钟站内提醒
          </p>
          <Field>
            <FieldLabel htmlFor="event-zone">时区</FieldLabel>
            <Input
              id="event-zone"
              value={zone}
              onChange={(e) => setZone(e.target.value)}
              placeholder="Asia/Shanghai"
              maxLength={80}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="event-notes">备注（选填）</FieldLabel>
            <Textarea
              id="event-notes"
              rows={3}
              value={notes}
              maxLength={4000}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </FieldGroup>
      </TorchlingModal>
    </SpaceRpcProvider>
  );
}

const deliveryLabels = {
  sent: "已发送",
  partial_failed: "部分发送失败",
  cancelled: "已发送",
  failed: "发送失败",
  pending: "待发送",
  skipped: "已跳过",
};
const replyLabels = {
  "NEEDS-ACTION": "待回复",
  ACCEPTED: "已接受",
  DECLINED: "已拒绝",
  TENTATIVE: "暂定",
};
type InvitationProps = { event: NativeEvent; scope: Scope };
export function EventInvitations({ event, scope }: InvitationProps) {
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState("single");
  if (!event.own || event.tainted || event.source === "external_mail") return null;
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer">邮件邀请与回执</summary>
      {open && (
        <div className="grid min-w-0 gap-3 py-2">
          {event.seriesId && (
            <OptionSelect
              aria-label="邀请范围"
              value={range}
              onValueChange={setRange}
              options={[
                { value: "single", label: "仅本次" },
                { value: "series", label: "整个系列" },
              ]}
            />
          )}
          <InvitationForm key={range} event={event} scope={scope} range={range} />
        </div>
      )}
    </details>
  );
}
function InvitationForm({ event, scope, range }: InvitationProps & { range: string }) {
  const client = useQueryClient();
  const [emails, setEmails] = useState("");
  const [preview, setPreview] = useState<
    InvitationPreview & {
      request: ReturnType<typeof changeBody> & { recipients: string[]; method: string };
    }
  >();
  const ref = { eventId: event.id, scope: range };
  const url = path + "/invite/";
  const queryKey = [...key(scope), "invitations", event.id, range];
  const status = useQuery({
    queryKey,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      waveRequest<InvitationState>(
        url + "status?" + new URLSearchParams(ref),
        scope.spaceId,
        undefined,
        signal,
      ),
  });
  const delivery = status.data?.delivery;
  const pending = status.data?.pending;
  const inspect = useSave({
    save: async (method: "REQUEST" | "CANCEL") => {
      submit.reset();
      const recipients =
        method === "CANCEL"
          ? (delivery?.attendees.filter((a) => a.deliveryStatus === "sent").map((a) => a.email) ??
            [])
          : emails.split(/[,，;；\s]+/).filter(Boolean);
      const request = { ...changeBody(event, range), recipients, method };
      const value = await waveRequest<InvitationPreview>(url + "preview", scope.spaceId, request);
      return { ...value, request };
    },
    onSaved: setPreview,
    failed: "请核对日程和收件人。",
  });
  const submit = useSave({
    save: async (action: "confirm" | "status/refresh" | "reconcile") => {
      if (action === "confirm" && preview) {
        const { request, previewDigest, proof, expiresAt } = preview;
        return waveRequest<InvitationState>(url + action, scope.spaceId, {
          ...request,
          previewDigest,
          proof,
          expiresAt,
          confirmed: true,
        });
      }
      if (action === "reconcile" && pending)
        return waveRequest<InvitationState>(url + action, scope.spaceId, {
          ...ref,
          previewDigest: pending.previewDigest,
          confirmed: true,
        });
      return waveRequest<InvitationState>(url + "status/refresh", scope.spaceId, ref);
    },
    onSaved: async (data) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, data);
      setPreview(undefined);
      setEmails("");
    },
    onFailed: () => {
      setPreview(undefined);
      void status.refetch();
    },
    failed: "暂时无法核实投递状态，请先刷新。",
  });
  const busy = inspect.pending || submit.pending || status.isFetching;
  const problem = inspect.error ?? submit.error;
  const canInvite =
    !delivery ||
    delivery.method === "CANCEL" ||
    delivery.status === "failed" ||
    delivery.revision !== (range === "series" ? event.seriesRevision : event.revision);
  const canCancel =
    delivery?.method === "REQUEST" && delivery.attendees.some((a) => a.deliveryStatus === "sent");
  if (status.isError)
    return (
      <Button variant="secondary" onClick={() => void status.refetch()}>
        重新读取邀请状态
      </Button>
    );
  if (!status.data) return <p role="status">正在读取邀请状态…</p>;
  return (
    <>
      {pending ? (
        <div role="status" className="grid min-w-0 gap-2">
          <p>
            {pending.method === "CANCEL" ? "取消通知" : "邀请"}
            投递结果待核实。将用原请求对账，若此前未送达服务端，本次可能完成发送。
          </p>
          <p className="break-all text-body-sm">{pending.recipients.join("、")}</p>
          <Button disabled={busy} onClick={() => submit.run("reconcile")}>
            按原请求对账
          </Button>
        </div>
      ) : (
        <>
          {delivery && !preview && (
            <section aria-label="邀请投递状态" className="grid min-w-0 gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {delivery.method === "CANCEL" ? "取消通知" : "邀请"} ·{" "}
                  {deliveryLabels[delivery.status]}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => submit.run("status/refresh")}
                >
                  刷新回执
                </Button>
              </div>
              <ul className="grid max-h-52 gap-2 overflow-auto text-body-sm">
                {delivery.attendees.map((a) => (
                  <li className="grid min-w-0 gap-1" key={a.email}>
                    <span className="break-all">
                      {a.isExternal ? "外部" : "内部"} · {a.email}
                    </span>
                    <span className="text-muted-foreground">
                      {deliveryLabels[a.deliveryStatus]}
                      {a.deliveryStatus === "sent" && delivery.method === "REQUEST" && (
                        <>
                          {" "}
                          · {replyLabels[a.partstat]}
                          {a.repliedAt && " · " + new Date(a.repliedAt).toLocaleString()}
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {preview ? (
            <section aria-label="邀请预览" className="grid min-w-0 gap-2">
              <p className="break-words font-medium">
                {preview.method === "CANCEL" ? "取消通知 · " : ""}
                {preview.title}
              </p>
              <p className="text-body-sm">
                {new Intl.DateTimeFormat("zh-CN", {
                  timeZone: preview.tzid,
                  dateStyle: "short",
                  timeStyle: "short",
                }).formatRange(new Date(preview.startIso), new Date(preview.endIso))}
                （{preview.tzid}）
              </p>
              {preview.rrule && (
                <p>
                  整个系列 ·{" "}
                  {preview.rrule.includes("WEEKLY")
                    ? "每周"
                    : preview.rrule.includes("MONTHLY")
                      ? "每月"
                      : "每天"}
                  ，共 {preview.rrule.split("COUNT=")[1]} 次
                </p>
              )}
              <ul className="grid max-h-52 gap-1 overflow-auto text-body-sm">
                {preview.attendees.map((a) => (
                  <li key={a.email} className="break-all">
                    {a.isExternal ? "外部" : "内部"} · {a.email}
                  </li>
                ))}
              </ul>
              <p className="text-body-sm text-muted-foreground">
                名单已隔离，外部收件人只能看到组织者和自己。
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={busy || !preview.previewDigest}
                  onClick={() => submit.run("confirm")}
                >
                  {preview.method === "CANCEL" ? "确认发送取消通知" : "确认发送邀请"}（
                  {preview.attendees.length} 人）
                </Button>
                <Button disabled={busy} variant="ghost" onClick={() => setPreview(undefined)}>
                  返回修改
                </Button>
              </div>
            </section>
          ) : (
            <>
              {canInvite && (
                <>
                  <Field>
                    <FieldLabel htmlFor="invitation-emails">收件邮箱</FieldLabel>
                    <Input
                      id="invitation-emails"
                      placeholder="多个邮箱用逗号分隔，最多 50 人"
                      disabled={busy}
                      value={emails}
                      onChange={(e) => {
                        setEmails(e.target.value);
                        inspect.reset();
                        submit.reset();
                      }}
                    />
                  </Field>
                  <Button disabled={busy || !emails.trim()} onClick={() => inspect.run("REQUEST")}>
                    预览邮件邀请
                  </Button>
                </>
              )}
              {canCancel && (
                <Button
                  disabled={busy}
                  variant="ghost"
                  size="sm"
                  onClick={() => inspect.run("CANCEL")}
                >
                  预览取消通知
                </Button>
              )}
            </>
          )}
        </>
      )}
      {problem && (
        <p role="alert" className="text-body-sm">
          {problem instanceof WaveError ? problem.message : "暂时无法核实投递结果，请先刷新。"}
        </p>
      )}
    </>
  );
}
