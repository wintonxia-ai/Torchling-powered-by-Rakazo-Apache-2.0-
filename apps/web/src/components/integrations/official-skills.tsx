import type {
  TorchSkillCatalog,
  TorchSkillDetail,
  TorchSkillPackage,
  TorchSkillSummary,
} from "@rakazo/contracts";
import { Button, Input, Textarea, Spinner } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  BookOpen,
  BriefcaseBusiness,
  ChevronRight,
  FileText,
  GitBranch,
  ListChecks,
  Search,
} from "lucide-react";
import { useState } from "react";
import { selectedSpaceId } from "../../lib/query/rpc";
import { RoleBindings } from "./skill-role-bindings";
import { useQueryUserId, useSpaceQueries } from "../../lib/query/query";
import { AgentSkills } from "../../pages/space/KnowledgeSection";

const url = "/api/v1/torchling/skill-center";
const categories: Record<string, string> = {
  common: "通用工作",
  enterprise_workflow: "企业工作流",
  dynamic_organization: "动态组织",
  software_development: "软件开发",
};
const states: Record<string, string> = {
  draft: "草稿",
  submitted: "待审核",
  approved: "已准用",
  rejected: "已退回",
};
const events: Record<string, string> = {
  tested: "登记测试",
  submitted: "提交审核",
  approved: "审核准用",
  rejected: "退回修改",
  activated: "切换生效版本",
  disabled: "停用版本",
  installed: "启用到私人工作台",
  removed: "从私人工作台停用",
};
const row =
  "flex w-full min-w-0 items-center gap-3 rounded-xl px-3 py-3 text-start hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const muted = "text-body-sm text-muted-foreground";
