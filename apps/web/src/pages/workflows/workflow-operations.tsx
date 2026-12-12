import { WorkflowConfirmation, type PendingWorkflow } from "./workflow-confirmation.js";
import { Button, Field, FieldLabel, Textarea } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import type { DraftNode, WorkflowDraft } from "@rakazo/contracts";

import { releaseChanges } from "./release-changes.js";

type Http = (url: string, init?: RequestInit) => Promise<Response>;
const paths = {
  runs: "/api/v1/torchling/workflow-runs",
  drafts: "/api/v1/torchling/workflow-drafts",
};
const labels: Record<string, string> = {
  running: "运行中",
  paused: "已暂停",
  failed: "需处理",
  completed: "已完成",
  cancelled: "已取消",
  pending: "待执行",
  waiting: "等待确认",
  skipped: "分支已跳过",
};
type Row = { id: string; name: string; revision: number; state: string };
type Run = {
  business?: { id: string; state: string; version: number };
  deliveries: { id: string; version: number; disposition: string; tries: number }[];
  state: string;
  definition: WorkflowDraft;
  nodes: {
    node: string;
    state: string;
    attempt: number;
    reason: string | null;
    artifact: string | null;
    label: string | null;
    body: string | null;
    sha256: string | null;
  }[];
  events: { id: string; kind: string; note: string; at: string }[];
};
type Dashboard = {
  routines: { id: string; name: string; draft: string | null; revision: number | null }[];
  triggers: { id: string; outcome: string; instance: string | null }[];
  businessTasks: { id: string; state: string }[];
  coordinator: boolean;
  revision: number;
  runs: Row[];
};
type Release = { id: string; name: string; revision: number };
export function WorkflowOperations({
  request,
  copy,
}: {
  request: Http;
  copy: (definition: WorkflowDraft) => void;
}) {
  const [data, setData] = useState<Dashboard | null>(null),
    [versions, setVersions] = useState<Release[]>([]);
  const [pending, setPending] = useState<PendingWorkflow | null>(null);
  const [selected, setSelected] = useState(""),
    [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [refresh, update] = useState(0);
  const [comparison, setComparison] = useState<{ label: string; changes: string[] } | null>(null);
  const [routine, setRoutine] = useState("");
  const [businessTask, setBusinessTask] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function read() {
      if (loading) return;
      loading = true;
      try {
        const urls = [
          paths.runs,
          paths.drafts + "?published=1",
          ...(selected ? [paths.runs + "?id=" + encodeURIComponent(selected)] : []),
        ];
        const values = await Promise.all(
          urls.map(async (url) => {
            const r = await request(url, { signal: controller.signal });
            const v = await r.json();
            if (!r.ok) throw Error(v.error || "读取失败");
            return v;
          }),
        );
        if (!controller.signal.aborted) {
          setData(values[0]);
          setVersions(values[1].versions);
          setRun(values[2] ?? null);
          setError("");
        }
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "读取失败");
      } finally {
        loading = false;
      }
    }
    void read();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void read();
    }, 4000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [request, selected, refresh]);
  async function act(body: object) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setPending(null);
      const r = await request(paths.runs, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const v = await r.json();
      if (v.confirmation) { setPending(v.confirmation);return; }
      if (!r.ok) throw Error(v.error || "操作失败");
      if (v.id) setSelected(v.id);
      setReasons({});
      update((x) => x + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  async function loadRelease(v: Release): Promise<WorkflowDraft> {
    const q = await request(paths.drafts + "?id=" + encodeURIComponent(v.id) + "&release=" + v.revision);
    const result = await q.json();
    if (!q.ok) throw Error(result.error || "打开版本失败");
    return result.definition;
  }
  function previousVersion(v: Release) {
    return versions.filter(old => old.id === v.id && old.revision < v.revision)
      .sort((a,b) => b.revision - a.revision)[0];
  }
  async function compare(v: Release) {
    const old = previousVersion(v);
    if (!old || busy) return;
    setBusy(true);
    setComparison(null);
    try {
      const [before, after] = await Promise.all([loadRelease(old), loadRelease(v)]);
      setComparison({ label: v.name + " · 修订 " + old.revision + " → " + v.revision, changes: releaseChanges(before, after) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "版本对比失败");
    } finally {
      setBusy(false);
    }
  }
  async function duplicate(v: Release) {
    setBusy(true);
    try {
      copy(await loadRelease(v));
    } catch (e) {
      setError(e instanceof Error ? e.message : "打开版本失败");
    } finally {
      setBusy(false);
    }
  }
  const summary = (n: DraftNode) => run?.nodes.find((x) => x.node === n.id);
  return (
    <div className="space-y-4">
      {pending && <WorkflowConfirmation key={pending.command} pending={pending}/>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
          <span>主 Bot 流程协调权 · {data.coordinator ? "已授权" : "未授权"}</span>
          <Button
            disabled={busy}
            size="sm"
            variant="outline"
            onClick={() =>
              void act({ action: "coordinate", active: !data.coordinator, revision: data.revision })
            }
          >
            {data.coordinator ? "撤销协调权" : "授予协调权"}
          </Button>
        </section>
      )}
      <section>
        <h3>已发布版本</h3>
        {!!data?.routines.length && (
          <div className="my-2 space-y-2">
            <label>
              例行任务完成后启动{" "}
              <select value={routine} onChange={(e) => setRoutine(e.target.value)}>
                <option value="">选择例行任务</option>
                {data.routines.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.draft ? " · 已绑定" : ""}
                  </option>
                ))}
              </select>
            </label>
            {data.routines.some((r) => r.id === routine && r.draft) && (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void act({ action: "unbind_routine", routine })}
              >
                解除绑定
              </Button>
            )}
          </div>
        )}
        {!!data?.businessTasks.length && (
          <label>
            关联业务任务{" "}
            <select value={businessTask} onChange={(e) => setBusinessTask(e.target.value)}>
              <option value="">仅在私人工作台运行</option>
              {data.businessTasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.id} · {t.state}
                </option>
              ))}
            </select>
          </label>
        )}
        {!versions.length && <p className="text-muted-foreground">暂无发布版本</p>}
        {versions.map((v) => (
          <div key={v.id + v.revision} className="flex flex-wrap items-center gap-2 border-b py-2">
            <span className="mr-auto">
              {v.name} · 修订 {v.revision}
            </span>
            {routine &&
              data?.coordinator &&
              !data.routines.find((r) => r.id === routine)?.draft && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm("允许主 Bot 的这条例行任务每次完成后启动此版本？"))
                      void act({
                        action: "bind_routine",
                        routine,
                        draft: v.id,
                        revision: v.revision,
                      });
                  }}
                >
                  绑定此版本
                </Button>
              )}
            {previousVersion(v) && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void compare(v)}>对比上一发布版本</Button>}
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void duplicate(v)}>
              用此版本创建草稿
            </Button>
            <Button
              size="xs"
              disabled={!data?.coordinator || busy}
              onClick={() => {
                if (window.confirm("确认启动这个版本，允许节点使用所选 Bot 处理已交付的输入？"))
                  void act({
                    action: "start",
                    id: crypto.randomUUID(),
                    draft: v.id,
                    revision: v.revision,
                    businessTask: businessTask || undefined,
                  });
              }}
            >
              启动
            </Button>
          </div>
        ))}
        {comparison && <section className="my-3 rounded-xl border p-3" aria-live="polite">
          <div className="flex items-center justify-between"><h4>{comparison.label}</h4>
            <Button size="xs" variant="ghost" onClick={() => setComparison(null)}>收起对比</Button>
          </div>
          {comparison.changes.length ? <ul className="max-h-72 overflow-auto break-words text-sm">
            {comparison.changes.map((change, index) => <li className="border-b py-2" key={index}>{change}</li>)}
          </ul> : <p>两个版本的流程定义相同。</p>}
        </section>}
      </section>
      <section>
        <h3>运行记录</h3>
        {!!data?.triggers.length && (
          <details>
            <summary>例行任务触发记录</summary>
            {data.triggers.map((t) => (
              <p key={t.id}>
                {t.id} · {t.outcome}
              </p>
            ))}
          </details>
        )}
        {!data?.runs.length && <p className="text-muted-foreground">暂无运行记录</p>}
        {data?.runs.map((r) => (
          <div key={r.id}>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setRun(null);
                setSelected(r.id);
                setReasons({});
              }}
            >
              {r.name} · 修订 {r.revision} · {labels[r.state]}
            </Button>
          </div>
        ))}
      </section>
      {run && (
        <section className="rounded-xl border p-4">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="mr-auto">
              {run.definition.name} · {labels[run.state]}
            </strong>
            {Object.entries({
              pause: "暂停",
              resume: "继续",
              retry: "重试失败节点",
              cancel: "取消运行",
            })
              .filter(([a]) =>
                a === "pause"
                  ? run.state === "running"
                  : a === "resume"
                    ? run.state === "paused"
                    : a === "retry"
                      ? run.state === "failed"
                      : ["running", "paused", "failed"].includes(run.state),
              )
              .map(([action, title]) => (
                <Button
                  size="xs"
                  variant="outline"
                  key={action}
                  disabled={busy}
                  onClick={() => {
                    if (action !== "cancel" || window.confirm("取消这次运行？"))
                      void act({ id: selected, action });
                  }}
                >
                  {title}
                </Button>
              ))}
          </div>
          {run.business && (
            <div className="my-3 rounded-xl border p-3">
              <strong>业务任务 {run.business.id}</strong>
              <p>Notion 业务状态 · {run.business.state}</p>
              <details>
                <summary>事件投递记录</summary>
                {run.deliveries.map((d) => (
                  <div key={d.id}>
                    第 {d.version} 条 ·{" "}
                    {{
                      pending: "等待发送",
                      leased: "等待确认",
                      delivered: "已送达",
                      dead: "需人工处理",
                    }[d.disposition] ?? d.disposition}
                    {d.disposition === "dead" && (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          const reason = window.prompt("请填写重放原因");
                          if (reason?.trim())
                            void act({
                              id: selected,
                              event: d.id,
                              action: "replay",
                              reason: reason.trim(),
                            });
                        }}
                      >
                        重放事件
                      </Button>
                    )}
                  </div>
                ))}
              </details>
            </div>
          )}
          {run.definition.nodes.map((n) => {
            const s = summary(n);
            const reason = reasons[n.id] ?? "";
            return (
              <div className="border-b py-3" key={n.id}>
                <strong>{n.name}</strong> · {labels[s?.state ?? "pending"]}
                {s?.reason && <p className="text-muted-foreground">{s.reason}</p>}
                {s?.artifact && (
                  <details>
                    <summary>{s.label || "查看成果"}</summary>
                    <pre className="whitespace-pre-wrap break-words">{s.body || "暂无正文"}</pre>
                  </details>
                )}
                {s?.state === "waiting" && run.state === "running" && (
                  <Field>
                    <FieldLabel htmlFor={"review-" + n.id}>处理意见</FieldLabel>
                    <Textarea
                      id={"review-" + n.id}
                      value={reason}
                      onChange={(e) => setReasons({ ...reasons, [n.id]: e.target.value })}
                      maxLength={1000}
                    />
                    <div>
                      {[true, false].map((approve) => (
                        <Button
                          key={String(approve)}
                          size="xs"
                          variant="outline"
                          disabled={busy || !reason.trim()}
                          onClick={() =>
                            void act({
                              action: "review",
                              id: selected,
                              node: n.id,
                              attempt: s.attempt,
                              approve,
                              reason,
                            })
                          }
                        >
                          {approve ? "通过节点" : "退回节点"}
                        </Button>
                      ))}
                    </div>
                  </Field>
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
