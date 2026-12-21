import { Button, Field, FieldLabel, OptionSelect, Textarea, toast } from "@rakazo/ui-web";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { useQueryUserId, useSave } from "../../../../lib/query/query";
import { historyAction } from "../../history-jump";
import { WorkApiError } from "../api";
import type { ConversationTarget, WorkDetailBody } from "../types";
import { appendSupplement, workMessage } from "./work-overview-api";

export function conversationUrl(target: ConversationTarget, spaceId: string) {
  const q = new URLSearchParams({ spaceId });
  if (target.messageId)
    q.set(
      target.hostKind === "workbench" || target.hostKind === "native_group" ? "m" : "messageId",
      target.messageId,
    );
  if (target.assignmentId)
    return "/w/workbench/supervision/" + encodeURIComponent(target.assignmentId) + "?" + q;
  if (target.hostKind === "managed_group" && target.groupId) {
    q.set("group", target.groupId);
    return "/w/messages?" + q;
  }
  if (target.hostKind === "service_message" && target.botId) {
    q.set("bot", target.botId);
    return "/w/messages?" + q;
  }
  if (target.hostKind === "workbench" && target.botId)
    return "/app/" + encodeURIComponent(target.botId) + "?" + q;
  if (target.hostKind === "native_group" && target.groupId)
    return "/app/g/" + encodeURIComponent(target.groupId) + "?" + q;
  return null;
}