const header = "text-body-lg font-medium";
async function request<T>(
  space: string,
  query: string,
  signal?: AbortSignal,
  body?: unknown,
): Promise<T> {
  const response = await fetch(url + query, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal,
    headers: {
      ...(space ? { "x-rakazo-space-id": space } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const value = await response.json().catch(() => null);
  if (!response.ok || !value) throw new Error(value?.error ?? "技能中心暂时无法连接");
  return value;
}
function Fail({ error, retry }: { error: Error | null; retry: () => void }) {
  return (
    <div role="alert" className="flex items-center gap-3 py-3 text-body-sm">
      {error?.message ?? "载入失败"}
      <Button variant="outline" size="sm" onClick={retry}>
        重试
      </Button>
    </div>
  );
}
function Back({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick}>
      <ArrowLeft />
      返回技能目录
    </Button>
  );
}
function LibraryGuide({ space, back }: { space: string; back: () => void }) {
  const user=useQueryUserId();
  const guide = useQuery({
    queryKey: ["torch-skills", user, space, "guide"],
    queryFn: ({ signal }) => request<{ title: string; content: string }>(space, "?guide=1", signal),
    gcTime: 0,
    retry: false,
  });
  return (
    <div className="space-y-4">
      <Back onClick={back} />
      {guide.error ? (
        <Fail error={guide.error} retry={() => void guide.refetch()} />
      ) : guide.data ? (
        <>
          <h3 className={header}>{guide.data.title}</h3>
          <div className="whitespace-pre-wrap break-words text-body leading-relaxed">
            {guide.data.content}
          </div>
        </>
      ) : (
        <Spinner />
      )}
    </div>
  );
}
export function OfficialSkills() {
  const space = selectedSpaceId() ?? "";
  const [query, setQuery] = useState(""),
    [category, setCategory] = useState(""),
    [selected, select] = useState<TorchSkillSummary | null>(null),
    [guide, openGuide] = useState(false);
  const user=useQueryUserId();
  const list = useQuery({
    queryKey: ["torch-skills", user, space, "list"],
    queryFn: ({ signal }) => request<TorchSkillCatalog>(space, "", signal),
    retry: false,
    gcTime: 0,
  });
  if (guide) return <LibraryGuide space={space} back={() => openGuide(false)} />;
  if (selected)
    return (
      <Detail
        key={selected.id + selected.version}
        space={space}
        selected={selected}
        back={() => select(null)}
        onRefresh={() => list.refetch()}
      />
    );
  const search = query.trim().toLowerCase();
  // The server orders versions newest first within each skill.
  const latest = new Map<string, TorchSkillSummary>();
  for (const item of list.data?.items ?? []) if (!latest.has(item.id)) latest.set(item.id, item);
  const legacy = latest.get("SK-305");
  const shown = [...latest.values()].filter(
    (s) =>
      s !== legacy && (!category || s.category === category) &&
      (!search ||
        [s.name, s.description, s.id, s.slug, categories[s.category]]
          .join(" ")
          .toLowerCase()
          .includes(search)),
  );
  const icons = {
    common: BookOpen,
    enterprise_workflow: ListChecks,
    dynamic_organization: BriefcaseBusiness,
    software_development: GitBranch,
  };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={header}>
          炬灵官方技能
          {list.data && (
            <span className="ms-2 text-body-sm text-muted-foreground">{latest.size - (legacy ? 1 : 0)} 项</span>
          )}
        </h3>
        <Button variant="ghost" size="sm" onClick={() => openGuide(true)}>
          <FileText />
          技能开发与进化
        </Button>
      </div>
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute start-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          className="ps-9"
          aria-label="搜索官方技能"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索名称、用途或技能编号"
        />
      </div>
      <div className="flex flex-wrap gap-1.5" aria-label="技能领域">
        {Object.entries({"": "全部", ...categories}).map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={category === key ? "secondary" : "ghost"}
            aria-pressed={category === key}
            onClick={() => setCategory(key)}
          >
            {label}
          </Button>
        ))}
      </div>
      {list.error ? (
        <Fail error={list.error} retry={() => void list.refetch()} />
      ) : list.isPending ? (
        <Spinner />
      ) : (
        <div
          className="grid grid-cols-1 gap-1 md:grid-cols-2"
          data-testid="torchling-official-list"
        >
          {shown.map((s) => {
            const Icon = icons[s.category as keyof typeof icons] ?? BookOpen;
            return (
              <button key={s.id} type="button" className={row} onClick={() => select(s)}>
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted">
                  <Icon className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-medium">{s.name}</span>
                  <span className="mt-0.5 block text-body-sm text-muted-foreground">
                    {s.description}
                  </span>
                  <span className="mt-1 block text-caption text-muted-foreground">
                    {s.id} · v{s.version} · {s.active ? "企业已启用" : states[s.state]}
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </button>
            );
          })}
          {!shown.length && (
            <p className={muted} role="status">
              没有符合条件的官方技能。
            </p>
          )}
        </div>
      )}
      {legacy && (!category || legacy.category === category) &&
        (!search || [legacy.id, legacy.slug, legacy.name, legacy.description].join(" ").toLowerCase().includes(search)) && (
        <details className="border-t border-border pt-3" open={search ? true : undefined}>
          <summary className="cursor-pointer py-2 font-medium">历史兼容技能</summary>
          <button type="button" className={row} onClick={() => select(legacy)}>{legacy.name} · {legacy.id}</button>
        </details>
      )}
      {!category && !query && (
        <details className="border-t border-border pt-3">
          <summary className="cursor-pointer py-2 font-medium">Rakazo 上游内置技能</summary>
          <AgentSkills sourceFilter="builtin" />
        </details>
      )}
    </div>
  );
}
function Detail({
  space,
  selected,
  back,
  onRefresh,
}: {
  space: string;
  selected: TorchSkillSummary;
  back: () => void;
  onRefresh: () => Promise<unknown>;
}) {
  const [version, setVersion] = useState(selected.version),
    [section, setSection] = useState("介绍");
  const user=useQueryUserId();
  const detail = useQuery({
    queryKey: ["torch-skills", user, space, "details", selected.id, version],
    queryFn: ({ signal }) =>
      request<TorchSkillDetail>(
        space,
        "?" + new URLSearchParams({ id: selected.id, version }),
        signal,
      ),
    retry: false,
    gcTime: 0,
  });
  const cache = useQueryClient(),
    queries = useSpaceQueries();
  const catalog = cache.getQueryData<TorchSkillCatalog>(["torch-skills", user, space, "list"]);
  const versions = catalog?.items.filter((s) => s.id === selected.id) ?? [selected];
  async function changed() {
    await Promise.all([
      detail.refetch(),
      onRefresh(),
      cache.invalidateQueries({ queryKey: queries.agentSkills.key() }),
    ]);
  }
  const d = detail.data;
  return (
    <div className="space-y-4">
      <Back onClick={back} />
      {detail.error ? (
        <Fail error={detail.error} retry={() => void detail.refetch()} />
      ) : !d ? (
        <Spinner />
      ) : (
        <>
          <div>
            <h3 className="text-heading2 font-semibold">{d.item.name}</h3>
            <p className="mt-1 text-body text-muted-foreground">{d.item.description}</p>
            <p className="mt-2 text-caption text-muted-foreground">
              {d.item.id} · {categories[d.item.category]} · 炬灵官方 · 源包{" "}
              {d.item.manifest.metadata.status}
            </p>
          </div>
          {versions.length > 1 && (
            <label>
              版本{" "}
              <select value={version} onChange={(e) => setVersion(e.target.value)}>
                {versions.map((v) => (
                  <option key={v.version}>{v.version}</option>
                ))}
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-1 border-b border-border pb-2">
            {["介绍", "包文件", "岗位配置", "测试与审核"].map((v) => (
              <Button
                variant={section === v ? "secondary" : "ghost"}
                size="sm"
                aria-pressed={section === v}
                key={v}
                onClick={() => setSection(v)}
              >
                {v}
              </Button>
            ))}
          </div>
          {section === "介绍" ? (
            <Overview p={d.item} active={d.activeVersion} />
          ) : section === "包文件" ? (
            <Files key={d.item.digest} files={d.item.files} />
          ) : section === "岗位配置" ? (
            <RoleBindings space={space} id={d.item.id} version={d.item.version} digest={d.item.digest} active={d.activeVersion===d.item.version} admin={d.canReview}/>
          ) : (
            <Engineering key={d.item.digest} d={d} space={space} changed={changed} />
          )}
        </>
      )}
    </div>
  );
}
function Overview({ p, active }: { p: TorchSkillPackage; active: string | null }) {
  const m = p.manifest;
  const entries = [
    ["使用时机", m.activation.triggers.join("、")],
    ["适用岗位", m.applicability.roles.join("、")],
    [
      "使用方式",
      m.activation.mode === "mandatory"
        ? "匹配已生效的规范和岗位时必需"
        : "在授权范围内由模型按任务选择",
    ],
    ["所需输入", m.execution.inputs.required.join("、")],
    ["交付内容", m.execution.outputs.join("、")],
    ["必需工具", m.tool_requirements.required.join("、") || "无"],
    ["建议工具", m.tool_requirements.suggested.join("、") || "无"],
    ["来源", p.sourcePath],
    ["维护方", m.metadata.maintainer],
    ["包版本", "v" + p.version],
    ["企业可用版本", active ? "v" + active : "尚未准用"],
    ["内容指纹", p.digest],
  ];
  return (
    <dl className="divide-y divide-border">
      {entries.map(([name, value]) => (
        <div key={name} className="grid gap-1 py-2.5 sm:grid-cols-[7rem_minmax(0,1fr)]">
          <dt className={muted}>{name}</dt>
          <dd className="break-words text-body [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
function Files({ files }: { files: Record<string, string> }) {
  const [selected, setSelected] = useState("SKILL.md");
  return (
    <div className="space-y-3">
      <label className="flex flex-wrap items-center gap-2 text-body">
        查看原文件
        <select
          aria-label="选择包文件"
          className="min-w-0 max-w-full rounded-lg border border-border bg-background px-2 py-1"
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
        >
          {Object.keys(files).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <pre className="whitespace-pre-wrap break-words rounded-xl bg-muted p-4 text-body-sm leading-relaxed [overflow-wrap:anywhere]">
        {files[selected]}
      </pre>
    </div>
  );
}
function Engineering({
  d,
  space,
  changed,
}: {
  d: TorchSkillDetail;
  space: string;
  changed: () => Promise<void>;
}) {
  const p = d.item,
    last = d.history.find((e) => ["submitted", "approved", "rejected"].includes(e.action)),
    state = last?.action ?? "draft";
  const [current, setCurrent] = useState(p.cases[0]?.id ?? ""),
    [note, setNote] = useState(""),
    [result, setResult] = useState("pass"),
    [license, setLicense] = useState(""),
    [safety, setSafety] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const tc = p.cases.find((v) => v.id === current);
  const rejected = d.history.find((e) => e.action === "rejected");
  const latest = (id: string) => d.history.find((e) => e.action === "tested" && e.caseId === id && (!rejected || e.seq > rejected.seq));
  const trial=d.trials?.find(r=>r.caseId===current);
  const passed = p.cases.filter((c) => latest(c.id)?.result === "pass" && latest(c.id)?.verifiedOutput).length;
  const blocked = p.findings.some((f) => f.level === "block");
  const ready = passed > 0 && passed === p.cases.length && !blocked;
  async function act(action: string, extra: Record<string, string> = {}) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      await request(space, "", undefined, {
        id: p.id,
        version: p.version,
        digest: p.digest,
        revision: d.revision,
        action,
        ...extra,
      });
      await changed();
      setMessage(action==="run_case"?"用例已提交，运行后可刷新结果":"已保存");
      setNote("");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "提交失败");
      await changed().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  const editable = state === "draft" || state === "rejected";
  return (
    <div className="space-y-5">
      <section>
        <h4 className={header}>发布检查</h4>
        <p className={muted}>
          包结构及用例索引已校验。行为测试通过 {passed} / {p.cases.length}。企业审核状态为
          {states[state]}。
        </p>
        {p.findings.map((f) => (
          <p key={f.code} className="mt-2 text-body-sm">
            <strong>{f.level === "block" ? "阻止送审" : "待复核"}</strong> · {f.text}
          </p>
        ))}
      </section>
      <section className="space-y-2">
        <h4 className={header}>隔离测试</h4>
        <select
          aria-label="测试用例"
          className="w-full truncate rounded-lg border border-border bg-background p-2"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        >
          {p.cases.map((c) => (
            <option key={c.id} value={c.id}>
              {c.id} · {c.title}
            </option>
          ))}
        </select>
        {tc && (
          <>
            <p className="text-body">{tc.input}</p>
            <ul className="ms-5 list-disc text-body-sm text-muted-foreground">
              {tc.expected.map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
            <p className={muted}>
              {latest(tc.id)
                ? latest(tc.id)?.result === "pass"
                  ? latest(tc.id)?.verifiedOutput ? "最近实测通过" : "历史登记通过，测试输出待核验"
                  : "最近实测未通过"
                : "尚无该用例的实测记录"}
            </p>
          </>
        )}
        {editable && tc && d.privateSpace && <div className="space-y-2"><Button size="sm" variant="outline" disabled={busy||blocked||trial?.state==="queued"||trial?.state==="running"} onClick={()=>void act("run_case",{caseId:current,requestId:crypto.randomUUID()})}>用企业模型运行此用例</Button>{trial && <><Button size="sm" variant="ghost" onClick={()=>void changed()}>刷新结果</Button><p>运行 {trial.id} · {({queued:"排队中",running:"运行中",ready:"待人工判定",failed:"未完成"})[trial.state]} · {trial.model}</p>{trial.output && <details><summary>实际输出</summary><pre className="whitespace-pre-wrap">{trial.output}</pre></details>}</>}</div>}
        {editable && (
          <label className="flex items-center gap-2 text-body-sm">
            实测结论
            <select
              className="rounded-lg border border-border bg-background p-1"
              value={result}
              onChange={(e) => setResult(e.target.value)}
            >
              <option value="pass">通过</option>
              <option value="fail">未通过</option>
            </select>
          </label>
        )}
      </section>
      {(editable || d.canReview) && (
        <label className="block space-y-1 text-body">
          <span>测试证据或处理意见</span>
          <Textarea
            aria-label="测试证据或处理意见"
            value={note}
            maxLength={4000}
            onChange={(e) => setNote(e.target.value)}
            placeholder="记录测试环境、实际输出与预期的差异，或本次处理的理由。"
          />
        </label>
      )}
      {d.canReview && state === "submitted" && (
        <div className="space-y-2">
          <Input
            aria-label="内部使用依据"
            placeholder="内部使用授权或许可证依据"
            value={license}
            onChange={(e) => setLicense(e.target.value)}
          />
          <Input
            aria-label="安全与兼容性验证"
            placeholder="安全评审和模型兼容性验证记录"
            value={safety}
            onChange={(e) => setSafety(e.target.value)}
          />
        </div>
      )}
      {d.canReview && state === "approved" && (
        <p className={muted}>切换或停用生效版本后，使用者需要重新启用可用版本。</p>
      )}
      <div className="flex flex-wrap gap-2">
        {editable && (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !note.trim() || !tc || (result==="pass" && trial?.state!=="ready")}
              onClick={() => void act("tested", { caseId: current, result, note, ...(trial?.state==="ready"?{runId:trial.id}:{}) })}
            >
              登记实测结果
            </Button>
            <Button
              size="sm"
              disabled={busy || !note.trim() || !ready}
              onClick={() => void act("submitted", { note })}
            >
              提交企业审核
            </Button>
          </>
        )}
        {d.canReview && state === "submitted" && (
          <>
            <Button
              size="sm"
              disabled={busy || !ready || ![note, license, safety].every((v) => v.trim())}
              onClick={() =>
                void act("approved", { note, licenseBasis: license, safetyEvidence: safety })
              }
            >
              批准企业使用
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !note.trim()}
              onClick={() => void act("rejected", { note })}
            >
              退回修改
            </Button>
          </>
        )}
        {state === "approved" && d.canReview && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !note.trim() || (d.activeVersion !== p.version && !ready)}
            onClick={() =>
              void act(d.activeVersion === p.version ? "disabled" : "activated", { note })
            }
          >
            {d.activeVersion === p.version ? "停用企业版本" : "切换到此版本"}
          </Button>
        )}
        {d.privateSpace && d.activeVersion === p.version && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() => void act(d.installed ? "removed" : "installed")}
          >
            {d.installed ? "从我的工作台停用" : "在我的私人工作台启用"}
          </Button>
        )}
      </div>
      {message && (
        <p role="status" className="text-body-sm">
          {message}
        </p>
      )}
      <section>
        <h4 className={header}>我的 Bot 加载记录</h4>
        {d.loads.length ? (
          d.loads.map((l, index) => (
            <p key={l.run + l.createdAt + index} className={muted}>
              {l.outcome === "loaded" ? "已读取技能" : "参考文件不存在"} · Bot {l.bot} · 运行{" "}
              {l.run}
            </p>
          ))
        ) : (
          <p className={muted}>当前工作台尚无 Bot 读取此版本的记录。</p>
        )}
      </section>
      <section className="space-y-2">
        <h4 className={header}>变更记录</h4>
        {d.history.length ? (
          d.history.map((e) => (
            <div key={e.seq} className="border-t border-border py-2 text-body-sm">
              <strong>{events[e.action]}</strong> · {e.actor} ·{" "}
              {new Date(e.createdAt).toLocaleString("zh-CN", {
                timeZone: "Asia/Shanghai",
                hour12: false,
              })}
              {e.runId && <p className="break-all">测试运行 {e.runId} · 输出 SHA-256 {e.outputHash}</p>}
              {e.action==="tested" && e.result==="pass" && !e.verifiedOutput && <p>缺少可核验的测试输出</p>}
              {e.caseId ? " · " + e.caseId + " · " + (e.result === "pass" ? "通过" : "未通过") : ""}
              <p className="whitespace-pre-wrap break-words text-muted-foreground">{e.note}</p>
            </div>
          ))
        ) : (
          <p className={muted}>此版本尚无测试或审核记录。</p>
        )}
      </section>
    </div>
  );
}
