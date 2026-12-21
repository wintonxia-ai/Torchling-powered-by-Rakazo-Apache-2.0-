import { t } from "@lingui/core/macro";
import type { DraftSummary, WorkflowDraft } from "@rakazo/contracts";
import { DraftSaveSchema, workflowMethodNames } from "@rakazo/contracts";
import { deadlineSignal } from "@rakazo/core";
import {
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  SectionHeading,
  Textarea,
} from "@rakazo/ui-web";
import { ArrowLeft, ChevronRight, GitBranch, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useInRouterContext, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { Notice } from "../../components/Notice";
import { useTorchlingConfirm } from "../../components/TorchlingModal";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { selectedSpaceId, withSpaceHeaders } from "../../lib/query/rpc";
import { useBoundSpaceId } from "../../lib/query/space-rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { dispatchable, refusalText } from "./dispatchable";
import { makeNode, WorkflowCanvas } from "./workflow-canvas";
import type { PendingWorkflow } from "./workflow-confirmation.js";
import { readConfirmation, WorkflowConfirmation } from "./workflow-confirmation.js";
import { WorkflowOperations } from "./workflow-operations";

type Entry = { id: string; revision: number; definition: WorkflowDraft };
class PublicationFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues: string[] | null = null,
  ) {
    super(message);
  }
}
const summaries = z.array(
  z.object({
    id: z.uuid(),
    name: z.string(),
    category: z.string(),
    revision: z.int().positive(),
    updatedAt: z.string(),
  }),
);
function savedEntry(id: string, body: { revision: number; definition: unknown }) {
  const entry = DraftSaveSchema.parse({ id, revision: body.revision, definition: body.definition });
  if (!entry.revision) throw Error(t`未能核实草稿修订，请重新读取。`);
  return entry;
}
const endpoint = "/api/v1/torchling/workflow-drafts";
function blank(botId?: string): Entry {
  const start = makeNode("START", 32, 64),
    end = makeNode("END", botId ? 756 : 396, 64);
  const task = botId ? { ...makeNode("BOT_TASK", 396, 64), botId } : null;
  return {
    id: crypto.randomUUID(),
    revision: 0,
    definition: {
      schemaVersion: 1,
      name: "未命名工作流",
      category: "",
      nodes: task ? [start, task, end] : [start, end],
      edges: task
        ? [
            { from: start.id, to: task.id, condition: "", maxReturns: 0 },
            { from: task.id, to: end.id, condition: "", maxReturns: 0 },
          ]
        : [],
    },
  };
}
export function WorkflowManager({
  bots: available,
  draftId,
  surface,
  draftOnly = false,
}: {
  draftOnly?: boolean;
  surface?: "embedded" | "dialog";
  draftId?: string;
  bots: { id: string; name: string }[];
}) {
  const bots = dispatchable(available);
  const inRouter = useInRouterContext();
  const bound = useBoundSpaceId(),
    user = useQueryUserId();
  const space = bound === undefined ? selectedSpaceId() : bound;
  if (!space || !user) return <Notice tone="error">{t`请先登录并选择工作空间。`}</Notice>;
  if (surface === "embedded" && inRouter)
    return (
      <FromTaskRoute
        space={space}
        user={user}
        bots={bots}
        draftId={draftId}
        draftOnly={draftOnly}
      />
    );
  return (
    <Manager
      key={JSON.stringify([space, user, draftId, draftOnly])}
      embedded={surface === "embedded"}
      draftOnly={draftOnly}
      initialDraft={draftId}
      space={space}
      bots={bots}
    />
  );
}
function FromTaskRoute({
  space,
  user,
  bots,
  draftId,
  draftOnly,
}: {
  space: string;
  user: string;
  bots: { id: string; name: string }[];
  draftId?: string;
  draftOnly: boolean;
}) {
  const [params] = useSearchParams();
  const target = params.get("workflow-bot");
  if (target && (params.get("spaceId") !== space || !bots.some((bot) => bot.id === target)))
    return <Notice tone="error">请核对所选空间和 Bot 的访问权限。</Notice>;
  return (
    <Manager
      key={JSON.stringify([space, user, draftId, draftOnly, target])}
      embedded
      draftOnly={draftOnly}
      initialDraft={draftId}
      space={space}
      bots={bots}
      target={target ?? undefined}
    />
  );
}
function Manager({
  target,
  embedded,
  draftOnly,
  initialDraft,
  space,
  bots,
}: {
  target?: string;
  embedded: boolean;
  draftOnly: boolean;
  initialDraft?: string;
  space: string;
  bots: { id: string; name: string }[];
}) {
  const { confirmAction, confirmationModal } = useTorchlingConfirm();
  const [confirmation, setConfirmation] = useState<PendingWorkflow | null>(null);
  const [operations, setOperations] = useState(false);
  const [rows, setRows] = useState<DraftSummary[] | null>(null),
    [entry, setEntry] = useState<Entry | null>(() =>
      initialDraft === "new" ? blank(target) : null,
    );
  const [search, setSearch] = useState(""),
    [error, setError] = useState(""),
    [status, setStatus] = useState(""),
    [readingOrSaving, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false),
    [conflict, setConflict] = useState(false),
    [issues, setIssues] = useState<string[] | null>(null);
  const request = useCallback(
    (url: string, init?: RequestInit) =>
      fetch(url, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
        mode: "same-origin",
        redirect: "error",
        signal: deadlineSignal(30000, init?.signal ?? undefined),
        headers: withSpaceHeaders(init?.headers, space),
      }),
    [space],
  );
  const list = useCallback(
    async (signal?: AbortSignal) => {
      setError("");
      try {
        const r = await request(endpoint, { signal });
        if (!r.ok) throw Error();
        const { items } = await r.json();
        if (!signal?.aborted) setRows(summaries.parse(items));
      } catch {
        if (!signal?.aborted) {
          setRows(null);
          setError(t`读取草稿列表失败，请检查空间权限后重试。`);
        }
      }
    },
    [request],
  );
  useEffect(() => {
    const controller = new AbortController();
    if (initialDraft === "new") return;
    if (initialDraft) {
      setBusy(true);
      void request(`${endpoint}?id=${encodeURIComponent(initialDraft)}`, {
        signal: controller.signal,
      })
        .then(async (r) => {
          if (!r.ok) throw Error();
          const b = await r.json();
          if (!controller.signal.aborted) setEntry(savedEntry(initialDraft, b));
        })
        .catch(() => {
          if (!controller.signal.aborted) setError("当前工作台无法打开这个草稿");
        })
        .finally(() => {
          if (!controller.signal.aborted) setBusy(false);
        });
    } else void list(controller.signal);
    return () => controller.abort();
  }, [list, request, initialDraft]);
  useEventListener(window, "beforeunload", (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = "";
  });
  const [undo, setUndo] = useState<WorkflowDraft[]>([]),
    [redo, setRedo] = useState<WorkflowDraft[]>([]);
  function reset(next: Entry | null) {
    publication.reset();
    setConfirmation(null);
    setUndo([]);
    setRedo([]);
    setEntry(next);
    setDirty(false);
    setError("");
    setStatus("");
    setConflict(false);
    setIssues(null);
  }
  async function open(id: string) {
    setBusy(true);
    setError("");
    try {
      const r = await request(`${endpoint}?id=${encodeURIComponent(id)}`);
      if (!r.ok) throw Error();
      const body = await r.json();
      reset(savedEntry(id, body));
    } catch {
      setError("打开草稿失败");
    } finally {
      setBusy(false);
    }
  }
  function change(definition: WorkflowDraft) {
    if (entry) {
      setUndo((previous) => [...previous.slice(-39), entry.definition]);
      setRedo([]);
    }
    applyDefinition(definition);
  }
  function travel(back: boolean) {
    const source = back ? undo : redo,
      previous = source.at(-1);
    if (!previous || !entry) return;
    const add = back ? setRedo : setUndo,
      remove = back ? setUndo : setRedo;
    add((values) => [...values, entry.definition]);
    remove((values) => values.slice(0, -1));
    applyDefinition(previous);
  }
  function applyDefinition(definition: WorkflowDraft) {
    if (!entry) return;
    setConfirmation(null);
    setEntry({ ...entry, definition });
    setDirty(true);
    setStatus("");
    setIssues(null);
  }
  async function validate() {
    if (!entry || busy) return;
    setBusy(true);
    setError("");
    setIssues(null);
    try {
      const r = await request(`${endpoint}?validate=1`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(entry),
      });
      if (!r.ok) throw Error(await refusalText(r, "未能校验，请重试"));
      setIssues((await r.json()).issues);
    } catch (e) {
      setError(e instanceof Error ? e.message : "校验失败");
    } finally {
      setBusy(false);
    }
  }
  const publication = useSave<Entry, PendingWorkflow | null>({
    save: async (saved) => {
      const response = await request(`${endpoint}?publish=1`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(saved),
      });
      if ([401, 403].includes(response.status))
        throw new PublicationFailure(
          response.status,
          await refusalText(response, t`没有发布权限，请核对当前空间和负责人协调授权。`),
        );
      const body = await response.json();
      const pending = readConfirmation(response.status, body?.confirmation, "publish");
      if (pending) return pending;
      if (
        !response.ok ||
        body?.published !== true ||
        body.revision !== saved.revision ||
        body.confirmation
      ) {
        const issues =
          Array.isArray(body?.issues) && body.issues.every((i: unknown) => typeof i === "string")
            ? body.issues
            : null;
        const message =
          response.status === 409
            ? t`草稿或授权已变化，请读取最新版后重试。`
            : response.status === 422
              ? t`请先处理流程校验问题。`
              : t`未能确认发布结果，请核对已发布版本。`;
        throw new PublicationFailure(response.status, message, issues);
      }
      return null;
    },
    failed: t`发布失败，请核对已发布版本。`,
    onSaved: (pending, saved) => {
      if (pending) setConfirmation(pending);
      else setStatus(t`已发布，修订 ${saved.revision}`);
    },
    onFailed: (failure) => {
      if (failure instanceof PublicationFailure) {
        setIssues(failure.issues);
        setConflict(failure.status === 409);
        setError(failure.message);
      } else setError(t`未能确认发布结果，请核对已发布版本。`);
    },
  });
  const busy = readingOrSaving || publication.pending;
  const publicationDenied =
    publication.error instanceof PublicationFailure &&
    [401, 403].includes(publication.error.status);
  function publish() {
    if (
      draftOnly ||
      !entry ||
      dirty ||
      busy ||
      conflict ||
      publicationDenied ||
      confirmation ||
      !entry.revision
    )
      return;
    confirmAction(t`发布「${entry.definition.name}」修订 ${entry.revision}？`, () => {
      setError("");
      setStatus("");
      setIssues(null);
      publication.run(entry);
    });
  }
  async function save(copy = false) {
    if (!entry || busy) return;
    const next = copy
      ? {
          ...entry,
          id: crypto.randomUUID(),
          revision: 0,
          definition: { ...entry.definition, name: `${entry.definition.name.slice(0, 115)} 副本` },
        }
      : entry;
    setBusy(true);
    setError("");
    try {
      const r = await request(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(next),
      });
      const body = await r.json();
      if (!r.ok) {
        setConflict(r.status === 409);
        throw Error(body.error || "保存失败");
      }
      if (body.revision !== next.revision + 1) throw Error(t`保存结果未知，请读取最新版。`);
      reset(savedEntry(next.id, body));
      if (body.issues?.length) setIssues(body.issues);
      setStatus(`已保存，修订 ${body.revision}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }
  const usesMethods = entry?.definition.nodes.some(
    (n) => n.kind === "BOT_TASK" && workflowMethodNames(n.input).length > 0,
  );
  const filtered = rows?.filter((r) =>
    `${r.name} ${r.category}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <div
      data-testid="workflow-manager"
      data-embedded-content=""
      data-unsaved={dirty ? "true" : "false"}
      className="min-h-0 min-w-0 flex-1 overflow-y-auto p-5"
    >
      {confirmationModal}
      <div className="mx-auto max-w-6xl space-y-4">
        {!entry && draftOnly && (
          <p
            role="status"
            className="rounded-xl bg-tone-sky/10 px-4 py-3 text-body-sm text-foreground"
          >
            {t`当前空间仅支持草稿编辑与校验。请切换至私人空间或 AI 组织发布和运行。`}
          </p>
        )}
        {!entry && !draftOnly && (
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={operations ? "ghost" : "outline"}
              onClick={() => setOperations(false)}
            >
              草稿
            </Button>
            <Button
              size="sm"
              variant={operations ? "outline" : "ghost"}
              disabled={busy || !rows}
              onClick={() => setOperations(true)}
            >
              版本与运行
            </Button>
          </div>
        )}
        {!draftOnly && operations && !entry ? (
          <WorkflowOperations
            request={request}
            copy={(d) => {
              reset({ ...blank(), definition: { ...d, name: `${d.name.slice(0, 115)} 副本` } });
              setDirty(true);
              setOperations(false);
            }}
          />
        ) : entry ? (
          <>
            <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2 shadow-sm">
              <Button
                aria-label="返回草稿列表"
                size="icon-sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  confirmAction(
                    "放弃未保存的修改？",
                    () => {
                      reset(null);
                      void list();
                    },
                    dirty,
                  );
                }}
              >
                <ArrowLeft />
              </Button>
              <SectionHeading className="mr-auto">流程设计器</SectionHeading>
              <span className="text-caption text-muted-foreground">
                {status ||
                  (dirty ? "有未保存修改" : entry.revision ? `修订 ${entry.revision}` : "新草稿")}
              </span>
              <Button
                size="xs"
                variant="ghost"
                disabled={busy || !undo.length}
                onClick={() => travel(true)}
              >
                撤销
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={busy || !redo.length}
                onClick={() => travel(false)}
              >
                重做
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || conflict}
                onClick={() => void validate()}
              >
                校验结构
              </Button>
              <Button
                size="sm"
                disabled={busy || conflict || (!dirty && !!entry.revision && !usesMethods)}
                onClick={() => void save()}
              >
                {usesMethods ? "保存并锁定当前技能版本" : "保存草稿"}
              </Button>
              {!draftOnly && entry.revision > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || dirty || conflict || publicationDenied || !!confirmation}
                  onClick={publish}
                >
                  发布此版本
                </Button>
              )}
            </div>
            {!draftOnly && confirmation && !dirty && (
              <WorkflowConfirmation
                key={confirmation.command}
                pending={confirmation}
                dismiss={() => setConfirmation(null)}
              />
            )}
            <fieldset
              disabled={busy}
              className="torch-card-elevated min-w-0 space-y-4 p-4 [&_section]:bg-card [&_section]:shadow-sm [&_textarea]:bg-background [&_input]:bg-background [&_details]:bg-muted"
            >
              <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                <Field>
                  <FieldLabel htmlFor="wf-name">流程名称</FieldLabel>
                  <Input
                    id="wf-name"
                    maxLength={120}
                    value={entry.definition.name}
                    onChange={(e) => change({ ...entry.definition, name: e.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="wf-category">分类</FieldLabel>
                  <Input
                    id="wf-category"
                    maxLength={120}
                    value={entry.definition.category}
                    onChange={(e) => change({ ...entry.definition, category: e.target.value })}
                  />
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="wf-goal">协作目标与验收要求</FieldLabel>
                <Textarea
                  id="wf-goal"
                  value={entry.definition.goal ?? ""}
                  maxLength={1500}
                  onChange={(e) => change({ ...entry.definition, goal: e.target.value })}
                />
              </Field>
              <WorkflowCanvas
                key={entry.id}
                draft={entry.definition}
                change={change}
                bots={bots}
                request={request}
              />
            </fieldset>
            {issues && (
              <div role="status" className="rounded-xl bg-muted p-3 text-body-sm">
                <strong>{issues.length ? "结构待完善" : "结构校验通过"}</strong>
                {issues.length > 0 && (
                  <ul className="list-disc pl-5">
                    {issues.map((i) => (
                      <li key={i}>{i}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <SectionHeading className={embedded ? "sr-only" : "me-auto"}>
                我的工作流草稿
              </SectionHeading>
              {embedded && filtered && (
                <Badge variant="jade" className="me-auto">
                  {filtered.length} 份草稿
                </Badge>
              )}
              <Button size="sm" disabled={busy || !rows} onClick={() => reset(blank(target))}>
                <Plus />
                新建工作流
              </Button>
            </div>
            <div className="relative max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="搜索草稿"
                className="rounded-full bg-card pl-9"
                placeholder="搜索流程名称或分类"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {filtered?.length ? (
              <ul className="torch-card-elevated divide-y p-1">
                {filtered.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      disabled={busy}
                      className="flex w-full items-center gap-3 rounded-xl px-4 py-4 text-left hover:bg-accent"
                      onClick={() => void open(r.id)}
                    >
                      <GitBranch className="size-4 shrink-0 text-tone-jade" />
                      <span className="min-w-0 flex-1 truncate">{r.name}</span>
                      <span className="text-caption text-muted-foreground">
                        {r.category}
                        <span className="ms-2">修订 {r.revision}</span>
                      </span>
                      <ChevronRight className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              !error && (
                <Empty role="status" className="py-10 text-body text-muted-foreground">
                  {!rows
                    ? "正在读取草稿…"
                    : search
                      ? "没有匹配的草稿"
                      : "还没有草稿。可以让私人主 Bot 创建工作流，也可以在这里新建。"}
                </Empty>
              )
            )}
          </>
        )}
        {error && (
          <div className="space-y-2">
            <Notice tone="error">{error}</Notice>
            {conflict && entry && (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void save(true)}>
                  另存为副本
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    confirmAction("放弃当前修改并读取最新版？", () => void open(entry.id));
                  }}
                >
                  读取最新版
                </Button>
              </div>
            )}
            {!entry && (
              <Button size="xs" variant="ghost" onClick={() => void list()}>
                重试
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