let cancelFocus: (() => void) | undefined;
// Wait for the selected conversation to finish mounting. Never write to the previous composer.
export function focusConversation(
  url: string,
  kind: ConversationTarget["hostKind"],
  draft?: string,
  messageId?: string,
  target?: ConversationTarget,
  uid?: string | null,
) {
  cancelFocus?.();
  const expected = new URL(url, window.location.href);
  const origin = window.location.href;
  if (
    draft &&
    (!uid || !target?.threadId || target.messageId !== messageId || target.hostKind !== kind)
  )
    return;
  let frame = 0;
  let bound: HTMLElement | undefined;
  let jumped = false;
  const expires = Date.now() + 20000;
  function stop() {
    cancelAnimationFrame(frame);
    if (cancelFocus === stop) cancelFocus = undefined;
  }
  function focus() {
    if (cancelFocus !== stop || Date.now() > expires) return stop();
    frame = requestAnimationFrame(focus);
    const current = new URL(window.location.href);
    if (
      current.pathname !== expected.pathname ||
      [...expected.searchParams].some(([k, v]) => current.searchParams.get(k) !== v)
    ) {
      if (bound || current.href !== origin) stop();
      return;
    }
    const assignment = target?.assignmentId;
    const service = !assignment && kind === "service_message";
    const group = kind === "managed_group";
    const root = document.querySelector<HTMLElement>('[data-testid="shell-root"]');
    const marker = service
      ? document.querySelector<HTMLElement>("[data-work-conversation]")
      : group
        ? document.querySelector<HTMLElement>("textarea[data-work-group]")
        : document.querySelector<HTMLElement>('[data-testid="space-tasks"]');
    if (target) {
      if (bound && bound !== marker) return stop();
      if (!marker) return;
      if (marker.dataset.workUid !== uid) return stop();
      const thread = service ? marker.dataset.workConversation : marker.dataset.workThread;
      if (!thread && !bound) return;
      if (thread !== target.threadId) return stop();
      if (group && marker.dataset.workGroup !== target.groupId) return stop();
      if (
        !group &&
        !service &&
        (!root ||
          root.dataset.target !== (assignment ?? target.botId) ||
          marker.dataset.workBot !== target.botId ||
          marker.dataset.workAssignment !== (assignment ?? "") ||
          marker.dataset.workSpace !== expected.searchParams.get("spaceId"))
      )
        return stop();
      bound = marker;
    }
    const host = service
      ? marker?.closest('[role="log"]')?.parentElement
      : group
        ? document.querySelector<HTMLElement>('[aria-label="消息列表"]')?.parentElement
        : root;
    const field = host?.querySelector<HTMLTextAreaElement>(
      service
        ? 'textarea[aria-label="私聊消息"]'
        : group
          ? "textarea[data-work-group]"
          : '[data-testid="composer-bar"] textarea',
    );
    if (!field || field.disabled || !field.getClientRects().length) return;
    if (group && field !== marker) return stop();
    if (messageId && draft && target && uid) {
      if (!jumped && !group && kind !== "native_group") {
        if (!target.botId) return stop();
        jumped = true;
        historyAction({
          uid,
          channel: assignment ? "supervision" : service ? "service" : "thread",
          conversation: assignment ?? target.threadId,
          bot: target.botId,
          id: messageId,
        });
        return;
      }
      const id = CSS.escape(messageId);
      const row = (service ? marker : host)?.querySelector<HTMLElement>(
        group
          ? "#msg-" + id
          : assignment || service
            ? '[data-turn-id="' + id + '"]'
            : '[data-message-id="' + id + '"]',
      );
      if (!row) return;
      row.scrollIntoView({ block: "center" });
    }
    stop();
    field.focus({ preventScroll: true });
    if (draft && !field.value.includes(draft)) {
      field.setRangeText(draft, 0, 0, "end");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  cancelFocus = stop;
  frame = requestAnimationFrame(focus);
}

export function WorkSupplementDrawer({
  work,
  spaceId,
  reload,
  origin,
  inline = false,
}: {
  work: WorkDetailBody;
  spaceId: string;
  reload: () => void;
  origin?: ConversationTarget;
  inline?: boolean;
}) {
  const uid = useQueryUserId();
  const [open, toggle] = useState(false);
  const [text, edit] = useState("");
  const [choice, select] = useState("");
  const requestId = useRef(crypto.randomUUID());
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const options =
    work.threadChoices?.filter((t) => t.threadId && (!t.spaceId || t.spaceId === spaceId)) ?? [];
  const source =
    origin ??
    work.dynamicCard ??
    (work.source && work.sourceGroupId
      ? { ...work.source, hostKind: "managed_group" as const, groupId: work.sourceGroupId }
      : undefined);
  const target = source ?? options.find((_, index) => String(index) === choice);
  const url = target ? conversationUrl(target, spaceId) : null;
  const number = work.taskNo && /^T-\d{3,}$/.test(work.taskNo) ? work.taskNo : "";
  const version =
    work.supplementVersion ??
    Math.max(0, ...(work.supplements ?? []).map((s) => s.supplementVersion));
  function close() {
    toggle(false);
    edit("");
    select("");
    requestId.current = crypto.randomUUID();
  }
  const save = useSave<void>({
    save: async () => {
      if (!target?.threadId || !text.trim() || !work.allowedActions?.includes("supplement"))
        throw Error("请先关联对话并填写补充要求。");
      return appendSupplement(
        spaceId,
        work.id,
        requestId.current,
        text.trim(),
        work.revision,
        target,
        !source,
      );
    },
    stale: [],
    onSaved: () => {
      close();
      toast.success("要求已追加，原任务保持不变。");
      reload();
    },
    onFailed: (error) => {
      toast.error(workMessage(error));
      if (error instanceof WorkApiError && [401, 403, 404, 409].includes(error.status)) {
        close();
        reload();
      }
    },
  });
  function locate() {
    if (!url || !target) return;
    close();
    focusConversation(
      url,
      target.hostKind,
      number ? number + " 补充要求：" : undefined,
      target.messageId,
      target,
      uid,
    );
  }
  return (
    <>
      {!inline && !!work.supplements?.length && (
        <details className="my-2 text-body-sm">
          <summary className="cursor-pointer py-2">追补记录 · 第 {version} 版</summary>
          {work.supplements.map((s) => (
            <p key={s.supplementVersion} className="my-2 whitespace-pre-wrap wrap-anywhere">
              第 {s.supplementVersion} 版　{s.actor?.name}　{s.diffSummary ?? s.text}
            </p>
          ))}
        </details>
      )}
      {work.allowedActions?.includes("supplement") && (
        <Button
          ref={button}
          variant="ghost"
          onClick={() => {
            toggle(true);
          }}
        >
          补充要求
        </Button>
      )}
      {open && (
        <TorchlingModal
          title={number + " 补充要求"}
          size="md"
          subtitle="只会追加到本任务，保留原要求与每次补录。"
          busy={save.pending}
          returnFocus={button}
          initialFocus={field}
          onClose={close}
          footer={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button variant="ghost" disabled={save.pending} onClick={close}>
                取消
              </Button>
              {url && !save.pending && !text && (
                <Link
                  to={url}
                  className="inline-flex min-h-9 items-center rounded-lg px-3 text-tone-jade hover:bg-muted"
                  onClick={locate}
                >
                  定位原对话
                </Link>
              )}
              <Button
                disabled={save.pending || !text.trim() || !target || (!source && !target.messageId)}
                onClick={() => save.run()}
              >
                {source ? "确认追加" : "关联并追加"}
              </Button>
            </div>
          }
        >
          <div className="grid gap-4">
            {!source &&
              (options.length ? (
                <OptionSelect
                  aria-label="关联对话"
                  placeholder="先选择要关联的对话"
                  value={choice}
                  onValueChange={(value) => {
                    select(value);
                    requestId.current = crypto.randomUUID();
                  }}
                  options={options.map((c, i) => ({
                    value: String(i),
                    label: c.name ?? "对话 " + (i + 1),
                  }))}
                />
              ) : (
                <p role="status">尚未关联对话，请先在获准的会话中关联原单。</p>
              ))}
            <Field>
              <FieldLabel htmlFor="supplement-text">新增要求</FieldLabel>
              <Textarea
                ref={field}
                id="supplement-text"
                rows={5}
                value={text}
                maxLength={8000}
                disabled={!target || save.pending}
                onChange={(e) => {
                  edit(e.target.value);
                  requestId.current = crypto.randomUUID();
                }}
              />
            </Field>
          </div>
        </TorchlingModal>
      )}
    </>
  );
}
