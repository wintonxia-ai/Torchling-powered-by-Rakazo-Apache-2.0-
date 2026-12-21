import { t } from "@lingui/core/macro";
import type { DraftNode, WorkflowDraft } from "@rakazo/contracts";
import { WorkflowDraftSchema } from "@rakazo/contracts";
import { Button, Field, FieldLabel, OptionSelect, SectionHeading, Textarea } from "@rakazo/ui-web";
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { Notice } from "../../components/Notice";
import { useTorchlingConfirm } from "../../components/TorchlingModal";
import { useSave } from "../../lib/query/query";
import { useRunSignals } from "../../lib/query/use-run-signals";
import { refusalText } from "./dispatchable";
import { releaseChanges } from "./release-changes.js";
import type { PendingWorkflow } from "./workflow-confirmation.js";
import { readConfirmation, WorkflowConfirmation } from "./workflow-confirmation.js";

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
const release = z.object({ id: z.uuid(), name: z.string(), revision: z.int().positive() });
const dashboard = z.object({
  routines: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      draft: z.uuid().nullable(),
      revision: z.int().nullable(),
    }),
  ),
  triggers: z.array(
    z.object({ id: z.string(), outcome: z.string(), instance: z.uuid().nullable() }),
  ),
  businessTasks: z.array(z.object({ id: z.string(), state: z.string() })),
  coordinator: z.boolean(),
  revision: z.int().nonnegative(),
  runs: z.array(release.extend({ state: z.string() })),
});
const detail = z.object({
  business: z.object({ id: z.string(), state: z.string(), version: z.number() }).optional(),
  deliveries: z.array(
    z.object({ id: z.string(), version: z.number(), disposition: z.string(), tries: z.number() }),
  ),
  state: z.string(),
  definition: WorkflowDraftSchema,
  nodes: z.array(
    z.object({
      node: z.uuid(),
      state: z.string(),
      attempt: z.number(),
      reason: z.string().nullable(),
      artifact: z.string().nullable(),
      label: z.string().nullable(),
      body: z.string().nullable(),
    }),
  ),
});
type Dashboard = z.infer<typeof dashboard>;
type Release = z.infer<typeof release>;
type Run = z.infer<typeof detail>;
type Command = { action: string; id?: string; [key: string]: unknown };
class RunRefusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function WorkflowOperations({
  request,
  copy,
}: {
  request: Http;
  copy: (definition: WorkflowDraft) => void;
}) {
  const { confirmAction, confirmationModal } = useTorchlingConfirm();
  const fieldId = useId();
  const starts = useRef(new Map<string, string>());
  const [data, setData] = useState<Dashboard | null>(null),
    [versions, setVersions] = useState<Release[]>([]);
  const [confirmation, setConfirmation] = useState<PendingWorkflow | null>(null);
  const [selected, setSelected] = useState(""),
    [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState(""),
    [refresh, update] = useState(0);
  const [comparison, setComparison] = useState<{
    name: string;
    from: number;
    to: number;
    changes: string[];
  } | null>(null);
  const [routine, setRoutine] = useState("");
  const [businessTask, setBusinessTask] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const refreshDashboard = () => update((x) => x + 1);
  useRunSignals(refreshDashboard);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const urls = [
          paths.runs,
          `${paths.drafts}?published=1`,
          ...(selected ? [`${paths.runs}?id=${encodeURIComponent(selected)}`] : []),
        ];
        const values = await Promise.all(
          urls.map(async (url) => {
            const r = await request(url, { signal: controller.signal });
            if (!r.ok)
              throw new RunRefusal(
                r.status,
                [401, 403].includes(r.status)
                  ? t`没有运行权限，请核对当前空间。`
                  : t`读取失败，请刷新重试。`,
              );
            return r.json();
          }),
        );
        if (!controller.signal.aborted) {
          const next = dashboard.parse(values[0]);
          const releases = z.array(release).parse(values[1]?.versions);
          const current = selected ? detail.parse(values[2]) : null;
          setData(next);
          setVersions(releases);
          setRun(current);
          if (!next.coordinator) setConfirmation(null);
          setRoutine((old) => (next.routines.some((r) => r.id === old) ? old : ""));
          setBusinessTask((old) => (next.businessTasks.some((item) => item.id === old) ? old : ""));
          setError("");
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          setData(null);
          setComparison(null);
          setReasons({});
          setVersions([]);
          setRun(null);
          setConfirmation(null);
          setError(e instanceof RunRefusal ? e.message : t`无法核实版本与运行记录，请重试。`);
        }
      }
    }
    void read();
    return () => controller.abort();
  }, [request, selected, refresh]);
  const operation = useSave({
    save: async (body: Command) => {
      const r = await request(paths.runs, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if ([401, 403].includes(r.status))
        throw new RunRefusal(
          r.status,
          await refusalText(r, t`当前空间或协调授权已失效，请重新读取。`),
        );
      const v = await r.json();
      const pending = readConfirmation(r.status, v?.confirmation, body.action);
      if (pending) return { pending };
      if (
        !r.ok ||
        !v ||
        v.confirmation ||
        (body.action === "start" ? v.id !== body.id : v.ok !== true && typeof v.state !== "string")
      ) {
        const message =
          r.status === 409
            ? t`操作冲突，请刷新后核对版本和授权。`
            : r.status === 400 || r.status === 404
              ? t`操作不可用，请核对版本、任务和岗位。`
              : t`未能确认操作结果，请先核对运行记录。`;
        throw new RunRefusal(r.status, message);
      }
      return { id: body.action === "start" ? body.id : undefined };
    },
    failed: t`操作失败，请先核对运行记录。`,
    onSaved(v, body) {
      if (body.action === "start") {
        for (const [key, id] of starts.current) if (id === body.id) starts.current.delete(key);
      }
      if (v.pending) {
        setConfirmation(v.pending);
        return;
      }
      if (v.id) {
        setRun(null);
        setSelected(v.id);
      }
      setReasons({});
      update((x) => x + 1);
    },
  });
  function act(body: Command) {
    if (!data || busy || confirmation) return;
    operation.run(body);
  }
  function start(v: Release) {
    if (!data?.coordinator || busy || confirmation) return;
    confirmAction(t`启动「${v.name}」修订 ${v.revision}，允许所选 Bot 处理输入？`, () => {
      const target = { draft: v.id, revision: v.revision, businessTask: businessTask || undefined };
      const key = JSON.stringify(target);
      const id = starts.current.get(key) ?? crypto.randomUUID();
      starts.current.set(key, id);
      act({ action: "start", id, ...target });
    });
  }
  async function loadRelease(v: Release): Promise<WorkflowDraft> {
    const q = await request(`${paths.drafts}?id=${encodeURIComponent(v.id)}&release=${v.revision}`);
    const result = await q.json();
    if (!q.ok) throw Error(result.error || "打开版本失败");
    return WorkflowDraftSchema.parse(result.definition);
  }
  function previousVersion(v: Release) {
    return versions
      .filter((old) => old.id === v.id && old.revision < v.revision)
      .sort((a, b) => b.revision - a.revision)[0];
  }
  const compareRelease = useSave({
    save: async ({ old, v }: { old: Release; v: Release }) => {
      const [before, after] = await Promise.all([loadRelease(old), loadRelease(v)]);
      return {
        name: v.name,
        from: old.revision,
        to: v.revision,
        changes: releaseChanges(before, after),
      };
    },
    failed: "版本对比失败",
    onSaved: setComparison,
  });
  function compare(v: Release) {
    const old = previousVersion(v);
    if (!old || busy) return;
    setComparison(null);
    compareRelease.run({ old, v });
  }
  const duplicateRelease = useSave({ save: loadRelease, failed: "打开版本失败", onSaved: copy });
  const duplicate = duplicateRelease.run;
  const unavailable =
    operation.error instanceof RunRefusal && [401, 403, 409].includes(operation.error.status);
  const busy =
    !!confirmation ||
    !!error ||
    unavailable ||
    operation.pending ||
    compareRelease.pending ||
    duplicateRelease.pending;
  const summary = (n: DraftNode) => run?.nodes.find((x) => x.node === n.id);
  return (
    <div className="space-y-4">
      {confirmationModal}
      {confirmation && (
        <WorkflowConfirmation
          key={confirmation.command}
          pending={confirmation}
          dismiss={() => setConfirmation(null)}
        />
      )}
      {operation.error && (
        <Notice tone="error">
          {operation.error instanceof RunRefusal
            ? operation.error.message
            : t`未能确认操作结果，请先核对运行记录。`}
        </Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {(error || operation.error) && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setSelected("");
            setRun(null);
            setData(null);
            setVersions([]);
            operation.reset();
            refreshDashboard();
          }}
        >{t`重新读取`}</Button>
      )}
      {!error && !data && <p role="status">{t`正在读取版本与运行记录…`}</p>}
      {data && (
        <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
          <span>
            主 Bot 流程协调权
            <span className="ms-2 text-muted-foreground">
              {data.coordinator ? "已授权" : "未授权"}
            </span>
          </span>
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
            <label htmlFor={`${fieldId}-routine`}>
              例行任务完成后启动{" "}
              <OptionSelect
                id={`${fieldId}-routine`}
                aria-label="例行任务完成后启动"
                value={routine}
                disabled={busy}
                onValueChange={setRoutine}
                options={[
                  { value: "", label: "选择例行任务" },
                  ...data.routines.map((r) => ({
                    value: r.id,
                    label: r.draft ? `${r.name}（已绑定）` : r.name,
                  })),
                ]}
              />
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
          <label htmlFor={`${fieldId}-task`}>
            关联业务任务{" "}
            <OptionSelect
              id={`${fieldId}-task`}
              aria-label="关联业务任务"
              value={businessTask}
              disabled={busy}
              onValueChange={setBusinessTask}
              options={[
                { value: "", label: "仅在私人工作台运行" },
                ...data.businessTasks.map((t) => ({
                  value: t.id,
                  label: `${t.id}（${t.state}）`,
                })),
              ]}
            />
          </label>
        )}
        {data && !versions.length && <p className="text-muted-foreground">暂无发布版本</p>}
        {versions.map((v) => (
          <div key={v.id + v.revision} className="flex flex-wrap items-center gap-2 border-b py-2">
            <span className="mr-auto">
              {v.name}
              <span className="ms-2 text-muted-foreground">修订 {v.revision}</span>
            </span>
            {routine &&
              data?.coordinator &&
              data.routines.some((r) => r.id === routine && !r.draft) && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    confirmAction(
                      "允许主 Bot 的这条例行任务每次完成后启动此版本？",
                      () =>
                        void act({
                          action: "bind_routine",
                          routine,
                          draft: v.id,
                          revision: v.revision,
                        }),
                    );
                  }}
                >
                  绑定此版本
                </Button>
              )}
            {previousVersion(v) && (
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => void compare(v)}>
                对比上一发布版本
              </Button>
            )}
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void duplicate(v)}>
              用此版本创建草稿
            </Button>
            <Button size="xs" disabled={!data?.coordinator || busy} onClick={() => start(v)}>
              启动
            </Button>
          </div>
        ))}
        {comparison && (
          <section className="my-3 rounded-xl border p-3" aria-live="polite">
            <div className="flex items-center justify-between">
              <SectionHeading as="h4">
                {comparison.name}
                <span className="ms-2 text-muted-foreground">
                  修订 {comparison.from} → {comparison.to}
                </span>
              </SectionHeading>
              <Button size="xs" variant="ghost" onClick={() => setComparison(null)}>
                收起对比
              </Button>
            </div>
            {comparison.changes.length ? (
              <ul className="max-h-72 overflow-auto break-words text-body-sm">
                {comparison.changes.map((change, index) => (
                  <li className="border-b py-2" key={index}>
                    {change}
                  </li>
                ))}
              </ul>
            ) : (
              <p>两个版本的流程定义相同。</p>
            )}
          </section>
        )}
      </section>
      <section>
        <div className="flex items-center justify-between">
          <SectionHeading>运行记录</SectionHeading>
          <Button variant="ghost" size="sm" disabled={operation.pending} onClick={refreshDashboard}>
            刷新
          </Button>
        </div>
        {!!data?.triggers.length && (
          <details>
            <summary>例行任务触发记录</summary>
            {data.triggers.map((t) => (
              <p key={t.id}>
                <span className="ms-2 text-muted-foreground">{t.outcome}</span>
              </p>
            ))}
          </details>
        )}
        {data && !data.runs.length && <p className="text-muted-foreground">暂无运行记录</p>}
        {data?.runs.map((r) => (
          <div key={r.id}>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                if (r.id === selected) {
                  refreshDashboard();
                  return;
                }
                setRun(null);
                setSelected(r.id);
                setReasons({});
              }}
            >
              {r.name}
              <span className="ms-2 text-muted-foreground">修订 {r.revision}</span>
              <span className="ms-2 text-muted-foreground">{labels[r.state]}</span>
            </Button>
          </div>
        ))}
      </section>
      {run && (
        <section className="rounded-xl border p-4">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="mr-auto">
              {run.definition.name}
              <span className="ms-2 text-muted-foreground">{labels[run.state]}</span>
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
                    confirmAction(
                      "取消这次运行？",
                      () => void act({ id: selected, action }),
                      action === "cancel",
                    );
                  }}
                >
                  {title}
                </Button>
              ))}
          </div>
          {run.business && (
            <div className="my-3 rounded-xl border p-3">
              <strong>业务任务 {run.business.id}</strong>
              <p>
                Notion 业务状态
                <span className="ms-2 text-muted-foreground">{run.business.state}</span>
              </p>
              <details>
                <summary>事件投递记录</summary>
                {run.deliveries.map((d) => (
                  <div key={d.id}>
                    <span className="me-2">第 {d.version} 条</span>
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
                <strong>{n.name}</strong>
                <span className="ms-2 text-muted-foreground">{labels[s?.state ?? "pending"]}</span>
                {s?.reason && <p className="text-muted-foreground">{s.reason}</p>}
                {s?.artifact && (
                  <details>
                    <summary>{s.label || "查看成果"}</summary>
                    <pre className="whitespace-pre-wrap break-words">{s.body || "暂无正文"}</pre>
                  </details>
                )}
                {s?.state === "waiting" && run.state === "running" && (
                  <Field>
                    <FieldLabel htmlFor={`review-${n.id}`}>处理意见</FieldLabel>
                    <Textarea
                      id={`review-${n.id}`}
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
