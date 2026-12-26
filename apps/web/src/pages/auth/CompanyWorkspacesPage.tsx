import { IDENTITY_CONFIRMATION_REQUIRED } from "@rakazo/contracts";
import {
  Badge,
  Button,
  buttonVariants,
  Empty,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  SectionHeading,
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
import { ChevronRight, KeyRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useIdentityConfirmation } from "../../components/account/ConfirmIdentityDialog";
import { TorchlingModal } from "../../components/TorchlingModal";
import { designatedBot, mainBotKey } from "../../lib/query/main-bot";
import { queryClient } from "../../lib/query/query";
import type { Directory } from "../../shell-v3/directory";
import { nativeManager } from "../../shell-v3/directory";
import { useServiceStatus } from "../../shell-v3/service-status";
import { MemberAvatar } from "../settings/MemberAvatar";
import type { Settings } from "../torchling/ledger/api";
import { defaults, useIntent } from "../torchling/ledger/api";
import {
  LedgerSettings,
  LedgerSnapshot,
  policyInput,
  settingsOf,
  validSettings,
} from "../torchling/ledger/LedgerSettings";

import type { QueueSummary } from "./AppointmentsPage";
import {
  AppointmentsPage,
  AppointmentWorkspace,
  endpoint as appointmentEndpoint,
  headers as appointmentHeaders,
  approvalError,
  RejectDialog,
} from "./AppointmentsPage";
import { useWorkspaceRoster, WorkspaceOverview } from "./WorkspaceOverview";
import type { Post } from "./WorkspacePostEditor";
import { choices, PostEditor, Recipients } from "./WorkspacePostEditor";

type Item = { id: string; name: string };
type ProjectView = {
  version: number;
  state: "archived" | "active";
  members: (Item & { period: string })[];
  tasks: number;
  approvals: number;
  blocked: number;
  bots: Item[];
  jobs: Item[];
  reminders: number;
};
type Space = Item & {
  lifecycle?: ProjectView;
  kind: "shared" | "private" | "project";
  manager: boolean;
  nativeManager?: boolean;
};
type Application = {
  id: string;
  kind: "bot" | "project";
  source: string;
  snapshot: {
    name: string;
    sourceName?: string;
    instructions?: string;
    description?: string;
    skills?: string;
    skillIds?: string[];
    ledger?: Partial<Settings>;
    guide?: { responsibilities: string; collaboration: string; example: string };
    brief?: string;
  };
  reason: string;
  decision_reason?: string | null;
  result_id?: string | null;
  ledgerAllowed?: boolean;
  postState?: { version: number; status: "active" | "suspended" | "revoked" } | null;
  state: "withdrawn" | "pending" | "approved" | "rejected";
  audience: string[];
  applicant: string;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
};
type Section = "workspaces" | "project" | "bot" | "directory" | "approvals";
type Catalog = {
  posts: Post[];
  uid: string;
  admin: boolean;
  evolutionEnabled?: boolean;
  canDecideBot?: boolean;

  spaces: Space[];
  projects: { id: string }[];
  bots: (Item & { skills: Item[]; isMain: boolean })[];
  people: (Item & { email?: string; image: string | null })[];
  publicBots: Item[];
  requests: Application[];
};
const url = "/api/v1/torchling/workspaces";
const publicApplications = "/w/org/appointments?scope=public&from=recommend";
const states = { withdrawn: "已撤回", pending: "待审批", approved: "已批准", rejected: "已拒绝" };

export function CompanyWorkspacesPage({
  embedded = false,
  section: controlled,
  managedPost,
  onSection,
  onAdmin,
}: {
  onAdmin?: (value: boolean) => void;
  embedded?: boolean;
  section?: Section;
  managedPost?: string;
  onSection?: (s: Section) => void;
} = {}) {
  const [tab, setTab] = useState<Section>("workspaces");
  const section = controlled ?? tab,
    navigate = onSection ?? setTab;
  const [data, setData] = useState<Catalog | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const { withIdentityConfirmation, identityDialog } = useIdentityConfirmation();
  const [manage, setManage] = useState<{ row: Application; action: "suspend" | "revoke" }>();
  const [revision, refreshQueues] = useState(0);
  const postIntent = useIntent();
  const [approvalList, setApprovalList] = useState<"pending" | "processed">("pending");
  const [bot, setBot] = useState(""),
    [brief, setBrief] = useState(""),
    [name, setName] = useState(""),
    [reason, setReason] = useState(""),
    [botReason, setBotReason] = useState("");
  const [recipients, setRecipients] = useState<string[] | null>(null),
    [priorId, setPriorId] = useState<string>(),
    [reject, setReject] = useState<Application | null>(null);
  const [guide, setGuide] = useState({ responsibilities: "", collaboration: "", example: "" });
  const [policy, setPolicy] = useState(defaults);
  const intent = useIntent();
  const [postName, setPostName] = useState("");
  const [history, setHistory] = useState(false);
  const roster = useWorkspaceRoster(data?.uid, managedPost ? "" : section);
  const serviceDirectory = useMemo<Directory>(
    () =>
      data
        ? {
            uid: data.uid,
            admin: data.admin,
            posts: data.posts,
            people: data.people,
            publicBots: data.publicBots ?? [],
            bots: data.bots,
            spaces: data.spaces,
          }
        : { uid: "", admin: false, posts: [], people: [], publicBots: [], bots: [], spaces: [] },
    [data],
  );
  const unresolvedSharedBotIds = useMemo(
    () =>
      section === "workspaces" && data
        ? (roster.spaces ?? [])
            .filter((s) => s.kind === "shared")
            .flatMap((s) => s.bots)
            .filter((b) => !b.status)
            .map((b) => b.id)
        : [],
    [section, data, roster.spaces],
  );
  const { states: serviceStates } = useServiceStatus(serviceDirectory, unresolvedSharedBotIds);
  const eligibleBots =
    roster.spaces?.find((s) => s.kind === "private")?.bots.filter((b) => b.eligible) ?? [];
  const selected = eligibleBots.some((b) => b.id === bot);
  const [audience, setAudience] = useState<string[]>([]),
    [additions, setAdditions] = useState<Record<string, string[]>>({});
  useEffect(() => {
    onAdmin?.(Boolean(data?.admin));
  }, [data?.admin, onAdmin]);
  const [approversAvailable, setApproversAvailable] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) throw Error("无法读取当前账号的空间");
    const catalog: Catalog = await r.json();
    const live = Boolean(r.headers.get("X-Torchling-Live"));
    catalog.evolutionEnabled = live && catalog.evolutionEnabled === true;
    setApproversAvailable(live);
    const queryKey = mainBotKey(catalog.uid);
    await queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData(queryKey, designatedBot(catalog));
    if (embedded) queryClient.setQueryData(["torchling", "directory", catalog.uid], catalog);
    setData(catalog);
  }, [embedded]);
  useEffect(() => {
    void load().catch((e) => setMessage(e.message));
  }, [load]);
  async function stopPost(row: Application, action: "suspend" | "revoke", reason: string) {
    if (busy || !data || !row.postState) return;
    setManage(undefined);
    setBusy(true);
    setMessage("");
    const command = { id: row.id, action, reason, version: row.postState.version };
    const nonce = postIntent([data.uid, command]);
    try {
      const ok = await withIdentityConfirmation(async () => {
        const result = await fetch(appointmentEndpoint, {
          method: "POST",
          headers: appointmentHeaders(data.spaces.find((s) => s.kind === "private")?.id ?? null),
          body: JSON.stringify({ ...command, nonce }),
        });
        const receipt = await result.json();
        if (result.status === 403 && receipt.code === "CONFIRM_IDENTITY_REQUIRED")
          throw Object.assign(Error("请验证本人身份"), { code: IDENTITY_CONFIRMATION_REQUIRED });
        if (!result.ok)
          throw Error(approvalError(receipt.code ?? receipt.error, "操作失败，请刷新后重试。"));
        return true;
      });
      if (!ok) return;
      postIntent.clear();
      refreshQueues((n) => n + 1);
      await load().then(
        () => setMessage(action === "suspend" ? "公共岗位已暂停。" : "公共岗位已撤权。"),
        () => setMessage("操作已受理，请刷新核对岗位状态。"),
      );
    } catch (e) {
      setMessage(
        e instanceof Error && !(e instanceof TypeError) ? e.message : "操作失败，请刷新后重试。",
      );
    } finally {
      setBusy(false);
    }
  }
  async function send(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      setMessage("");
      const r = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(body.action === "bot" ? { "Idempotency-Key": intent([data?.uid, body]) } : {}),
        },
        body: JSON.stringify(body),
      });
      const out = await r.json();
      if (!r.ok)
        throw Error(
          r.status === 409 && out.error
            ? out.error
            : approvalError(out.code, out.error || "操作失败"),
        );
      const refreshed = await load().then(
        () => true,
        () => false,
      );
      if (body.action === "decide") refreshQueues((n) => n + 1);
      if (body.action === "bot" || body.action === "project") {
        if (body.action === "bot") {
          intent.clear();
          setBot("");
          setPolicy(defaults);
          setRecipients(null);
          setPriorId(undefined);
          setBotReason("");
          setGuide({ responsibilities: "", collaboration: "", example: "" });
          setBrief("");
          setPostName("");
        } else {
          setName("");
          setReason("");
          setAudience([]);
        }
        setApprovalList("pending");
        navigate(data?.admin && (!embedded || approving) ? "approvals" : "workspaces");
        setMessage(data?.admin ? "申请已提交，等待审批。" : "申请已提交，可在申请记录中查看进度。");
      } else {
        setAdditions({});
        roster.retry();
        if (body.action === "withdraw") setMessage("已撤回申请。");
        else if (body.action === "decide")
          setMessage(
            body.approve ? "已批准申请，可在已处理中查看。" : "已拒绝申请，可在已处理中查看。",
          );
        else if (body.action === "pushMainBot") setMessage("已送达对方的主 Bot");
        else toast.success("已保存");
      }
      if (!refreshed) setMessage("操作已受理，列表刷新失败，请重新读取后核对结果。");
      return true;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "操作失败");
      return false;
    } finally {
      setBusy(false);
    }
  }
  const approving = section === "approvals" && data?.admin === true;
  const [requestType, setRequestType] = useState<"all" | Application["kind"]>("all");
  const requests =
    data?.requests.filter((r) =>
      approving
        ? (r.state === "pending") === (approvalList === "pending") &&
          (requestType === "all" || r.kind === requestType)
        : r.applicant === data.uid,
    ) ?? [];
  const [summaries, setSummaries] = useState<Record<string, QueueSummary | null>>({});
  const updateSummary = useCallback((space: string, summary: QueueSummary | null) => {
    setSummaries((current) => ({ ...current, [space]: summary }));
  }, []);
  const shared =
    requestType !== "project" ? (data?.spaces.filter((s) => s.kind === "shared") ?? []) : [];
  const hideOrdinary =
    approving && shared.length > 0 && approvalList === "pending" && !requests.length;
  const queues = shared.map((s) => summaries[s.id]);
  const partial = queues.some((q) => !q || q.more || q.failed);
  const appointments = queues.reduce((n, q) => n + (q?.pending ?? 0), 0);
  const expired = queues.reduce((n, q) => n + (q?.expired ?? 0), 0);
  const people = data?.people.filter((p) => p.id !== data.uid) ?? [];
  const target = data?.spaces.find((s) => s.kind === "shared")?.id;
  const [mandateError, setMandateError] = useState("");
  const [attempt, retry] = useState(0);
  const [mandate, setMandate] = useState<{ uid: string; space: string; approverIds: string[] }>();
  const checkApprovers = approversAvailable && data?.admin === true && recipients !== null;
  useEffect(() => {
    const uid = data?.uid;
    setMandate(undefined);
    setMandateError("");
    if (!checkApprovers || !uid || section !== "bot" || !target) return;
    const ac = new AbortController();
    void fetch("/api/v1/torchling/stage-a/approvers", {
      cache: "no-store",
      credentials: "same-origin",
      headers: { "x-rakazo-space-id": target },
      redirect: "error",
      signal: ac.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          if (!ac.signal.aborted)
            setMandateError(
              response.status === 403 ? "当前账号无权查看审批人。" : "审批人查询失败，请重试。",
            );
          return;
        }
        const facts = await response.json();
        if (
          !ac.signal.aborted &&
          facts?.uid === uid &&
          Array.isArray(facts.approverIds) &&
          facts.approverIds.every((id: unknown) => typeof id === "string")
        ) {
          setMandate({ uid, space: target, approverIds: facts.approverIds });
          setRecipients((current) =>
            current?.length === 0
              ? data.people
                  .filter((p) => p.id !== uid && facts.approverIds.includes(p.id))
                  .map((p) => p.id)
              : current,
          );
        } else if (!ac.signal.aborted) setMandateError("审批人信息未能核实，请重试。");
      })
      .catch(() => {
        if (!ac.signal.aborted) setMandateError("网络连接异常，未能读取审批人。");
      });
    return () => ac.abort();
  }, [checkApprovers, data, section, target, attempt]);
  const verified =
    mandate && mandate.uid === data?.uid && mandate.space === target
      ? mandate.approverIds
      : undefined;
  const eligible = people.filter((p) => verified?.includes(p.id));
  const marked = people.map((p) =>
    eligible.includes(p) ? { ...p, name: `${p.name}（可审批）` } : p,
  );
  function renderPost(data: Catalog, p: Post) {
    return (
      <article key={p.id} className="border-b py-3 last:border-0">
        <strong>{p.name}</strong>
        <p className="text-body-sm text-muted-foreground">
          负责人 {p.owner} <span>{p.people} 位同事交流</span> <span>{p.turns} 条提问</span>{" "}
          <span>{p.failed} 次失败</span>
          {p.latest && ` 最近交流 ${new Date(p.latest).toLocaleString()}`}
        </p>
        {p.inactive && (
          <Badge variant="secondary">
            {p.inactive === "retired" ? "已卸任" : "已停用"}　仅保留历史记录
          </Badge>
        )}
        {!p.inactive && p.selected && (
          <p className="text-body-sm font-medium">已入选团队分工候选</p>
        )}
        {data.admin && !p.inactive && (
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            disabled={busy}
            onClick={() => void send({ action: "selectPost", bot: p.id, selected: !p.selected })}
          >
            {p.selected ? "移出候选" : "列为分工候选"}
          </Button>
        )}
        {p.applicant === data.uid && (
          <PostEditor
            key={`${p.id}:${p.revision}`}
            post={p}
            people={people}
            busy={busy}
            send={send}
          />
        )}
      </article>
    );
  }
  if (managedPost) {
    const post = data?.posts.find(
      (row) => row.id === managedPost && (data.admin || row.applicant === data.uid),
    );
    return (
      <section className="space-y-3">
        {message && <p role="status">{message}</p>}
        {data && post ? (
          renderPost(data, post)
        ) : (
          <p>{data ? "当前无权办理此岗位。" : "正在核对岗位权限…"}</p>
        )}
      </section>
    );
  }
  return (
    <div
      className={
        embedded
          ? "min-w-0 space-y-5 [&_section]:min-w-0 [&_section]:rounded-2xl [&_section]:border [&_section]:bg-card [&_section]:p-4 [&_section]:shadow-sm sm:[&_section]:p-5"
          : "mx-auto max-w-6xl space-y-7 px-5 py-8"
      }
    >
      {!embedded && (
        <>
          <Link to="/app" className="underline">
            返回工作台
          </Link>
          <SectionHeading>协作管理</SectionHeading>
          <nav className="flex gap-2">
            {(["workspaces", "project", "bot", "directory"] as const).map((id, i) => (
              <Button
                key={id}
                variant={section === id ? "default" : "outline"}
                onClick={() => navigate(id)}
              >
                {["我的空间", "项目空间申请", "推荐我的 Bot 上公共岗", "成员通讯录"][i]}
              </Button>
            ))}
            {data?.admin && (
              <Button
                variant={approving ? "default" : "outline"}
                onClick={() => navigate("approvals")}
              >
                审批
              </Button>
            )}
          </nav>
        </>
      )}
      {identityDialog}
      {manage && (
        <RejectDialog
          name={manage.row.snapshot.name}
          action={manage.action === "suspend" ? "暂停" : "撤权"}
          busy={busy}
          cancel={() => setManage(undefined)}
          confirm={(reason) => void stopPost(manage.row, manage.action, reason)}
        />
      )}
      {reject && (
        <RejectDialog
          name={reject.snapshot.name}
          busy={busy}
          cancel={() => setReject(null)}
          confirm={(reason) => {
            setReject(null);
            void send({ action: "decide", id: reject.id, approve: false, reason });
          }}
        />
      )}
      {message && (
        <div
          role="status"
          className="sticky top-2 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-tone-jade/25 bg-card px-4 py-3 shadow-sm"
        >
          {message}
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              void load().then(
                () => setMessage(""),
                (e) => setMessage(e.message),
              )
            }
          >
            重新读取
          </Button>
        </div>
      )}
      {data && (
        <>
          {(section === "workspaces" || section === "bot") &&
            !roster.spaces &&
            (roster.error ? (
              <div role="alert" className="flex flex-wrap items-center gap-3">
                成员清单读取失败，{roster.error}
                <Button onClick={roster.retry}>重试</Button>
              </div>
            ) : (
              <p role="status">正在核对空间和成员…</p>
            ))}
          {section === "workspaces" && roster.spaces && (
            <WorkspaceOverview
              spaces={roster.spaces}
              serviceStates={serviceStates}
              retry={roster.retry}
              actions={(id) => {
                const s = data.spaces.find((item) => item.id === id);
                if (!s || (s.kind !== "private" && s.kind !== "project")) return null;
                return (
                  <details className="text-body-sm">
                    <summary className="cursor-pointer text-muted-foreground">
                      {s.kind === "private" ? "主 Bot 与私人保管库" : "项目与成员管理"}
                    </summary>
                    <div className="mt-3 space-y-3">
                      <div className="flex flex-wrap items-center gap-3">
                        {s.kind === "private" && (
                          <Link
                            className={buttonVariants({ variant: "ghost", size: "sm" })}
                            to={`/app?settings=vault&space=${encodeURIComponent(s.id)}`}
                          >
                            <KeyRound aria-hidden="true" className="size-4 text-muted-foreground" />
                            私人保管库
                            <ChevronRight
                              aria-hidden="true"
                              className="size-4 text-muted-foreground rtl:rotate-180"
                            />
                          </Link>
                        )}
                        {s.kind === "project" && (
                          <Link
                            className="rounded-lg border px-3 py-1.5 text-body-sm"
                            to={`/app/project/${encodeURIComponent(s.id)}`}
                          >
                            打开项目
                          </Link>
                        )}
                      </div>
                      {s.kind === "private" && (
                        <Field className="max-w-xs">
                          <FieldLabel htmlFor="main-bot">主 Bot</FieldLabel>
                          <OptionSelect
                            id="main-bot"
                            value={data.bots.find((b) => b.isMain)?.id ?? null}
                            options={choices(data.bots)}
                            disabled={busy}
                            onValueChange={(id) => void send({ action: "setMainBot", bot: id })}
                          />
                          <p className="text-body-sm text-muted-foreground">
                            接收公共 Bot 推送的消息。
                          </p>
                        </Field>
                      )}
                      {s.kind === "project" && nativeManager(s) && s.lifecycle && (
                        <ProjectActions
                          key={s.id + s.lifecycle.version}
                          space={s}
                          view={s.lifecycle}
                          busy={busy}
                          send={send}
                        />
                      )}
                      {s.kind === "project" &&
                        nativeManager(s) &&
                        s.lifecycle?.state === "active" && (
                          <>
                            <Recipients
                              people={people}
                              ids={additions[s.id] ?? []}
                              change={(v) => setAdditions({ ...additions, [s.id]: v })}
                            />
                            <Button
                              disabled={busy || !additions[s.id]?.length}
                              onClick={() =>
                                void send({
                                  action: "share",
                                  space: s.id,
                                  members: additions[s.id],
                                  expectedVersion: s.lifecycle?.version,
                                  requestId: intent([
                                    data.uid,
                                    s.id,
                                    s.lifecycle?.version,
                                    additions[s.id],
                                  ]),
                                })
                              }
                            >
                              添加空间成员
                            </Button>
                          </>
                        )}
                    </div>
                  </details>
                );
              }}
            />
          )}
          {section === "directory" && (
            <section>
              <SectionHeading className="mb-3">成员通讯录</SectionHeading>
              <ul className="grid gap-x-6 divide-y divide-border lg:grid-cols-2">
                {data.people.map((p) => (
                  <li key={p.id} className="flex min-w-0 items-center gap-3 py-3">
                    <MemberAvatar name={p.name || p.email || "企业成员"} image={p.image} />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{p.name || p.email || "企业成员"}</p>
                      {data.admin && p.email && (
                        <a
                          className="break-all text-body-sm text-muted-foreground hover:underline"
                          href={`mailto:${p.email}`}
                        >
                          {p.email}
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {section === "bot" && roster.spaces && (
            <section>
              <SectionHeading className="mb-2">推荐我的 Bot 上公共岗</SectionHeading>
              {eligibleBots.length === 0 ? (
                <div className="space-y-3 rounded-xl bg-muted/50 p-5">
                  <p className="font-medium">暂无可申请的独立 Bot</p>
                  <p className="text-body-sm text-muted-foreground">
                    仅可推荐你在私人空间中拥有的独立 Bot。主 Bot 和组织成员 Bot 不符合条件。
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <Link className={buttonVariants({ size: "sm" })} to="/w/org/ai-orgs">
                      去 AI 组织新建独立 Bot
                    </Link>
                    <Link
                      className="text-body-sm text-link hover:underline"
                      to={publicApplications}
                    >
                      查看已有公共 AI 岗位申请
                    </Link>
                  </div>
                </div>
              ) : (
                <>
                  <p className="mb-5 text-body-sm text-muted-foreground">
                    推荐自己的独立 Bot，审批通过后才能上岗。{" "}
                    <Link className="text-link underline" to={publicApplications}>
                      为已有公共 AI 申请岗位
                    </Link>
                  </p>
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="ws-bot">待上岗独立 Bot</FieldLabel>
                      <OptionSelect
                        id="ws-bot"
                        aria-label="待上岗独立 Bot"
                        value={selected ? bot : null}
                        options={choices(eligibleBots)}
                        onValueChange={(id) => {
                          setBot(id);
                          setPolicy(defaults);
                          setPriorId(undefined);
                          // The draft and audience belong to the application. Changing the
                          // candidate only detaches the previous submission.
                        }}
                        placeholder="选择独立 Bot"
                      />
                    </Field>
                    {selected && (
                      <>
                        <Field>
                          <FieldLabel htmlFor="post-name">岗位名称</FieldLabel>
                          <Input
                            id="post-name"
                            maxLength={160}
                            value={postName}
                            onChange={(e) => setPostName(e.target.value)}
                            placeholder="例如，项目资料专员"
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="bot-reason">岗位用途、核心职责与能力边界</FieldLabel>
                          <textarea
                            className="rounded-lg border bg-background p-3 text-body-sm"
                            id="bot-reason"
                            rows={3}
                            maxLength={500}
                            value={botReason}
                            onChange={(e) => setBotReason(e.target.value)}
                            placeholder="说明要完成的工作、交付要求和禁止执行的操作。"
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="post-intro">面向同事的岗位介绍</FieldLabel>
                          <textarea
                            className="rounded-lg border bg-background p-3 text-body-sm"
                            id="post-intro"
                            rows={2}
                            maxLength={3000}
                            value={guide.responsibilities}
                            onChange={(e) =>
                              setGuide({ ...guide, responsibilities: e.target.value })
                            }
                            placeholder="同事可以在什么情况下找这台 Bot？"
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="post-brief">指定传递的信息与边界</FieldLabel>
                          <textarea
                            className="rounded-lg border bg-background p-3 text-body-sm"
                            id="post-brief"
                            rows={2}
                            maxLength={8000}
                            value={brief}
                            onChange={(e) => setBrief(e.target.value)}
                            placeholder="明确可传递的信息、对象及不可披露的内容。"
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="audience-kind">服务与受众范围</FieldLabel>
                          <OptionSelect
                            aria-label="服务与受众范围"
                            id="audience-kind"
                            value={recipients ? "limited" : "all"}
                            options={[
                              { value: "all", label: "全员" },
                              { value: "limited", label: "指定成员" },
                            ]}
                            onValueChange={(v) =>
                              setRecipients(v === "all" ? null : eligible.map((p) => p.id))
                            }
                          />
                          {recipients && (
                            <Recipients people={marked} ids={recipients} change={setRecipients} />
                          )}
                          {recipients && checkApprovers && (
                            <p>
                              审批人须在受众内才能查看申请，申请人须回避。
                              {mandateError ? (
                                <span role="alert">
                                  {mandateError}
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => retry((n) => n + 1)}
                                  >
                                    重试
                                  </Button>
                                </span>
                              ) : verified ? (
                                !eligible.length && "本人申请须回避，当前无其他合格审批人。"
                              ) : (
                                "正在核实审批人资格…"
                              )}{" "}
                              已选 {recipients.length} 位同事。
                            </p>
                          )}
                        </Field>
                        <LedgerSettings value={policy} change={setPolicy} />
                        <Button
                          className="self-start"
                          disabled={
                            busy ||
                            !validSettings(policy) ||
                            !postName.trim() ||
                            !guide.responsibilities.trim() ||
                            !brief.trim() ||
                            !botReason.trim() ||
                            recipients?.length === 0 ||
                            (!!recipients &&
                              eligible.length > 0 &&
                              !eligible.some((p) => recipients.includes(p.id)))
                          }
                          onClick={() =>
                            void send({
                              action: "bot",
                              ...policyInput(policy),
                              bot,
                              brief,
                              postName,
                              guide,
                              reason: botReason,
                              recipients,
                              priorId,
                            })
                          }
                        >
                          提交岗位申请
                        </Button>
                      </>
                    )}
                  </FieldGroup>
                </>
              )}
            </section>
          )}
          {section === "project" && (
            <section>
              <SectionHeading className="mb-3">申请项目空间</SectionHeading>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="ws-name">项目名称</FieldLabel>
                  <Input
                    id="ws-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={160}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="ws-reason">申请原因</FieldLabel>
                  <Input
                    id="ws-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={500}
                  />
                </Field>
                <Recipients people={people} ids={audience} change={setAudience} />
              </FieldGroup>
              <Button
                className="mt-3"
                disabled={busy || !name.trim() || !reason.trim()}
                onClick={() => void send({ action: "project", name, reason, members: audience })}
              >
                提交项目申请
              </Button>
            </section>
          )}
          {section === "workspaces" && data.posts.length > 0 && (
            <section>
              <SectionHeading>
                {data.admin ? "公共岗位运行情况" : "我负责的公共岗位"}
              </SectionHeading>
              {data.posts.map((p) => renderPost(data, p))}
            </section>
          )}
          {(section === "workspaces" || approving) && (
            <section>
              <div className="flex flex-wrap items-center gap-3">
                <SectionHeading>{approving ? "审批" : "我的申请记录"}</SectionHeading>
                {approving && approvalList === "pending" && (
                  <div
                    role="status"
                    aria-label="审批汇总"
                    className="flex flex-wrap items-center gap-2"
                  >
                    <Badge variant="warning">
                      {partial ? "已加载待审批" : "待审批"} {requests.length + appointments}
                    </Badge>
                    {shared.length > 0 && (
                      <span className="flex flex-wrap gap-x-3 gap-y-1 text-body-sm text-muted-foreground">
                        <span>普通申请 {requests.length}</span>
                        <span>有效任命 {appointments}</span>
                        <span>已过期 {expired}</span>
                        {queues.some((q) => q?.failed) && "（部分任命尚未读取）"}
                      </span>
                    )}
                  </div>
                )}
              </div>
              {approving && (
                <fieldset className="mt-3 flex gap-1" aria-label="审批状态">
                  {(["pending", "processed"] as const).map((value) => (
                    <Button
                      key={value}
                      size="sm"
                      variant={approvalList === value ? "secondary" : "ghost"}
                      aria-pressed={approvalList === value}
                      onClick={() => setApprovalList(value)}
                    >
                      {value === "pending" ? "待审批" : "已处理"}
                    </Button>
                  ))}
                </fieldset>
              )}
              {approving && (
                <OptionSelect
                  aria-label="申请类型"
                  value={requestType}
                  options={[
                    { value: "all", label: "全部类型" },
                    { value: "project", label: "项目空间" },
                    { value: "bot", label: "公共 AI 岗位" },
                  ]}
                  onValueChange={setRequestType}
                  className="my-3 w-44"
                />
              )}
              {!hideOrdinary && (
                <Table aria-label={approving ? "工作空间审批" : "我的申请记录"}>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">申请内容</TableHead>
                      {approving && <TableHead scope="col">申请人</TableHead>}
                      <TableHead scope="col">提交时间</TableHead>
                      <TableHead scope="col">状态</TableHead>
                      <TableHead scope="col">
                        {approving && approvalList === "pending" ? "操作" : "处理记录"}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {requests.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="min-w-48 max-w-md whitespace-normal break-words">
                          <strong>{r.snapshot.name}</strong>
                          <p className="text-body-sm text-muted-foreground">
                            {r.kind === "bot" ? "公共 AI 岗位" : "项目空间"}
                          </p>
                          <p>{r.reason}</p>
                          {r.kind === "bot" && r.state === "pending" && (
                            <LedgerSnapshot value={r.snapshot.ledger} />
                          )}
                          {r.kind === "bot" && (
                            <p>
                              受众，{" "}
                              {r.audience.length
                                ? r.audience
                                    .map(
                                      (id) => data.people.find((x) => x.id === id)?.name ?? "成员",
                                    )
                                    .join("、")
                                : "全员"}
                            </p>
                          )}
                          {r.decision_reason && <p>驳回理由， {r.decision_reason}</p>}
                          {r.kind === "bot" &&
                            r.state === "approved" &&
                            r.result_id &&
                            (!r.postState || r.postState.status === "active") && (
                              <Link
                                className="underline"
                                to={`/app/public/${encodeURIComponent(r.result_id)}`}
                              >
                                发起对话
                              </Link>
                            )}
                          {r.kind === "bot" &&
                            r.applicant === data.uid &&
                            r.state === "rejected" && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setBot(r.source);
                                  setPolicy(settingsOf(r.snapshot.ledger));
                                  setPriorId(r.id);
                                  setBotReason(r.reason);
                                  setBrief(r.snapshot.brief ?? "");
                                  setGuide(
                                    r.snapshot.guide ?? {
                                      responsibilities: "",
                                      collaboration: "",
                                      example: "",
                                    },
                                  );
                                  setPostName(r.snapshot.name);
                                  setRecipients(r.audience.length ? r.audience : null);
                                  navigate("bot");
                                }}
                              >
                                修订后重新提交
                              </Button>
                            )}
                          {r.kind === "project" ? (
                            <p>
                              指定成员　
                              {r.audience
                                .map(
                                  (id) =>
                                    data.people.find((p) => p.id === id)?.name ?? "已移除成员",
                                )
                                .join("、") || "无"}
                            </p>
                          ) : (
                            <details>
                              <summary>查看申请版本</summary>
                              <p>申请编号 {r.id}</p>
                              <p>
                                目标 Bot　{r.snapshot.sourceName ?? r.source}（{r.source}）
                              </p>
                              <p>岗位名称　{r.snapshot.name}</p>
                              {r.state !== "pending" && (
                                <LedgerSnapshot value={r.snapshot.ledger} />
                              )}
                              <p>用途、职责与边界　{r.reason}</p>
                              <p>
                                服务与受众范围　
                                {r.audience
                                  .map((id) => data.people.find((p) => p.id === id)?.name ?? id)
                                  .join("、") || "全员"}
                              </p>
                              <p>
                                岗位介绍　
                                {r.snapshot.guide?.responsibilities || r.snapshot.description}
                              </p>
                              <p className="whitespace-pre-wrap">
                                指定传递的信息与边界　{r.snapshot.brief}
                              </p>
                              <p className="whitespace-pre-wrap">{r.snapshot.skills}</p>
                              {r.snapshot.instructions !== r.reason && (
                                <p className="whitespace-pre-wrap">{r.snapshot.instructions}</p>
                              )}
                            </details>
                          )}
                        </TableCell>
                        {approving && (
                          <TableCell>
                            {data.people.find((p) => p.id === r.applicant)?.name ?? "已移除成员"}
                          </TableCell>
                        )}
                        <TableCell>
                          <time dateTime={r.created_at}>
                            {new Date(r.created_at).toLocaleString()}
                          </time>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              r.state === "approved"
                                ? "success"
                                : r.state === "pending"
                                  ? "warning"
                                  : "secondary"
                            }
                          >
                            {r.postState?.status === "revoked"
                              ? "已撤权"
                              : r.postState?.status === "suspended"
                                ? "已暂停"
                                : states[r.state]}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {r.applicant === data.uid && r.kind === "bot" && r.state === "pending" ? (
                            <Button
                              disabled={busy}
                              size="sm"
                              variant="outline"
                              onClick={() => void send({ action: "withdraw", id: r.id })}
                            >
                              撤回申请
                            </Button>
                          ) : approving &&
                            r.state === "pending" &&
                            r.applicant !== data.uid &&
                            (r.kind !== "bot" ||
                              (data.canDecideBot === true && r.ledgerAllowed !== false)) ? (
                            <div className="flex gap-2">
                              {[true, false].map((approve) => (
                                <Button
                                  key={String(approve)}
                                  variant={approve ? "default" : "outline"}
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    approve
                                      ? void send({ action: "decide", id: r.id, approve })
                                      : setReject(r)
                                  }
                                >
                                  {approve ? "批准" : "拒绝"}
                                </Button>
                              ))}
                            </div>
                          ) : r.state === "pending" && r.kind === "bot" && approving ? (
                            <span className="text-body-sm text-muted-foreground">
                              {r.ledgerAllowed === false ? "需台账签署人审批" : "无审批资格"}
                            </span>
                          ) : r.decided_at ? (
                            <>
                              {approving &&
                                r.kind === "bot" &&
                                r.state === "approved" &&
                                r.applicant !== data.uid &&
                                data.canDecideBot === true &&
                                r.postState &&
                                r.postState.status !== "revoked" && (
                                  <div className="mb-2 flex flex-wrap gap-2">
                                    {r.postState.status === "active" && (
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        disabled={busy}
                                        onClick={() => setManage({ row: r, action: "suspend" })}
                                      >
                                        暂停
                                      </Button>
                                    )}
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      disabled={busy}
                                      onClick={() => setManage({ row: r, action: "revoke" })}
                                    >
                                      撤权
                                    </Button>
                                  </div>
                                )}
                              {data.people.find((p) => p.id === r.decided_by)?.name ?? "管理员"}
                              <time
                                className="block text-body-sm text-muted-foreground"
                                dateTime={r.decided_at}
                              >
                                {new Date(r.decided_at).toLocaleString()}
                              </time>
                            </>
                          ) : (
                            "–"
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              {!requests.length && !hideOrdinary && (
                <Empty role="status" className="mt-3 text-body text-muted-foreground">
                  {approving
                    ? approvalList === "pending"
                      ? "暂无待审批申请"
                      : "暂无已处理申请"
                    : "暂无申请"}
                </Empty>
              )}
              {approving &&
                shared.map((s) => (
                  <AppointmentWorkspace
                    key={s.id + approvalList + revision}
                    space={s.id}
                    reviewSpace={data.spaces.find((x) => x.kind === "private")?.id ?? s.id}
                    embedded
                    historyOnly
                    queue={approvalList}
                    onSummary={approvalList === "pending" ? updateSummary : undefined}
                  />
                ))}
              {!approving && (
                <>
                  <Button
                    variant="ghost"
                    className="mt-3"
                    onClick={() => setHistory(!history)}
                    aria-expanded={history}
                  >
                    历史岗位任命记录
                  </Button>
                  {history && <AppointmentsPage embedded historyOnly />}
                </>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

export function ProjectActions({
  space,
  view,
  busy,
  send,
}: {
  space: Item;
  view: ProjectView;
  busy: boolean;
  send: (body: Record<string, unknown>) => Promise<boolean | undefined>;
}) {
  const [form, open] = useState<{ member?: ProjectView["members"][number]; requestId: string }>();
  const [reason, set] = useState("");
  const [jobs, pick] = useState<string[]>([]);
  const [bots, verify] = useState<string[]>([]);
  const restore = view.state === "archived";
  const member = form?.member;
  const title = member ? "移出成员" : restore ? "恢复项目" : "归档项目";
  function start(person?: ProjectView["members"][number]) {
    open({ member: person, requestId: crypto.randomUUID() });
    set("");
    pick([]);
    verify([]);
  }
  return (
    <div className="space-y-2 wrap-anywhere">
      {restore && <Badge variant="outline">已归档 · 只读</Badge>}
      {!restore &&
        view.members.map((person) => (
          <div key={person.period} className="flex min-w-0 items-center gap-2">
            <span className="flex-1 truncate">{person.name}</span>
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => start(person)}>
              移出
            </Button>
          </div>
        ))}
      <Button size="sm" variant="outline" disabled={busy} onClick={() => start()}>
        {restore ? "恢复项目" : "归档项目"}
      </Button>
      {form && (
        <TorchlingModal
          title={title}
          busy={busy}
          onClose={() => open(undefined)}
          size="sm"
          footer={
            <>
              <Button variant="outline" disabled={busy} onClick={() => open(undefined)}>
                取消
              </Button>
              <Button
                variant={restore ? "default" : "destructive"}
                disabled={
                  busy ||
                  !reason.trim() ||
                  (!member && (view.blocked > 0 || bots.length !== view.bots.length))
                }
                onClick={() =>
                  void send({
                    space: space.id,
                    expectedVersion: view.version,
                    requestId: form.requestId,
                    confirmed: true,
                    reason,
                    ...(member
                      ? { action: "removeMember", userId: member.id, period: member.period }
                      : {
                          action: restore ? "restore" : "archive",
                          bots: view.bots.map((b) => b.id),
                          ...(restore ? { jobs } : {}),
                        }),
                  }).then((ok) => {
                    if (ok) open(undefined);
                  })
                }
              >
                确认{title}
              </Button>
            </>
          }
        >
          <div className="space-y-3 wrap-anywhere">
            <strong>{space.name}</strong>
            <p>
              未完成任务 {view.tasks}，其中待验收 {view.approvals}。提醒 {view.reminders}，定时任务{" "}
              {view.jobs.length}。
            </p>
            {member ? (
              <p>移出 {member.name} 后，微盘、群聊、委派和项目授权将失效。唯一负责人须先移交。</p>
            ) : (
              <>
                {view.blocked > 0 && (
                  <p role="alert">请先处理 {view.blocked} 项运行、审批或投递。</p>
                )}
                <p>
                  {restore
                    ? "请逐个确认恢复 Bot。仅勾选的有效定时任务会继续，错过的任务不会补跑。"
                    : "归档后仅可回看。请逐个确认暂停 Bot，定时任务将暂停，待发提醒将取消。"}
                </p>
                {view.bots.map((b) => (
                  <Button
                    size="sm"
                    key={b.id}
                    variant="outline"
                    aria-pressed={bots.includes(b.id)}
                    onClick={() =>
                      verify((all) =>
                        all.includes(b.id) ? all.filter((x) => x !== b.id) : [...all, b.id],
                      )
                    }
                  >
                    {bots.includes(b.id) ? "✓ " : ""}
                    {b.name}
                  </Button>
                ))}
                {view.jobs.map((j) =>
                  restore ? (
                    <Button
                      key={j.id}
                      size="sm"
                      variant="outline"
                      aria-pressed={jobs.includes(j.id)}
                      onClick={() =>
                        pick((all) =>
                          all.includes(j.id) ? all.filter((x) => x !== j.id) : [...all, j.id],
                        )
                      }
                    >
                      {jobs.includes(j.id) ? "✓ " : ""}
                      {j.name}
                    </Button>
                  ) : (
                    <p key={j.id}>{j.name}</p>
                  ),
                )}
              </>
            )}
            <Input
              aria-label="操作原因"
              placeholder="操作原因"
              value={reason}
              onChange={(e) => set(e.target.value)}
              maxLength={240}
            />
          </div>
        </TorchlingModal>
      )}
    </div>
  );
}
