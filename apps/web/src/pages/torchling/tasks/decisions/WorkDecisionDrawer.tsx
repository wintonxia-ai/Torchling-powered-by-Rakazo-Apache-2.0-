import { useNow } from "@rakazo/chat-ui/hooks";
import {
  Button,
  Field,
  FieldLabel,
  RadioGroup,
  RadioGroupItem,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Textarea,
  toast,
} from "@rakazo/ui-web";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, X } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useIdentityConfirmation } from "../../../../components/account/ConfirmIdentityDialog";
import { Notice } from "../../../../components/Notice";
import { useQueryUserId, useSave } from "../../../../lib/query/query";
import { SpaceRpcProvider } from "../../../../lib/query/space-rpc";
import { highlightMessage, historyAction } from "../../history-jump";
import { WorkApiError } from "../api";
import { conversationUrl, focusConversation } from "../wave5/WorkSupplementDrawer";
import { workMessage } from "../wave5/work-overview-api";
import { answerWorkDecision, useExternalDetail } from "./decisions-api";
import { gatePassed } from "./external-answer";
import type { WorkDecisionRecord } from "./types";
import { toConversationTarget } from "./types";
import { Disclaimer, stateLabels, WritebackDetails, WritebackState } from "./WritebackDetails";

type Props = {
  decision: WorkDecisionRecord;
  close: () => void;
  reload?: () => void;
};

// focusConversation only dispatches historyAction for drafts. A read-only jump must
// wait for the new host without inserting anything into the user's composer.
function locate(decision: WorkDecisionRecord, uid: string, url: string) {
  const target = toConversationTarget(decision);
  const { threadId, botId, assignmentId, groupId, hostKind } = target;
  const id = decision.source.messageId;
  focusConversation(url, hostKind, undefined, id, target, uid);
  const destination = new URL(url, window.location.href);
  const from = window.location.href;
  const expires = Date.now() + 20_000;
  function jump() {
    if (Date.now() >= expires) return;
    const here = new URL(window.location.href);
    if (
      here.pathname !== destination.pathname ||
      // useMessageJump consumes m before the desk's thread marker may have mounted.
      [...destination.searchParams].some(
        ([k, v]) => !(k === "m" && !here.searchParams.has(k)) && here.searchParams.get(k) !== v,
      )
    ) {
      if (here.href === from) requestAnimationFrame(jump);
      return;
    }
    const service = !assignmentId && hostKind === "service_message";
    const managed = hostKind === "managed_group";
    const marker = document.querySelector<HTMLElement>(
      service
        ? "[data-work-conversation]"
        : managed
          ? "textarea[data-work-group]"
          : '[data-testid="space-tasks"]',
    );
    const thread = service ? marker?.dataset.workConversation : marker?.dataset.workThread;
    if (!marker || !thread) {
      requestAnimationFrame(jump);
      return;
    }
    if (marker.dataset.workUid !== uid || thread !== threadId) return;
    if (
      !managed &&
      !service &&
      hostKind !== "native_group" &&
      (marker.dataset.workSpace !== decision.spaceId ||
        marker.dataset.workBot !== botId ||
        marker.dataset.workAssignment !== (assignmentId ?? ""))
    )
      return;
    if (managed || hostKind === "native_group") {
      if (!managed && marker.dataset.workSpace !== decision.spaceId) return;
      if (managed && marker.dataset.workGroup !== groupId) return;
      const row = managed
        ? document.getElementById(`msg-${id}`)
        : document.querySelector(
            `[data-testid="shell-root"] [data-message-id="${CSS.escape(id)}"]`,
          );
      if (!row) {
        requestAnimationFrame(jump);
        return;
      }
      row.scrollIntoView({ block: "center" });
      highlightMessage(marker, row);
      return;
    }
    historyAction({
      uid,
      channel: assignmentId ? "supervision" : service ? "service" : "thread",
      conversation: assignmentId ?? threadId,
      bot: botId,
      id,
    });
  }
  requestAnimationFrame(jump);
}

export function WorkDecisionDrawer(props: Props) {
  const { decision } = props;
  return (
    <SpaceRpcProvider spaceId={decision.spaceId}>
      {decision.externalWriteback ? (
        <ExternalDetail {...props} />
      ) : (
        <DecisionForm key={`${decision.decisionId}:${decision.version}`} {...props} />
      )}
    </SpaceRpcProvider>
  );
}

