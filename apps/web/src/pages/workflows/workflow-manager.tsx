import { WorkflowConfirmation, type PendingWorkflow } from "./workflow-confirmation.js";
import { workflowMethodNames, WorkflowDraftSchema, type DraftSummary, type WorkflowDraft } from "@rakazo/contracts";
import { Button, Field, FieldLabel, Input, Textarea } from "@rakazo/ui-web";
import { ArrowLeft, ChevronRight, GitBranch, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { withSpaceHeaders } from "../../lib/query/rpc";
import { useBoundSpaceId } from "../../lib/query/space-rpc";
import { useQueryUserId } from "../../lib/query/query";
import { WorkflowOperations } from "./workflow-operations";
import { makeNode, WorkflowCanvas } from "./workflow-canvas";
type Entry = { id: string; revision: number; definition: WorkflowDraft };
const endpoint = "/api/v1/torchling/workflow-drafts";
function blank(): Entry {
  return {
    id: crypto.randomUUID(),
    revision: 0,
    definition: {
      schemaVersion: 1,
      name: "未命名工作流",
      category: "",
      nodes: [makeNode("START", 32, 64), makeNode("END", 396, 64)],
      edges: [],
    },
  };
}
export function WorkflowManager({
  bots,
  draftId,
}: {
  draftId?: string;
  bots: { id: string; name: string }[];
}) {
  const space = useBoundSpaceId(),
    user = useQueryUserId();
  return (
    <Manager
      key={JSON.stringify([space, user, draftId])}
      initialDraft={draftId}
      space={space}
      bots={bots}
    />
  );
}
function Manager({
  initialDraft,
  space,
  bots,
}: {
  initialDraft?: string;
  space: string | null | undefined;
  bots: { id: string; name: string }[];
}) {
  const [pending, setPending] = useState<PendingWorkflow | null>(null);
  const [operations, setOperations] = useState(false);
  const [rows, setRows] = useState<DraftSummary[] | null>(null),
    [entry, setEntry] = useState<Entry | null>(null);
  const [search, setSearch] = useState(""),
    [error, setError] = useState(""),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(()=>setPending(null),[entry?.id,entry?.revision]);
  const [dirty, setDirty] = useState(false),
    [conflict, setConflict] = useState(false),
    [issues, setIssues] = useState<string[] | null>(null);
  const request = useCallback(
    (url: string, init?: RequestInit) =>
      fetch(url, { ...init, cache: "no-store", headers: withSpaceHeaders(init?.headers, space) }),
    [space],
  );
  const list = useCallback(
    async (signal?: AbortSignal) => {
      setError("");
      try {
        const r = await request(endpoint, { signal });
        if (!r.ok) throw Error();
        setRows((await r.json()).items);
      } catch {
        if (!signal?.aborted) setError("读取草稿列表失败");
      }
    },
    [request],
  );
  useEffect(() => {
    const controller = new AbortController();
    if (initialDraft) {
      setBusy(true);
      void request(endpoint + "?id=" + encodeURIComponent(initialDraft), {
        signal: controller.signal,
      })
        .then(async (r) => {
          if (!r.ok) throw Error();
          const b = await r.json();
          if (!controller.signal.aborted)
            setEntry({
              id: initialDraft,
              revision: b.revision,
              definition: WorkflowDraftSchema.parse(b.definition),
            });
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
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const [undo, setUndo] = useState<WorkflowDraft[]>([]),
    [redo, setRedo] = useState<WorkflowDraft[]>([]);
  function reset(next: Entry | null) {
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
      const r = await request(endpoint + "?id=" + encodeURIComponent(id));
      if (!r.ok) throw Error();
      const body = await r.json();
      reset({
        id,
        revision: body.revision,
        definition: WorkflowDraftSchema.parse(body.definition),
      });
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
      const r = await request(endpoint + "?validate=1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(entry),
      });
      if (!r.ok) throw Error("未能校验，请重试");
      setIssues((await r.json()).issues);
    } catch (e) {
      setError(e instanceof Error ? e.message : "校验失败");
    } finally {
      setBusy(false);
    }
  }
  async function publish() {
    if (!entry || dirty || busy || !entry.revision) return;
    if (!window.confirm("发布当前已保存的工作流版本？")) return;
    setBusy(true);
    setError("");
    try {
      setPending(null);
      const r = await request(endpoint + "?publish=1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(entry),
      });
      const body = await r.json();
      if (body.confirmation) {setPending(body.confirmation);return;}
      if (!r.ok) {
        setIssues(body.issues ?? null);
        throw Error(body.error || "发布失败");
      }
      setStatus("已发布 · 修订 " + body.revision);
    } catch (e) {
      setError(e instanceof Error ? e.message : "发布失败");
    } finally {
      setBusy(false);
    }
  }
  async function save(copy = false) {
    if (!entry || busy) return;
    const next = copy
      ? {
          ...entry,
          id: crypto.randomUUID(),
          revision: 0,
          definition: { ...entry.definition, name: entry.definition.name.slice(0, 115) + " 副本" },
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
      reset({
        ...next,
        definition: WorkflowDraftSchema.parse(body.definition),
        revision: body.revision,
      });
      if (body.issues?.length) setIssues(body.issues);
      setStatus("已保存 · 修订 " + body.revision);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }
  const usesMethods=entry?.definition.nodes.some(n=>n.kind==="BOT_TASK" && workflowMethodNames(n.input).length>0);
  const filtered = rows?.filter((r) =>
    (r.name + " " + r.category).toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <div
      data-testid="workflow-manager"
      data-unsaved={dirty ? "true" : "false"}
      className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6"
    >
      <div className="mx-auto max-w-6xl space-y-4">
        {!entry && (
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
              onClick={() => setOperations(true)}
            >
              版本与运行
            </Button>
          </div>
        )}
        {operations && !entry ? (
          <WorkflowOperations
            request={request}
            copy={(d) => {
              reset({ ...blank(), definition: { ...d, name: d.name.slice(0, 115) + " 副本" } });
              setDirty(true);
              setOperations(false);
            }}
          />
        ) : entry ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                aria-label="返回草稿列表"
                size="icon-sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  if (!dirty || window.confirm("放弃未保存的修改？")) {
                    reset(null);
                    void list();
                  }
                }}
              >
                <ArrowLeft />
              </Button>
              <h2 className="mr-auto font-semibold">流程设计器</h2>
              <span className="text-caption text-muted-foreground">
                {status ||
                  (dirty ? "有未保存修改" : entry.revision ? "修订 " + entry.revision : "新草稿")}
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
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void validate()}>
                校验结构
              </Button>
              <Button
                size="sm"
                disabled={busy || conflict || (!dirty && !!entry.revision && !usesMethods)}
                onClick={() => void save()}
              >
                {usesMethods?"保存并锁定当前技能版本":"保存草稿"}
              </Button>
              {entry.revision > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || dirty || conflict}
                  onClick={() => void publish()}
                >
                  发布此版本
                </Button>
              )}
            </div>
            {pending && !dirty && <WorkflowConfirmation key={pending.command} pending={pending}/>}
            <fieldset disabled={busy} className="min-w-0 space-y-4">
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
                <Textarea id="wf-goal" value={entry.definition.goal ?? ""} maxLength={1500}
                  onChange={e => change({ ...entry.definition, goal: e.target.value })} />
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
              <h2 className="mr-auto text-heading3 font-semibold">我的工作流草稿</h2>
              <Button size="sm" onClick={() => reset(blank())}>
                <Plus />
                新建工作流
              </Button>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="搜索草稿"
                className="pl-9"
                placeholder="搜索流程名称或分类"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {filtered?.length ? (
              <ul className="divide-y rounded-xl border">
                {filtered.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      disabled={busy}
                      className="flex w-full items-center gap-3 rounded-lg px-4 py-3 text-left hover:bg-muted"
                      onClick={() => void open(r.id)}
                    >
                      <GitBranch className="size-4" />
                      <span className="min-w-0 flex-1 truncate">{r.name}</span>
                      <span className="text-caption text-muted-foreground">
                        {r.category} · 修订 {r.revision}
                      </span>
                      <ChevronRight className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              !error && (
                <p className="py-8 text-center text-body-sm text-muted-foreground">
                  {!rows ? "正在读取草稿…" : search ? "没有匹配的草稿" : "还没有草稿。可以让私人主 Bot 创建工作流，也可以在这里新建。"}
                </p>
              )
            )}
          </>
        )}
        {error && (
          <div role="alert" className="space-y-2 rounded-xl border p-3 text-body-sm">
            {error}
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
                    if (window.confirm("放弃当前修改并读取最新版？")) void open(entry.id);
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
