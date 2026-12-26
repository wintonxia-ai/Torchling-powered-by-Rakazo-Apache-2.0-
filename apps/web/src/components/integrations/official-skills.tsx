import type {
  SkillBusinessTag,
  TorchSkillCatalog,
  TorchSkillDetail,
  TorchSkillPackage,
  TorchSkillSummary,
} from "@rakazo/contracts";
import {
  classifySkillDisplay,
  ENTERPRISE_BUSINESS_TAGS,
  OFFICIAL_BUSINESS_TAGS,
  SKILL_DISPLAY_SEED,
  skillBusinessTagLabel,
} from "@rakazo/contracts";
import {
  Badge,
  Button,
  Card,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Empty,
  EmptyDescription,
  EmptyTitle,
  Input,
  OptionSelect,
  SectionHeading,
  Spinner,
  Textarea,
  toast,
} from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import type { UseQueryResult } from "@tanstack/react-query";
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
import type { ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import { selectedSpaceId } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { AgentSkills } from "../../pages/space/KnowledgeSection";
import { SkillGuide } from "../../stage-a/live/Experience";
import { Notice } from "../Notice";
import { TorchlingModal } from "../TorchlingModal";
import { RoleBindings } from "./skill-role-bindings";

const url = "/api/v1/torchling/skill-center";
type SkillLane = "official" | "enterprise";
function laneTitle(lane: SkillLane) {
  return lane === "enterprise" ? "企业技能" : "官方技能";
}
function laneTags(lane: SkillLane) {
  return lane === "enterprise" ? ENTERPRISE_BUSINESS_TAGS : OFFICIAL_BUSINESS_TAGS;
}
function skillClass(item: { id: string; slug?: string; name?: string; category?: string }) {
  return classifySkillDisplay({
    id: item.id,
    slug: item.slug,
    name: item.name,
    category: item.category,
    source: "builtin",
  });
}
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
  "torch-card-elevated flex w-full min-w-0 items-start gap-3 p-4 text-start hover:border-tone-jade/40 hover:bg-accent motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const muted = "text-body-sm text-muted-foreground";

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
  const value = await response.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) throw Error("技能中心暂时无法连接");
    throw error;
  });
  if (!response.ok || !value) throw new Error(value?.error ?? "技能中心暂时无法连接");
  return value;
}
function Fail({ error, retry }: { error: Error | null; retry: () => void }) {
  return (
    <Notice tone="error">
      {error?.message ?? "载入失败"}
      <Button variant="outline" size="sm" onClick={retry}>
        重试
      </Button>
    </Notice>
  );
}
function Back({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick} disabled={disabled}>
      <ArrowLeft />
      返回技能目录
    </Button>
  );
}
function Fold({
  title,
  children,
  expanded = false,
}: {
  title: string;
  children: ReactNode;
  expanded?: boolean;
}) {
  return (
    <Collapsible defaultOpen={expanded} className="torch-card-elevated">
      <CollapsibleTrigger className="group flex w-full items-center justify-between rounded-xl p-4 text-start text-body font-medium focus-visible:outline-tone-jade">
        {title}
        <ChevronRight className="size-4 text-tone-jade group-aria-expanded:rotate-90 motion-safe:transition-transform" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="border-t p-4">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
function LibraryGuide({ space, back }: { space: string; back: () => void }) {
  const user = useQueryUserId();
  const guide = useQuery({
    queryKey: ["torch-skills", user, space, "guide"],
    queryFn: ({ signal }) => request<{ title: string; content: string }>(space, "?guide=1", signal),
    gcTime: 0,
    retry: false,
  });
  return (
    <div className="space-y-4">
      <Back onClick={back} />
      <Card className="mx-auto max-w-3xl gap-3 p-5 text-body leading-relaxed">
        <SectionHeading variant="heading">技能开发与进化</SectionHeading>
        <Badge variant="jade">官方指南</Badge>
        <ol className="list-decimal space-y-3 ps-5">
          <li>
            在官方技能中选择技能和版本，阅读适用场景、依赖与包文件，核对岗位需要的输入和输出。
          </li>
          <li>
            进入测试与审核，选用不含敏感数据的样例。提交一次后用刷新结果查看进度，逐项核对输出并登记证据。
          </li>
          <li>测试合格后按权限提交审核。管理员准用并切换生效版本后，再在私人工作台启用。</li>
        </ol>
        <p className={muted}>以下为当前空间发布的补充文档。加载失败时仍可阅读上面的步骤。</p>
        {guide.error ? (
          <Fail error={guide.error} retry={() => void guide.refetch()} />
        ) : guide.data ? (
          <>
            {guide.data.title !== "技能开发与进化" && (
              <SectionHeading>{guide.data.title}</SectionHeading>
            )}
            <div className="space-y-5 wrap-anywhere text-body leading-relaxed">
              {guide.data.content.split(/(?=^## )/m).map((block) => {
                const [heading, ...lines] = block.split("\n");
                return heading?.startsWith("## ") ? (
                  <section key={block} className="space-y-2">
                    <SectionHeading className="text-tone-jade">{heading.slice(3)}</SectionHeading>
                    <p className="whitespace-pre-line">{lines.join("\n").trim()}</p>
                  </section>
                ) : (
                  <p key={block} className="whitespace-pre-line">
                    {block.trim()}
                  </p>
                );
              })}
            </div>
          </>
        ) : (
          <Spinner />
        )}
      </Card>
    </div>
  );
}
const catalogKey = (user: string | null, space: string) => ["torch-skills", user, space, "list"];

export function OfficialSkills({
  defaultExpandBuiltins = false,
  lane = "official",
}: {
  defaultExpandBuiltins?: boolean;
  lane?: SkillLane;
}) {
  void defaultExpandBuiltins;
  const space = selectedSpaceId() ?? "";
  const [query, setQuery] = useState(""),
    [category, setCategory] = useState(""),
    [selected, select] = useState<TorchSkillSummary | null>(null),
    [guide, openGuide] = useState(false),
    [agentState, setAgentState] = useState({ count: 0, loading: true });
  const onAgentStatus = useCallback((state: { count: number; loading: boolean }) => {
    setAgentState((previous) =>
      previous.count === state.count && previous.loading === state.loading ? previous : state,
    );
  }, []);
  const user = useQueryUserId();
  const list = useQuery({
    queryKey: catalogKey(user, space),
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
        list={list}
        lane={lane}
      />
    );
  const search = query.trim().toLowerCase();
  // The server orders versions newest first within each skill.
  const latest = new Map<string, TorchSkillSummary>();
  for (const item of list.data?.items ?? []) if (!latest.has(item.id)) latest.set(item.id, item);
  const shown = [...latest.values()].filter((s) => {
    const classified = skillClass(s);
    return (
      classified.lane === lane &&
      (!category || classified.tag === category) &&
      (!search ||
        [s.name, s.description, s.id, s.slug, classified.tagLabel, classified.badge]
          .join(" ")
          .toLowerCase()
          .includes(search))
    );
  });
  const listedIds = new Set(shown.map((item) => item.id));
  const seed = SKILL_DISPLAY_SEED.filter((item) => {
    const classified = classifySkillDisplay(item);
    return (
      classified.lane === lane &&
      !listedIds.has(item.id) &&
      (!category || classified.tag === category) &&
      (!search ||
        [item.name, item.description, item.id, item.slug, classified.tagLabel, classified.badge]
          .join(" ")
          .toLowerCase()
          .includes(search))
    );
  });
  const icons = {
    common: BookOpen,
    enterprise_workflow: ListChecks,
    dynamic_organization: BriefcaseBusiness,
    software_development: GitBranch,
  };
  const title = laneTitle(lane);
  const tags = laneTags(lane);
  const count = shown.length + seed.length + agentState.count;
  const catalogLoading = list.isPending;
  const showEmpty =
    shown.length + seed.length + agentState.count === 0 &&
    !catalogLoading &&
    !agentState.loading &&
    !list.error;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading>
          {title}
          {list.data && (
            <span
              className="ms-2 text-body-sm text-muted-foreground"
              data-testid="skill-lane-count"
            >
              {count} 项
            </span>
          )}
        </SectionHeading>
        <Button variant="ghost" size="sm" onClick={() => openGuide(true)}>
          <FileText />
          技能开发与进化
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-md flex-auto">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute start-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            className="rounded-full bg-card ps-9"
            aria-label={`搜索${title}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索名称、用途或技能编号"
          />
        </div>
        <fieldset className="flex flex-wrap gap-1.5" aria-label="技能领域">
          {[
            ["", "全部"] as const,
            ...tags.map((tag) => [tag, skillBusinessTagLabel(tag)] as const),
          ].map(([key, label]) => (
            <Button
              key={key}
              className="rounded-full aria-pressed:bg-accent aria-pressed:text-tone-jade aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-tone-jade/25"
              size="sm"
              variant={category === key ? "secondary" : "ghost"}
              aria-pressed={category === key}
              onClick={() => setCategory(key)}
            >
              {label}
            </Button>
          ))}
        </fieldset>
      </div>
      {list.error ? (
        <Fail error={list.error} retry={() => void list.refetch()} />
      ) : list.isPending ? (
        <Spinner />
      ) : (
        <div
          className="flex flex-wrap items-stretch gap-3 [&>*]:min-w-0 [&>*]:grow [&>*]:basis-96"
          data-testid="torchling-official-list"
        >
          {shown.map((s) => {
            const Icon = icons[s.category as keyof typeof icons] ?? BookOpen;
            const classified = skillClass(s);
            return (
              <button key={s.id} type="button" className={row} onClick={() => select(s)}>
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-tone-jade/10 text-tone-jade">
                  <Icon className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-medium">{s.name}</span>
                  <span className="mt-0.5 block text-body-sm text-muted-foreground">
                    {s.description}
                  </span>
                  <span className="mt-1 block text-caption text-muted-foreground">
                    {s.id}
                    <span className="ms-2 text-muted-foreground">v{s.version}</span>
                    <Badge className="ms-2" variant="secondary">
                      {classified.badge}
                    </Badge>
                    <Badge
                      className="ms-2"
                      variant={s.active ? "jade" : s.state === "approved" ? "sky" : "secondary"}
                    >
                      {s.active ? "企业已启用" : states[s.state]}
                    </Badge>
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </button>
            );
          })}
          {seed.map((item) => (
            <article key={item.id} className={row}>
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-tone-jade/10 text-tone-jade">
                <BookOpen className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-body font-medium">{item.name}</span>
                <span className="mt-0.5 block text-body-sm text-muted-foreground">
                  {item.description}
                </span>
                <span className="mt-1 block text-caption text-muted-foreground">
                  {item.id}
                  <Badge className="ms-2" variant="secondary">
                    {classifySkillDisplay(item).badge}
                  </Badge>
                </span>
              </span>
            </article>
          ))}
          {showEmpty && (
            <Empty className="col-span-full" role="status">
              <EmptyTitle>
                {category || search ? `没有符合条件的${title}。` : `暂无${title}`}
              </EmptyTitle>
              <EmptyDescription>
                {category || search ? "请调整领域或搜索词。" : "可查看技能开发指南。"}
              </EmptyDescription>
            </Empty>
          )}
        </div>
      )}
      <AgentSkills
        displayLane={lane}
        displayTag={(category || "") as SkillBusinessTag | ""}
        search={query}
        hideEmpty
        onStatusChange={onAgentStatus}
      />
    </div>
  );
}
function refreshFailure(target: string, error: Error) {
  const label = `${target}刷新失败`;
  const reason = errorText(error, label);
  return reason === label ? `${label}。` : `${label}（${reason}）。`;
}
function Detail({
  space,
  selected,
  back,
  list,
  lane,
}: {
  space: string;
  selected: TorchSkillSummary;
  back: () => void;
  list: UseQueryResult<TorchSkillCatalog>;
  lane: SkillLane;
}) {
  const fieldId = useId();
  const [version, setVersion] = useState(selected.version),
    [section, setSection] = useState("介绍");
  const user = useQueryUserId();
  const detailKey = ["torch-skills", user, space, "details", selected.id, version];
  const detail = useQuery({
    queryKey: detailKey,
    queryFn: ({ signal }) =>
      request<TorchSkillDetail>(
        space,
        `?${new URLSearchParams({ id: selected.id, version })}`,
        signal,
      ),
    retry: false,
    gcTime: 0,
  });
  const cache = useQueryClient(),
    queries = useSpaceQueries();
  const versions = list.data?.items.filter((s) => s.id === selected.id) ?? [selected];
  const d = detail.data;
  // Keep the write locked across section changes and until both visible queries have settled.
  const stale = [detailKey, catalogKey(user, space), queries.agentSkills.key()];
  function refresh() {
    return Promise.all(stale.map((queryKey) => cache.invalidateQueries({ queryKey }))).catch(
      (error: unknown) => toast.error(errorText(error, "无法更新技能记录，请刷新重试。")),
    );
  }
  const [note, setNote] = useState("");
  const { run, pending, input, error, reset } = useSave({
    save: ({ action, extra }: { action: string; extra: Record<string, string> }) => {
      if (!d) throw Error("请先刷新技能详情");
      return request(space, "", undefined, {
        id: d.item.id,
        version: d.item.version,
        digest: d.item.digest,
        revision: d.revision,
        action,
        ...extra,
      });
    },
    stale,
    failed: "提交失败",
    onSaved(_, { action }) {
      setNote("");
      toast.success(action === "run_case" ? "用例已提交，运行后可刷新结果" : "已保存");
    },
    onFailed: refresh,
  });
  const refreshing = pending || detail.isFetching || list.isFetching;
  const failedRead = !!(detail.error || list.error);
  const busy = refreshing || failedRead;
  function act(action: string, extra: Record<string, string> = {}) {
    if (!busy) run({ action, extra });
  }
  return (
    <TorchlingModal
      title={`${laneTitle(lane)}详情`}
      size="lg"
      layout="reader"
      busy={pending}
      onClose={back}
    >
      <div className="space-y-4 p-4">
        {failedRead && d && (
          <Notice tone="error">
            {input &&
              !error &&
              !pending &&
              (input.action === "run_case" ? "用例已提交。" : "已保存。")}
            {detail.error && refreshFailure("详情", detail.error)}
            {list.error && refreshFailure("目录", list.error)}
            <Button
              size="sm"
              variant="outline"
              disabled={refreshing}
              onClick={() => void refresh()}
            >
              重试刷新
            </Button>
          </Notice>
        )}
        {detail.error && !d ? (
          <Fail error={detail.error} retry={() => void detail.refetch()} />
        ) : !d ? (
          <Spinner />
        ) : (
          <>
            <div>
              <SectionHeading variant="heading">{d.item.name}</SectionHeading>
              <p className="mt-1 text-body text-muted-foreground">{d.item.description}</p>
              <SkillGuide
                allowed={d.activeVersion === d.item.version}
                installed={Boolean(d.installed)}
                roles={d.item.manifest.applicability.roles}
                example={d.item.cases[0]}
              />
              <details>
                <summary>技术信息</summary>
                <p className="mt-2 text-caption text-muted-foreground">
                  {d.item.id}
                  <span className="ms-2 text-muted-foreground">{skillClass(d.item).tagLabel}</span>
                  <span className="ms-2 text-muted-foreground">{skillClass(d.item).badge}</span>
                  <span className="ms-2 text-muted-foreground">
                    源包 {d.item.manifest.metadata.status}
                  </span>
                </p>
              </details>
            </div>
            {versions.length > 1 && (
              <label htmlFor={`${fieldId}-version`}>
                版本{" "}
                <OptionSelect
                  id={`${fieldId}-version`}
                  aria-label="版本"
                  value={version}
                  disabled={pending}
                  onValueChange={(value) => {
                    reset();
                    setNote("");
                    setVersion(value);
                  }}
                  options={versions.map((v) => ({ value: v.version, label: v.version }))}
                  className="w-auto"
                />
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
              <RoleBindings
                space={space}
                id={d.item.id}
                version={d.item.version}
                digest={d.item.digest}
                active={d.activeVersion === d.item.version}
                admin={d.canReview}
              />
            ) : (
              <Engineering
                key={d.item.digest}
                d={d}
                act={act}
                busy={busy}
                refresh={refresh}
                note={note}
                setNote={setNote}
              />
            )}
          </>
        )}
      </div>
    </TorchlingModal>
  );
}
function Overview({ p, active }: { p: TorchSkillPackage; active: string | null }) {
  const m = p.manifest;
  const entries = [
    ["使用时机", m.activation.triggers.join("、")],
    [
      "使用方式",
      m.activation.mode === "mandatory"
        ? "匹配已生效的规范和岗位时必需"
        : "在授权范围内由模型按任务选择",
    ],
    ["岗位标识", m.applicability.roles.join("、")],
    ["所需输入", m.execution.inputs.required.join("、")],
    ["交付内容", m.execution.outputs.join("、")],
    ["必需工具", m.tool_requirements.required.join("、") || "无"],
    ["建议工具", m.tool_requirements.suggested.join("、") || "无"],
    ["来源", p.sourcePath],
    ["维护方", m.metadata.maintainer],
    ["包版本", `v${p.version}`],
    ["企业可用版本", active ? `v${active}` : "尚未准用"],
    ["内容指纹", p.digest],
  ];
  return (
    <>
      <dl className="torch-card-elevated divide-y divide-border px-5 py-2">
        {entries.slice(0, 2).map(([name, value]) => (
          <div key={name} className="grid gap-1 py-2.5 sm:grid-cols-[7rem_minmax(0,1fr)]">
            <dt className={muted}>{name}</dt>
            <dd className="break-words text-body [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>工具和版本信息</summary>
        {entries.slice(2).map(([k, v]) => (
          <p className="break-all" key={k}>
            {k}　{v}
          </p>
        ))}
      </details>
    </>
  );
}
function Files({ files }: { files: Record<string, string> }) {
  const fieldId = useId();
  const [selected, setSelected] = useState("SKILL.md");
  return (
    <div className="space-y-3">
      <label htmlFor={`${fieldId}-source`} className="flex flex-wrap items-center gap-2 text-body">
        查看原文件
        <OptionSelect
          id={`${fieldId}-source`}
          aria-label="选择包文件"
          value={selected}
          onValueChange={setSelected}
          options={Object.keys(files).map((value) => ({ value, label: value }))}
          className="w-auto min-w-0 max-w-full"
        />
      </label>
      <pre className="whitespace-pre-wrap break-words rounded-xl bg-muted p-4 text-body-sm leading-relaxed [overflow-wrap:anywhere]">
        {files[selected]}
      </pre>
    </div>
  );
}
function Engineering({
  d,
  act,
  busy,
  refresh,
  note,
  setNote,
}: {
  d: TorchSkillDetail;
  act: (action: string, extra?: Record<string, string>) => void;
  busy: boolean;
  refresh: () => void;
  note: string;
  setNote: (note: string) => void;
}) {
  const p = d.item,
    last = d.history.find((e) => ["submitted", "approved", "rejected"].includes(e.action)),
    state = last?.action ?? "draft";
  const fieldId = useId();
  const [current, setCurrent] = useState(p.cases[0]?.id ?? ""),
    [result, setResult] = useState("pass"),
    [license, setLicense] = useState(""),
    [safety, setSafety] = useState("");
  const tc = p.cases.find((v) => v.id === current);
  const rejected = d.history.find((e) => e.action === "rejected");
  const latest = (id: string) =>
    d.history.find(
      (e) => e.action === "tested" && e.caseId === id && (!rejected || e.seq > rejected.seq),
    );
  const trial = d.trials?.find((r) => r.caseId === current);
  const passed = p.cases.filter(
    (c) => latest(c.id)?.result === "pass" && latest(c.id)?.verifiedOutput,
  ).length;
  const blocked = p.findings.some((f) => f.level === "block");
  const ready = passed > 0 && passed === p.cases.length && !blocked;
  const editable = state === "draft" || state === "rejected";
  return (
    <div className="space-y-5">
      <section>
        <SectionHeading as="h4">发布检查</SectionHeading>
        <p className={muted}>
          包结构及用例索引已校验。行为测试通过 {passed} / {p.cases.length}。企业审核状态为
          {states[state]}。
        </p>
        {p.findings.map((f) => (
          <p key={f.code} className="mt-2 text-body-sm">
            <strong>{f.level === "block" ? "阻止送审" : "待复核"}</strong>
            <span className="ms-2 text-muted-foreground">{f.text}</span>
          </p>
        ))}
      </section>
      <section className="space-y-2">
        <SectionHeading as="h4">隔离测试</SectionHeading>
        <OptionSelect
          aria-label="测试用例"
          value={current}
          onValueChange={setCurrent}
          options={p.cases.map((c) => ({ value: c.id, label: `${c.title}（${c.id}）` }))}
        />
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
                  ? latest(tc.id)?.verifiedOutput
                    ? "最近实测通过"
                    : "历史登记通过，测试输出待核验"
                  : "最近实测未通过"
                : "尚无该用例的实测记录"}
            </p>
          </>
        )}
        {editable && tc && d.privateSpace && (
          <div className="space-y-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy || blocked || trial?.state === "queued" || trial?.state === "running"}
              onClick={() =>
                void act("run_case", { caseId: current, requestId: crypto.randomUUID() })
              }
            >
              用企业模型运行此用例
            </Button>
            {trial && (
              <>
                <Button size="sm" variant="ghost" disabled={busy} onClick={refresh}>
                  刷新结果
                </Button>
                <p>
                  运行 {trial.id}
                  <span className="ms-2">
                    {
                      {
                        queued: "排队中",
                        running: "运行中",
                        ready: "待人工判定",
                        failed: "未完成",
                      }[trial.state]
                    }
                  </span>
                  <span className="ms-2 text-muted-foreground">{trial.model}</span>
                </p>
                {trial.output && (
                  <Fold title="实际输出">
                    <pre className="whitespace-pre-wrap wrap-anywhere">{trial.output}</pre>
                  </Fold>
                )}
              </>
            )}
          </div>
        )}
        {editable && (
          <label htmlFor={`${fieldId}-verdict`} className="flex items-center gap-2 text-body-sm">
            实测结论
            <OptionSelect
              id={`${fieldId}-verdict`}
              aria-label="实测结论"
              value={result}
              onValueChange={setResult}
              options={[
                { value: "pass", label: "通过" },
                { value: "fail", label: "未通过" },
              ]}
              className="w-auto"
            />
          </label>
        )}
      </section>
      {(editable || d.canReview) && (
        <label htmlFor={`${fieldId}-evidence`} className="block space-y-1 text-body">
          <span>测试证据或处理意见</span>
          <Textarea
            id={`${fieldId}-evidence`}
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
              disabled={
                busy || !note.trim() || !tc || (result === "pass" && trial?.state !== "ready")
              }
              onClick={() =>
                void act("tested", {
                  caseId: current,
                  result,
                  note,
                  ...(trial?.state === "ready" ? { runId: trial.id } : {}),
                })
              }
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

      <section>
        <SectionHeading as="h4">我的 Bot 加载记录</SectionHeading>
        {d.loads.length ? (
          d.loads.map((l, index) => (
            <p key={l.run + l.createdAt + index} className={muted}>
              {l.outcome === "loaded" ? "已读取技能" : "参考文件不存在"}
              <span className="ms-2 text-muted-foreground">Bot {l.bot}</span>
              <span className="ms-2 text-muted-foreground">运行 {l.run}</span>
            </p>
          ))
        ) : (
          <Empty className={muted}>当前工作台尚无 Bot 读取此版本的记录。</Empty>
        )}
      </section>
      <section className="space-y-2">
        <SectionHeading as="h4">变更记录</SectionHeading>
        {d.history.length ? (
          <Table aria-label="技能进化记录">
            <TableHeader>
              <TableRow>
                {["变更", "操作人", "时间", "结果与证据"].map((label) => (
                  <TableHead key={label} scope="col">
                    {label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.history.map((e) => (
                <TableRow key={e.seq}>
                  <TableCell>{events[e.action]}</TableCell>
                  <TableCell>{e.actor}</TableCell>
                  <TableCell>
                    <time className="ms-2" dateTime={e.createdAt}>
                      {new Date(e.createdAt).toLocaleString("zh-CN", {
                        timeZone: "Asia/Shanghai",
                        hour12: false,
                      })}
                    </time>
                  </TableCell>
                  <TableCell className="min-w-48 max-w-md whitespace-normal">
                    {e.runId && (
                      <p className="break-all">
                        测试运行 {e.runId}
                        <span className="ms-2 text-muted-foreground">
                          输出 SHA-256 {e.outputHash}
                        </span>
                      </p>
                    )}
                    {e.action === "tested" && e.result === "pass" && !e.verifiedOutput && (
                      <p>缺少可核验的测试输出</p>
                    )}
                    {e.caseId && (
                      <span className="ms-2 text-muted-foreground">
                        {e.caseId} {e.result === "pass" ? "通过" : "未通过"}
                      </span>
                    )}
                    <p className="whitespace-pre-wrap break-words text-muted-foreground">
                      {e.note}
                    </p>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <Empty className={muted}>此版本尚无测试或审核记录。</Empty>
        )}
      </section>
    </div>
  );
}