function ExternalDetail(props: Props) {
  const query = useExternalDetail(props.decision);
  const decision = query.data;
  const uid = useQueryUserId();
  return (
    <DecisionForm
      {...props}
      key={JSON.stringify([
        uid,
        decision.decisionId,
        decision.version,
        decision.externalWriteback?.disclaimerText,
      ])}
      decision={decision}
      verifying={query.isFetching}
      unavailable={query.isError}
      retry={() => void query.refetch()}
    />
  );
}

function DecisionForm({
  decision,
  close,
  reload,
  verifying,
  unavailable,
  retry,
}: Props & { verifying?: boolean; unavailable?: boolean; retry?: () => void }) {
  const external = decision.externalWriteback;
  const { withIdentityConfirmation, identityDialog } = useIdentityConfirmation();
  const [acknowledged, setAcknowledged] = useState(false);
  const now = useNow(
    external?.gate && external.writebackStatus === "pending_decision" ? 1000 : null,
  );
  const valid = !external || gatePassed(external, now);
  const mayApprove = valid && (!external?.requiresDisclaimerAck || acknowledged);
  const uid = useQueryUserId();
  const client = useQueryClient();
  const [selected, select] = useState<number | null>(decision.recommendedIndex);
  const [reply, edit] = useState("");
  const customReply = reply.trim() || null;
  const editable =
    !!uid &&
    decision.status === "open" &&
    decision.canAnswer &&
    (!external ||
      (uid === decision.targetUser.id &&
        external.writebackStatus === "pending_decision" &&
        !unavailable));
  const url = conversationUrl(toConversationTarget(decision), decision.spaceId);
  const attempt = useRef<{ payload: string; key: ReturnType<typeof crypto.randomUUID> } | null>(
    null,
  );
  function refresh() {
    close();
    for (const name of ["work-decisions", "work-decisions-thread"])
      void client.invalidateQueries({ queryKey: ["torchling", uid, name] });
    reload?.();
  }
  const save = useSave({
    save: async (choice: 0 | 1 | undefined) => {
      const body = external
        ? {
            expectedVersion: decision.version,
            selectedOptionIndex: choice ?? null,
            ...(choice === 0 && external.requiresDisclaimerAck && acknowledged
              ? { disclaimerAcknowledged: true as const }
              : {}),
          }
        : {
            expectedVersion: decision.version,
            selectedOptionIndex: selected,
            customReply,
          };
      const payload = JSON.stringify(body);
      if (attempt.current?.payload !== payload)
        attempt.current = { payload, key: crypto.randomUUID() };
      const { key } = attempt.current;
      const submit = () => answerWorkDecision(decision, body, key);
      return external?.requiresConfirmIdentity ? withIdentityConfirmation(submit) : submit();
    },
    closesScreen: true,
    onSaved: (response) => {
      if (external) {
        const state = response.decision?.externalWriteback?.writebackStatus;
        const label = state ? stateLabels[state] : "已记录决策，请查看最新回写状态。";
        if (state === "conflict_412" || state === "dead_letter") toast.error(label);
        else toast.info(label);
        refresh();
        return;
      }
      const { continuation, work } = response as typeof response & {
        continuation?: { status: string };
        work?: { remainingOpenDecisions: number };
      };
      if (continuation?.status === "enqueued")
        toast.success("已拍板，已自动唤醒主 Bot 续推下一步。");
      else if (work && work.remainingOpenDecisions > 0)
        toast.info(
          `已保存本次决策，该任务还有 ${work.remainingOpenDecisions} 项待拍板，全部确认后将自动续推。`,
        );
      else
        toast.warning(
          "决策已记录，但当前关联工作流或任务已不可续推（可能已撤权或结单），请检查任务状态。",
        );
      refresh();
    },
    onFailed: (error) => {
      if (external && error instanceof WorkApiError) {
        toast.error(error.message);
        if (error.code === "IDENTITY_CONFIRMATION_REQUIRED") return;
      } else toast.error(workMessage(error));
      if (error instanceof WorkApiError && [401, 403, 404, 409].includes(error.status)) refresh();
    },
  });
  return (
    <Sheet
      open
      modal
      onOpenChange={(open, details) => {
        if (save.pending) details.cancel();
        else if (!open) close();
      }}
    >
      <SheetContent
        side="right"
        showCloseButton={false}
        className="gap-0 bg-background text-foreground data-[side=right]:w-full data-[side=right]:border-l-0 data-[side=right]:sm:max-w-[520px]"
      >
        <header className="flex shrink-0 items-center gap-3 px-6 py-5">
          <span className="min-w-0 flex-1 truncate text-body-sm text-muted-foreground">
            {decision.spaceName} / {decision.requesterBot.name}
          </span>
          <span className="text-label text-muted-foreground tabular-nums">{decision.taskNo}</span>
          <Button
            aria-label="关闭"
            variant="ghost"
            size="icon"
            disabled={save.pending}
            onClick={close}
          >
            <X />
          </Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-2 pb-6 wrap-anywhere">
          {unavailable ? (
            <Notice tone="error" className="mb-4">
              无法核实最新决策。
              <Button variant="text" onClick={retry}>
                重试
              </Button>
            </Notice>
          ) : (
            external && <WritebackState data={external} />
          )}
          <SheetTitle className="text-heading2 font-semibold leading-snug">
            {decision.question}
          </SheetTitle>
          <SheetDescription className="mt-3 whitespace-pre-wrap leading-relaxed">
            {decision.context}
          </SheetDescription>
          {external ? (
            <WritebackDetails data={external} valid={valid} />
          ) : (
            <>
              <RadioGroup
                className="mt-7 gap-3"
                aria-label="选择方案"
                disabled={!editable || save.pending}
                value={selected === null ? "" : String(selected)}
                onValueChange={(value) => select(Number(value))}
              >
                {decision.options.map((option, index) => {
                  const checked = index === selected;
                  return (
                    <label
                      key={option.label}
                      htmlFor={`decision-option-${index}`}
                      className={
                        "flex w-full gap-3 rounded-xl bg-card p-4 text-start shadow-(--torch-shadow) has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-ring hover:bg-accent " +
                        (checked ? "ring-2 ring-focus-accent" : "")
                      }
                    >
                      <RadioGroupItem
                        id={`decision-option-${index}`}
                        value={String(index)}
                        aria-label={`方案 ${index + 1} ${option.label}`}
                        className="mt-1 data-checked:border-action-fill data-checked:bg-action-fill dark:data-checked:bg-action-fill"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2 font-semibold">
                          <span>
                            <span className="me-2 text-muted-foreground">{index + 1}.</span>
                            {option.label}
                          </span>
                          {index === decision.recommendedIndex && (
                            <span className="shrink-0 rounded-md bg-action-fill/10 px-2 py-0.5 text-label font-medium text-action-fill">
                              推荐
                            </span>
                          )}
                        </span>
                        <span className="mt-1 block text-body-sm leading-relaxed text-muted-foreground">
                          {option.summary}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </RadioGroup>
              {editable && (
                <Field className="mt-6 gap-2">
                  <div className="flex items-center justify-between">
                    <FieldLabel htmlFor="decision-reply">
                      按我的意思补充说明<span className="text-muted-foreground">（可选）</span>
                    </FieldLabel>
                    {selected !== null && (
                      <Button
                        size="sm"
                        variant="text"
                        disabled={save.pending}
                        className="text-muted-foreground"
                        onClick={() => select(null)}
                      >
                        清除选择
                      </Button>
                    )}
                  </div>
                  <Textarea
                    id="decision-reply"
                    aria-label="按我的意思补充说明"
                    disabled={save.pending}
                    rows={3}
                    maxLength={1200}
                    value={reply}
                    onChange={(e) => edit(e.target.value)}
                    className="min-h-24 resize-none bg-card"
                  />
                </Field>
              )}
            </>
          )}
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-3 px-6 py-5">
          {external && editable && external.requiresDisclaimerAck && (
            <Disclaimer
              data={external}
              checked={acknowledged}
              change={setAcknowledged}
              disabled={save.pending}
            />
          )}
          {url && uid && !save.pending && (
            <Link
              className="me-auto inline-flex items-center gap-1 text-body-sm text-muted-foreground hover:text-foreground"
              to={url}
              onClick={(e) => {
                if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                locate(decision, uid, url);
                close();
              }}
            >
              查看原对话上下文 <ArrowUpRight size={15} />
            </Link>
          )}
          {editable &&
            (external ? (
              <>
                <Button
                  size="lg"
                  variant="secondary"
                  disabled={verifying || save.pending}
                  onClick={() => save.run(1)}
                >
                  驳回
                </Button>
                <Button
                  size="lg"
                  variant="default"
                  disabled={verifying || save.pending || !mayApprove}
                  onClick={() => save.run(0)}
                >
                  批准
                </Button>
              </>
            ) : (
              <Button
                size="lg"
                disabled={save.pending || (selected === null && !customReply)}
                variant="default"
                className="max-sm:w-full"
                onClick={() => save.run(undefined)}
              >
                {selected === null ? "按补充说明拍板并续推" : `采纳方案 ${selected + 1} 并续推`}
              </Button>
            ))}
        </footer>
        {external?.requiresConfirmIdentity && identityDialog}
      </SheetContent>
    </Sheet>
  );
}
