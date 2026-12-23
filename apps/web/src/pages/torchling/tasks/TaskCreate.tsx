import { useNow } from "@rakazo/chat-ui/hooks";
import {
  Button,
  Checkbox,
  Field,
  FieldError,
  FieldLabel,
  Input,
  OptionSelect,
  SectionHeading,
  Textarea,
} from "@rakazo/ui-web";
import type { FormEvent } from "react";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { UNSAFE_NavigationContext } from "react-router-dom";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { useSave } from "../../../lib/query/query";
import { useEventListener } from "../../../lib/use-event-listener";
import { botLabels } from "../../../shell-v3/file-spaces/labels";
import { ExecutionPreview } from "../../../stage-a/live/Execution";
import { createWork, getOptions, previewWork, WorkConflictError } from "./api";
import type { Draft, Options, Preview, Ref, Source } from "./types";

import { CollabModeSelector } from "./wave5/CollabModeSelector";
import { checkCriteria, useWorkIntent, WorkIntentCard } from "./wave5/WorkIntentCard";

const PREVIEW_TTL_MS = 15 * 60 * 1000;

import { QuickForm } from "./QuickForm";
export function TaskCreate(props: Parameters<typeof ExecutionForm>[0] & { quick?: boolean }) {
  if (props.quick && props.spaceId && !props.source && !props.sourceIncomplete)
    return (
      <QuickForm
        spaceId={props.spaceId}
        candidate={props.candidate}
        close={props.onCancel}
        onCreated={props.onCreated}
      />
    );
  return <ExecutionForm {...props} />;
}
export function ExecutionForm({
  source,
  conversion,
  spaceId,
  useIntents = false,
  onSelectSpace,
  candidate,
  sourceIncomplete = false,
  onCancel,
  onCreated,
}: {
  source: Source | null;
  conversion?: { id: string; draft: Draft };
  spaceId?: string | null;
  useIntents?: boolean;
  onSelectSpace?: (id: string) => void;
  candidate?: string;
  sourceIncomplete?: boolean;
  onCancel: () => void;
  onCreated: (id: string, space?: string) => void;
}) {
  const intent = useWorkIntent();
  const [options, setOptions] = useState<Options | null>(null);
  const [lastPreview, setPreview] = useState<Preview | null>(null);
  const [previewAt, setPreviewAt] = useState<number>(0);
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(!sourceIncomplete);

  const [title, setTitle] = useState(conversion?.draft.title ?? "");
  const [titleTouched, touchTitle] = useState(false);
  const missingTitle = !title.trim();
  const [objective, setObjective] = useState(conversion?.draft.objective ?? "");
  const [scope, setScope] = useState(conversion?.draft.scope ?? "");
  const [deliverable, setDeliverable] = useState(conversion?.draft.deliverable ?? "");
  const [criteria, setCriteria] = useState(conversion?.draft.criteria ?? "");
  const [leadBotId, setLeadBotId] = useState("");
  const [reviewerId, setReviewerId] = useState("");
  const [reassignmentConfirmed, setReassignmentConfirmed] = useState(false);

  const confirmId = useRef(crypto.randomUUID());
  const sourceRef = useRef<Source | null>(source);

  const now = useNow(lastPreview ? 30_000 : null);
  const previewExpired = lastPreview !== null && now - previewAt >= PREVIEW_TTL_MS;
  // Editing invalidates confirmation, but the server needs the preceding revision.
  const draft = buildDraft();
  const preview =
    lastPreview &&
    (Object.keys(draft) as (keyof Draft)[]).every(
      (key) =>
        key === "source" ||
        (!useIntents && key === "reviewerId" && !draft.reviewerId) ||
        lastPreview.draft[key] === draft[key],
    )
      ? lastPreview
      : null;

  const loadOptions = useCallback(async () => {
    if (sourceIncomplete) return;
    setLoading(true);
    setFormError("");
    try {
      const opts = await getOptions(sourceRef.current ?? undefined, { spaceId });
      if (spaceId && opts.space.id !== spaceId) throw Error("工作空间已变化，请重新选择。");
      setOptions(opts);
      if (candidate && !opts.bots.some((b) => b.id === candidate)) {
        setLeadBotId("");
        setFormError("该 Bot 已不可选，请重新选择主责 Bot。");
      } else setLeadBotId(candidate ?? opts.defaultBotId ?? "");
      setReviewerId(conversion?.draft.reviewerId ?? "");
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "读取候选列表失败。");
    } finally {
      setLoading(false);
    }
  }, [sourceIncomplete, candidate, spaceId, conversion]);

  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  function buildDraft(): Draft {
    return {
      spaceId: options?.space.id ?? "",
      source: sourceRef.current,
      title: title.trim(),
      objective: objective.trim(),
      scope: scope.trim(),
      deliverable: deliverable.trim(),
      criteria: criteria.trim(),
      leadBotId,
      reviewerId,
    };
  }

  function validateDraft(): string | null {
    if (missingTitle) return "请填写任务标题。";
    if (!objective.trim()) return "请填写目标说明。";
    if (!scope.trim()) return "请填写任务范围。";
    if (!deliverable.trim()) return "请填写交付内容。";
    if (criteria || !useIntents) {
      const invalid = checkCriteria(criteria);
      if (invalid) return invalid;
    }
    if (!leadBotId) return "请选择主 Bot。";
    if (!options) return "请先确认空间。";
    return null;
  }

  const previewSave = useSave<void, Preview | null>({
    save: async () => {
      const msg = validateDraft();
      if (msg) throw Error(msg);
      const expired =
        previewExpired || (lastPreview !== null && Date.now() - previewAt >= PREVIEW_TTL_MS);
      if (expired) {
        confirmId.current = crypto.randomUUID();
        setPreview(null);
        setReassignmentConfirmed(false);
      }
      const ready =
        useIntents && options ? await intent.prepare(draft, confirmId.current, options) : undefined;
      if (useIntents && (!ready || !draft.criteria || !draft.reviewerId)) return null;
      if (!lastPreview || expired) setPreviewAt(Date.now());
      return previewWork({
        ...draft,
        ...intent.binding(ready),
        confirmId: confirmId.current,
        previewRevision: expired ? null : (lastPreview?.previewRevision ?? null),
      });
    },
    onSaved: (p) => {
      setPreview(p);
      setFormError("");
      setReassignmentConfirmed(false);
    },
    stale: [],
    failed: "预览失败，请重试。",
    onFailed: (e) => {
      if (e instanceof WorkConflictError) {
        setFormError("预览信息已变化，请重新预览。");
        setPreview(null);
      } else {
        setFormError(useIntents && "status" in e ? intent.failure(e) : e.message);
      }
    },
  });

  const createSave = useSave<void, { workId: string }>({
    save: async () => {
      if (!preview) throw Error("请先预览。");
      if (previewExpired || Date.now() - previewAt >= PREVIEW_TTL_MS)
        throw Error("预览已过期，请重新预览。");
      if (preview.requiresReassignment && !reassignmentConfirmed)
        throw Error("请确认主 Bot 改派后再创建。");
      return createWork(
        {
          ...intent.binding(intent.current),
          confirmId: preview.confirmId,
          previewRevision: preview.previewRevision,
          previewDigest: preview.previewDigest,
          draft: preview.draft,
          reassignmentDigest:
            preview.requiresReassignment && reassignmentConfirmed ? preview.previewDigest : null,
        },
        conversion?.id,
      );
    },
    onSaved: (result) => {
      leave.allow();
      onCreated(result.workId);
    },
    stale: [],
    failed: "创建失败，请重试。",
    onFailed: (e) => {
      if (e instanceof WorkConflictError) {
        setFormError("该任务已创建或信息已变化，请刷新。");
        setPreview(null);
      } else {
        setFormError(useIntents && "status" in e ? intent.failure(e) : e.message);
      }
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    if (busy || intent.link) return;
    if (missingTitle) {
      touchTitle(true);
      return;
    }
    if (preview && !previewExpired) createSave.run();
    else previewSave.run();
  }

  const labels = botLabels(options?.bots ?? []);
  const dirty = Boolean(
    title ||
      objective ||
      scope ||
      deliverable ||
      criteria ||
      (options &&
        (leadBotId !== (candidate ?? options.defaultBotId ?? "") ||
          !!reviewerId ||
          intent.mode !== "single")),
  );
  const leave = useDraftGuard(dirty);
  const cancel = () => leave.request(onCancel);
  const busy = previewSave.pending || createSave.pending;
  const locked = busy || !!intent.current || !!intent.link;

  if (sourceIncomplete) {
    return (
      <div className="px-6 py-8">
        <div className="mb-3 rounded-md border border-warning/50 bg-warning/10 text-foreground p-3 text-body-sm">
          <strong>群来源参数不完整。</strong> threadId 与 messageId 必须成对提供，
          缺少任何一个都无法按群消息建单，也不能降级为普通建单。
        </div>
        <Button
          variant="text"
          size="sm"
          type="button"
          className="text-body-sm underline"
          onClick={onCancel}
        >
          返回任务列表
        </Button>
      </div>
    );
  }

  if (loading) {
    return <p className="px-6 py-8 text-body-sm text-muted-foreground">加载中…</p>;
  }

  if (options?.linkedWorkId) {
    return (
      <div className="px-6 py-8">
        <p className="mb-3 text-body-sm">该来源已关联正式工作单。</p>
        <Button onClick={() => onCreated(options.linkedWorkId!)}>打开已有工作单</Button>
      </div>
    );
  }

  if (source && options && options.bots.length === 0) {
    return (
      <div className="px-6 py-8">
        <p role="status">当前无法从这条群消息创建任务。请确认你仍在群内，且群中有可用的主 Bot。</p>
        <Button type="button" variant="outline" onClick={onCancel}>
          返回任务列表
        </Button>
      </div>
    );
  }

  if (!options && formError) {
    return (
      <div className="px-6 py-8">
        <FieldError>{formError}</FieldError>
        <Button
          variant="text"
          size="sm"
          type="button"
          className="mt-3 text-body-sm underline"
          onClick={onCancel}
        >
          返回任务列表
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-auto">
      <ConfirmDialog
        open={leave.pending}
        busy={busy}
        title="放弃创建任务？"
        description="未保存的任务内容将丢失。"
        confirmLabel="放弃更改"
        onCancel={leave.stay}
        onConfirm={leave.confirm}
      />
      <div className="mx-auto w-[calc(100%-2rem)] max-w-5xl pt-6">
        <div className="text-body-sm text-muted-foreground">
          <Button variant="text" size="sm" type="button" className="underline" onClick={cancel}>
            任务
          </Button>
          {" / 创建"}
        </div>
        <SectionHeading as="h2" variant="heading">
          创建任务
        </SectionHeading>
        {source && <p className="mt-1 text-caption text-muted-foreground">来源：群消息转任务</p>}
      </div>

      <form
        className="mx-auto my-4 grid w-[calc(100%-2rem)] max-w-5xl grid-cols-1 rounded-2xl gap-x-6 gap-y-4 px-4 sm:px-6 py-4 sm:grid-cols-2"
        onSubmit={submit}
      >
        <Field className="sm:col-span-2">
          <FieldLabel className="text-body-sm font-medium" htmlFor="create-title">
            任务标题（必填）
          </FieldLabel>
          <Input
            disabled={locked}
            id="create-title"
            value={title}
            aria-invalid={titleTouched && missingTitle}
            aria-describedby={titleTouched && missingTitle ? "create-title-error" : undefined}
            onChange={(e) => {
              touchTitle(true);
              setTitle(e.target.value);
            }}
            onBlur={() => touchTitle(true)}
            onInvalid={() => touchTitle(true)}
            maxLength={200}
            required
          />
          {titleTouched && missingTitle && (
            <FieldError id="create-title-error">请填写任务标题。</FieldError>
          )}
        </Field>

        <Field className="sm:col-span-2">
          <FieldLabel className="text-body-sm font-medium" htmlFor="create-objective">
            目标说明（必填）
          </FieldLabel>
          <Textarea
            disabled={locked}
            id="create-objective"
            rows={3}
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            maxLength={4000}
          />
        </Field>

        <Field>
          <FieldLabel className="text-body-sm font-medium" htmlFor="create-scope">
            任务范围（必填）
          </FieldLabel>
          <Textarea
            disabled={locked}
            id="create-scope"
            rows={2}
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            maxLength={4000}
          />
        </Field>

        <Field>
          <FieldLabel className="text-body-sm font-medium" htmlFor="create-deliverable">
            交付内容（必填）
          </FieldLabel>
          <Textarea
            disabled={locked}
            id="create-deliverable"
            rows={2}
            value={deliverable}
            onChange={(e) => setDeliverable(e.target.value)}
            maxLength={4000}
          />
        </Field>

        <fieldset className="border-0 p-0">
          <legend className="text-body-sm font-medium">主 Bot（必填）</legend>
          <div className="mt-1 flex flex-col gap-1.5">
            {options?.bots.map((b: Ref) => (
              <Button
                variant={leadBotId === b.id ? "secondary" : "outline"}
                size="sm"
                aria-pressed={leadBotId === b.id}
                aria-label={b.name + "　" + labels.get(b.id)}
                key={b.id}
                type="button"
                className="justify-start"
                disabled={locked || !!conversion}
                onClick={() => setLeadBotId(b.id)}
              >
                {b.name}{" "}
                <span className="ms-auto rounded bg-muted px-2 text-label">{labels.get(b.id)}</span>
              </Button>
            ))}
          </div>
        </fieldset>

        <fieldset className="border-0 p-0">
          <legend className="text-body-sm font-medium">验收人（必填）</legend>
          <div className="mt-1">
            <OptionSelect
              disabled={
                busy ||
                !!conversion ||
                (!!intent.current && !intent.current.missingFields.includes("reviewerId"))
              }
              id="create-reviewer"
              value={reviewerId}
              onValueChange={setReviewerId}
              placeholder="选择验收人"
              options={(options?.reviewers ?? []).map((r: Ref) => ({
                value: r.id,
                label: r.name,
              }))}
            />
          </div>
          <p className="mt-1 text-caption text-muted-foreground">主 Bot 负责执行，同事负责验收。</p>
        </fieldset>

        <Field className="sm:col-span-2">
          <FieldLabel className="text-body-sm font-medium" htmlFor="create-criteria">
            验收标准（必填）
          </FieldLabel>
          <Textarea
            disabled={
              busy || (!!intent.current && !intent.current.missingFields.includes("criteria"))
            }
            id="create-criteria"
            rows={2}
            value={criteria}
            onChange={(e) => setCriteria(e.target.value)}
            maxLength={4000}
          />
        </Field>

        {useIntents && (
          <>
            <CollabModeSelector value={intent.mode} disabled={locked} onChange={intent.select} />
            <WorkIntentCard
              result={intent.result}
              link={intent.link}
              open={(link) => {
                leave.allow();
                onCreated(link.linkedWorkId, link.linkedSpaceId);
              }}
              select={(id) => {
                leave.allow();
                onSelectSpace?.(id);
              }}
            />
          </>
        )}
        {lastPreview && !preview && !previewExpired && (
          <p role="status" className="text-body-sm sm:col-span-2">
            任务信息已修改，请重新预览后再创建。
          </p>
        )}
        {preview && !previewExpired && (
          <div className="rounded-xl bg-muted/40 text-foreground p-3 text-body-sm sm:col-span-2">
            <strong>预览确认</strong>
            <p className="mt-1">
              标题：{preview.draft.title}，主 Bot：{preview.leadBot.name}，验收人：
              {preview.reviewer.name}
            </p>
            <p className="mt-2 break-words">验收标准：{preview.draft.criteria}</p>
            <p>{preview.draft.source ? "来自群消息" : "手动创建"}</p>
            <div className="grid gap-3 md:grid-cols-2">
              <section aria-label="意图审查" className="mt-3 py-3">
                <strong>意图审查</strong>
                <p>
                  {preview.review
                    ? {
                        pass: "审查通过",
                        conflict: "待裁决",
                        revise: "待修订",
                        exempt: "沿用有效审查",
                      }[preview.review.status]
                    : "尚未取得审查结果"}
                </p>
                {!!preview.review?.conditions.length && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-tone-jade">
                      查看全部 {preview.review.conditions.length} 条通过条件
                    </summary>
                    <ol className="mt-2 list-decimal space-y-1 ps-5">
                      {preview.review.conditions.map((text, i) => (
                        <li key={i}>{text}</li>
                      ))}
                    </ol>
                  </details>
                )}
              </section>
              <ExecutionPreview botId={preview.leadBot.id} />
            </div>
            {preview.requiresReassignment && (
              <div className="mt-2 rounded-md border border-warning/50 bg-warning/10 text-foreground p-2">
                <p>
                  将主 Bot 从「{preview.defaultBot.name}」改派为「{preview.leadBot.name}」。
                </p>
                <FieldLabel className="mt-1 flex items-center gap-2 text-caption">
                  <Checkbox
                    checked={reassignmentConfirmed}
                    onCheckedChange={setReassignmentConfirmed}
                  />
                  我确认改派
                </FieldLabel>
              </div>
            )}
            <p className="mt-1 text-caption text-foreground">
              确认无误后点击下方「创建」。预览有效期 15 分钟。
            </p>
          </div>
        )}
        {lastPreview && previewExpired && (
          <div className="rounded-lg border border-warning/50 bg-warning/10 text-foreground p-3 text-body-sm sm:col-span-2">
            <strong>预览已过期。</strong> 超过 15 分钟，请重新预览。
          </div>
        )}

        {formError && <FieldError>{formError}</FieldError>}

        <div className="flex gap-2 sm:col-span-2">
          {intent.link ? null : !preview || previewExpired ? (
            <Button type="submit" disabled={busy || missingTitle}>
              {busy
                ? "预览中…"
                : lastPreview
                  ? "重新预览"
                  : intent.current?.outcome === "incomplete"
                    ? "保存补录"
                    : useIntents && (!reviewerId || !criteria)
                      ? "创建任务"
                      : "预览"}
            </Button>
          ) : (
            <>
              <Button
                type="submit"
                disabled={
                  busy || missingTitle || (preview.requiresReassignment && !reassignmentConfirmed)
                }
              >
                {busy ? "创建中…" : "创建"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => previewSave.run()}
              >
                重新预览
              </Button>
            </>
          )}
          <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
            取消
          </Button>
        </div>
      </form>
    </div>
  );
}

// BrowserRouter has no data-router blocker. Guard both navigation methods and
// restore the current history entry before offering to replay a traversal.
function useDraftGuard(dirty: boolean) {
  const navigation = useContext(UNSAFE_NavigationContext);
  const allowed = useRef(false);
  const [next, setNext] = useState<(() => void) | null>(null);
  const request = useCallback(
    (action: () => void) => {
      if (!dirty || allowed.current) action();
      else setNext((old) => old ?? action);
    },
    [dirty],
  );
  const idx = useRef(window.history.state?.idx);
  const traversals = (
    window as Window & { navigation?: EventTarget & { currentEntry?: { index: number } } }
  ).navigation;
  // Edge supports canceling a same-document traversal before it commits.
  useEventListener(dirty ? traversals : null, "navigate", (event) => {
    const target = event as Event & {
      navigationType?: string;
      destination?: { index: number; sameDocument: boolean };
    };
    const current = traversals?.currentEntry;
    if (
      allowed.current ||
      target.navigationType !== "traverse" ||
      !target.cancelable ||
      !target.destination?.sameDocument ||
      !current
    )
      return;
    const delta = target.destination.index - current.index;
    if (!delta) return;
    event.preventDefault();
    request(() => window.history.go(delta));
  });
  useEventListener(dirty ? window : null, "beforeunload", (e) => {
    if (allowed.current) return;
    e.preventDefault();
    e.returnValue = true;
  });
  useEventListener(
    dirty ? window : null,
    "popstate",
    (e) => {
      if (allowed.current || !Number.isInteger(idx.current) || !Number.isInteger(e.state?.idx))
        return;
      e.stopImmediatePropagation();
      const delta = e.state.idx - idx.current;
      if (!delta) return;
      window.history.go(-delta);
      request(() => window.history.go(delta));
    },
    true,
  );
  useLayoutEffect(() => {
    if (!dirty) return;
    idx.current = window.history.state?.idx;
    const navigator = navigation?.navigator;
    const push = navigator?.push,
      replace = navigator?.replace;
    if (navigator && push && replace) {
      navigator.push = (...args) => request(() => push.apply(navigator, args));
      navigator.replace = (...args) => request(() => replace.apply(navigator, args));
    }
    return () => {
      if (navigator && push && replace) {
        navigator.push = push;
        navigator.replace = replace;
      }
    };
  }, [dirty, navigation, request]);
  const allow = () => {
    allowed.current = true;
  };
  return {
    pending: !!next,
    request,
    allow,
    stay: () => setNext(null),
    confirm: () => {
      allow();
      setNext(null);
      next?.();
    },
  };
}
