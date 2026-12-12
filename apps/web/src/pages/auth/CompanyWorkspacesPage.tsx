import { buttonVariants, Button, Field, FieldGroup, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { designatedBot, mainBotKey } from "../../lib/query/main-bot";
import { queryClient } from "../../lib/query/query";
import { useCallback, useEffect, useState } from "react";
import { CompanyUsageTable } from "./CompanyUsageTable";
import { AccountUsage } from "./AccountUsage";
import { AppointmentsPage, AppointmentWorkspace } from "./AppointmentsPage";
import { MemberAvatar } from "../settings/MemberAvatar";
import { RoleTemplateCatalog } from "./RoleTemplateCatalog";
import { ChevronRight, KeyRound } from "lucide-react";
import { Link } from "react-router-dom";


import { publicGuideFields } from "../shell/chat/PublicBotGuide";

type Item = { id: string; name: string };
type Space = Item & { kind: "shared" | "private" | "project"; manager: boolean };
type Application = {
  id: string;
  kind: "bot" | "project";
  source: string;
  snapshot: {
    name: string;
    instructions?: string;
    description?: string;
    skills?: string;
    brief?: string;
  };
  reason: string;
  state: "pending" | "approved" | "rejected";
  audience: string[];
  applicant: string;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
};
type Section = "workspaces" | "project" | "bot" | "directory" | "enterpriseUsage" | "approvals";
type Post = Item & {
  applicant: string;
  owner: string;
  revision: number;
  selected: boolean;
  instructions: string;
  brief: string;
  skills: string;
  recipients: string[] | null;
  people: number;
  turns: number;
  failed: number;
  latest: string | null;
};
type Catalog = {
  posts: Post[];
  uid: string;
  admin: boolean;
  spaces: Space[];
  projects: { id: string }[];
  bots: (Item & { skills: Item[]; isMain: boolean })[];
  people: (Item & {email:string;image:string|null})[];
  publicBots:Item[];
  requests: Application[];
};
const url = "/api/v1/torchling/workspaces";
const states = { pending: "待审批", approved: "已批准", rejected: "已拒绝" };

function choices(items: Item[]) {
  return items.map((i) => ({ value: i.id, label: i.name }));
}
function Recipients({
  people,
  ids,
  change,
}: {
  people: Item[];
  ids: string[];
  change: (v: string[]) => void;
}) {
  return (
    <fieldset>
      <legend>指定同事</legend>
      {people.map((p) => (
        <label key={p.id} className="mr-4 inline-flex items-center gap-2 py-1">
          <input
            type="checkbox"
            checked={ids.includes(p.id)}
            onChange={(e) =>
              change(e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id))
            }
          />
          {p.name}
        </label>
      ))}
    </fieldset>
  );
}
function PostEditor({
  post,
  people,
  busy,
  send,
}: {
  post: Post;
  people: Item[];
  busy: boolean;
  send: (body: Record<string, unknown>) => Promise<boolean | undefined>;
}) {
  const [persona, setPersona] = useState(post.instructions),
    [skills, setSkills] = useState(post.skills),
    [brief, setBrief] = useState(post.brief);
  const [recipient,setRecipient]=useState("");
  const [pushNonce,setPushNonce]=useState(()=>crypto.randomUUID());
  const [limited, setLimited] = useState(post.recipients !== null),
    [ids, setIds] = useState(post.recipients ?? []);
  return (
    <details className="mt-3">
      <summary className="cursor-pointer">管理岗位</summary>
      <div className="space-y-4 pt-3">
        {[
          { label: "人设与职责", value: persona, set: setPersona, max: 32000 },
          { label: "岗位技能与执行步骤", value: skills, set: setSkills, max: 8000 },
          { label: "指定传递的信息", value: brief, set: setBrief, max: 8000 },
        ].map((f) => (
          <label key={f.label} className="block">
            {f.label}
            <textarea
              className="mt-1 block w-full rounded-lg border bg-background p-2"
              value={f.value}
              maxLength={f.max}
              rows={3}
              onChange={(e) => f.set(e.target.value)}
            />
          </label>
        ))}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={limited} onChange={(e) => setLimited(e.target.checked)} />
          仅允许指定同事与此 Bot 对话
        </label>
        {limited && <Recipients people={people} ids={ids} change={setIds} />}
        <Button
          disabled={busy}
          onClick={() =>
            void send({
              action: "configure",
              bot: post.id,
              revision: post.revision,
              instructions: persona,
              skills,
              brief,
              recipients: limited ? ids : null,
            })
          }
        >
          保存岗位配置
        </Button>
        {post.brief?.trim() && <Field>
          <FieldLabel htmlFor={"push-"+post.id}>推送已保存的岗位信息</FieldLabel>
          <OptionSelect id={"push-"+post.id} value={recipient || null} placeholder="选择接收成员"
            options={choices(people.filter(person=>post.recipients==null || post.recipients.includes(person.id)))}
            onValueChange={id=>{setRecipient(id);setPushNonce(crypto.randomUUID());}}/>
          <Button variant="outline" disabled={busy || !recipient || brief!==post.brief} onClick={async()=>{
            if(await send({action:"pushMainBot",bot:post.id,recipient,nonce:pushNonce,revision:post.revision})){
              setRecipient("");setPushNonce(crypto.randomUUID());
            }
          }}>推送至主 Bot</Button>
        </Field>}
      </div>
    </details>
  );
}
export function CompanyWorkspacesPage({
  embedded = false,
  section: controlled,
  onSection,
  onAdmin,
}: {
  onAdmin?: (value:boolean)=>void;
  embedded?: boolean;
  section?: Section;
  onSection?: (s: Section) => void;
} = {}) {
  const [tab, setTab] = useState<Section>("workspaces");
  const section = controlled ?? tab,
    navigate = onSection ?? setTab;
  const [data, setData] = useState<Catalog | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [approvalList, setApprovalList] = useState<"pending" | "processed">("pending");
  const [bot, setBot] = useState(""),
    [brief, setBrief] = useState(""),
    [name, setName] = useState(""),
    [reason, setReason] = useState(""),
    [botReason, setBotReason] = useState("");
  const [guide,setGuide] = useState({responsibilities:"",collaboration:"",example:""});
  const [skillIds, setSkillIds] = useState<string[]>([]),
    [history, setHistory] = useState(false);
  const [audience, setAudience] = useState<string[]>([]),
    [additions, setAdditions] = useState<Record<string, string[]>>({});
  useEffect(()=>{onAdmin?.(Boolean(data?.admin));},[data?.admin,onAdmin]);
  const load = useCallback(async () => {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) throw Error("无法读取当前账号的空间");
    const catalog: Catalog = await r.json();
    const queryKey = mainBotKey(catalog.uid);
    await queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData(queryKey, designatedBot(catalog));
    setData(catalog);
  }, []);
  useEffect(() => {
    void load().catch((e) => setMessage(e.message));
  }, [load]);
  async function send(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const out = await r.json();
      if (!r.ok) throw Error(out.error || "操作失败");
      await load();
      if (body.action === "bot" || body.action === "project") {
        if (body.action === "bot") {
          setBot("");
          setBotReason("");
          setGuide({responsibilities:"",collaboration:"",example:""});
          setBrief("");
          setSkillIds([]);
        } else {
          setName("");
          setReason("");
          setAudience([]);
        }
        setApprovalList("pending");
        navigate(data?.admin ? "approvals" : "workspaces");
        setMessage(data?.admin ? "申请已提交，等待审批。" : "申请已提交，可在申请记录中查看进度。");
      } else {
        setAdditions({});
        setMessage(body.action==="pushMainBot" ? "已送达对方的主 Bot" : "已保存");
      }
      return true;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "操作失败");
      return false;
    } finally {
      setBusy(false);
    }
  }
  const approving = section === "approvals" && data?.admin === true;
  const requests = data?.requests.filter(r => approving
    ? (r.state === "pending") === (approvalList === "pending")
    : r.applicant === data.uid) ?? [];
  const people = data?.people.filter((p) => p.id !== data.uid) ?? [];
  return (
    <div
      className={
        embedded
          ? "space-y-6 [&_section]:rounded-xl [&_section]:border [&_section]:border-border [&_section]:p-4 sm:[&_section]:p-5"
          : "mx-auto max-w-3xl space-y-7 px-5 py-8"
      }
    >
      {!embedded && (
        <>
          <Link to="/app" className="underline">
            返回工作台
          </Link>
          <h1 className="text-2xl font-semibold">协作管理</h1>
          <nav className="flex gap-2">
            {(["workspaces", "project", "bot", "directory"] as const).map((id, i) => (
              <Button
                key={id}
                variant={section === id ? "default" : "outline"}
                onClick={() => navigate(id)}
              >
                {["我的空间", "项目空间申请", "公共 AI 岗位申请", "成员通讯录"][i]}
              </Button>
            ))}
            {data?.admin && <Button onClick={()=>navigate("enterpriseUsage")}>企业用量</Button>}
            {data?.admin && <Button variant={approving ? "default" : "outline"} onClick={()=>navigate("approvals")}>审批</Button>}
          </nav>
        </>
      )}
      {message && <p role="status">{message}</p>}
      {data && (
        <>
          {section === "workspaces" && (
            <section>
              <h2 className="mb-3 font-medium">我的空间</h2>
              <AccountUsage key={data.uid}/>
              {data.spaces.map((s) => (
                <div key={s.id} className="space-y-2 border-b py-3">
                  <div className="flex items-center justify-between">
                    <span>{s.kind==="private"?"我的私人工作台":s.name}{s.kind==="project" && " · "+(s.manager?"项目负责人":"项目成员")}</span>
                    {s.kind === "private" && (
                      <Link
                        className={buttonVariants({ variant: "ghost", size: "sm" })}
                        to={"/app?settings=vault&space=" + encodeURIComponent(s.id)}
                      >
                        <KeyRound aria-hidden="true" className="size-4 text-muted-foreground" />
                        私人保管库
                        <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground rtl:rotate-180" />
                      </Link>
                    )}
                    {s.kind==="project" && <Link className="rounded-lg border px-3 py-1.5 text-sm" to={"/app/project/"+encodeURIComponent(s.id)}>打开项目</Link>}
                  </div>
                  {s.kind==="private" && <Field className="max-w-xs">
                    <FieldLabel htmlFor="main-bot">主 Bot</FieldLabel>
                    <OptionSelect id="main-bot" value={data.bots.find(b=>b.isMain)?.id ?? null}
                      options={choices(data.bots)} disabled={busy} onValueChange={id=>void send({action:"setMainBot",bot:id})}/>
                    <p className="text-sm text-muted-foreground">接收公共 Bot 推送的消息。</p>
                  </Field>}
                  {s.kind==="shared" && <div className="flex flex-wrap gap-2">{data.publicBots.map(b=><Link className="rounded-lg border px-3 py-1.5 text-sm hover:bg-accent" key={b.id} to={"/app/public/"+encodeURIComponent(b.id)}>{b.name}</Link>)}{!data.publicBots.length && <p className="text-muted-foreground">暂无可对话的公共 Bot</p>}</div>}
                  {s.kind === "project" && s.manager && (
                    <>
                      <Recipients
                        people={people}
                        ids={additions[s.id] ?? []}
                        change={(v) => setAdditions({ ...additions, [s.id]: v })}
                      />
                      <Button
                        disabled={busy || !additions[s.id]?.length}
                        onClick={() =>
                          void send({ action: "share", space: s.id, members: additions[s.id] })
                        }
                      >
                        添加项目成员
                      </Button>
                    </>
                  )}
                </div>
              ))}
            </section>
          )}
          {section==="enterpriseUsage" && data.admin && <CompanyUsageTable/>}
          {section==="directory" && <section><h2 className="mb-3 font-medium">成员通讯录</h2><ul className="divide-y">{data.people.map(p=><li key={p.id} className="flex min-w-0 items-center gap-3 py-3"><MemberAvatar name={p.name||p.email} image={p.image}/><div className="min-w-0"><p className="truncate font-medium">{p.name||p.email}</p><a className="break-all text-sm text-muted-foreground hover:underline" href={"mailto:"+p.email}>{p.email}</a></div></li>)}</ul></section>}
          {section === "bot" && (
            <section>
              <h2 className="mb-3 font-medium">公共 AI 岗位申请</h2>
              <RoleTemplateCatalog />
              <p className="mb-3 text-sm text-muted-foreground">
                选择私人 Bot 作为模板。发布获批后，同事可以在焱盛工作空间与它交流。企业正式任命需另行办理。
              </p>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="ws-bot">私人 Bot 模板</FieldLabel>
                  <OptionSelect
                    id="ws-bot"
                    value={bot || null}
                    options={choices(data.bots)}
                    onValueChange={(id) => {
                      setBot(id);
                      setGuide({responsibilities:"",collaboration:"",example:""});
                      setSkillIds([]);
                    }}
                    placeholder="选择 Bot"
                  />
                </Field>
                <Field>
                  {!!data.bots.find((b) => b.id === bot)?.skills.length && (
                    <fieldset className="space-y-2">
                      <legend>随模板带入的已保存技能</legend>
                      {data.bots
                        .find((b) => b.id === bot)
                        ?.skills.map((k) => (
                          <label key={k.id} className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={skillIds.includes(k.id)}
                              onChange={(e) =>
                                setSkillIds(
                                  e.target.checked
                                    ? [...skillIds, k.id]
                                    : skillIds.filter((id) => id !== k.id),
                                )
                              }
                            />
                            {k.name}
                          </label>
                        ))}
                    </fieldset>
                  )}
                  <FieldLabel htmlFor="bot-reason">岗位用途</FieldLabel>
                  <Input
                    id="bot-reason"
                    value={botReason}
                    onChange={(e) => setBotReason(e.target.value)}
                    maxLength={500}
                  />
                </Field>
                <Field>
                  <details className="rounded-lg border p-3"><summary className="cursor-pointer font-medium">面向同事的岗位介绍</summary>
                    <div className="mt-3 space-y-3">{publicGuideFields.map(f=><label key={f.key} className="block text-sm">{f.label}
                      <textarea rows={2} maxLength={f.max} placeholder={f.hint} value={guide[f.key]} onChange={e=>setGuide({...guide,[f.key]:e.target.value})} className="mt-1 block w-full rounded-lg border bg-background p-2"/>
                    </label>)}</div></details>
                </Field>
                <Field>
                  <FieldLabel htmlFor="post-brief">指定传递的信息</FieldLabel>
                  <textarea
                    id="post-brief"
                    rows={3}
                    className="rounded-lg border bg-background p-2"
                    maxLength={8000}
                    value={brief}
                    onChange={(e) => setBrief(e.target.value)}
                  />
                </Field>
              </FieldGroup>
              {!data.bots.length && (
                <p className="mt-3 text-sm text-muted-foreground">
                  请先在私人空间创建 Bot，再申请公共岗位。
                </p>
              )}
              <Button
                className="mt-3"
                disabled={busy || !bot || !botReason.trim()}
                onClick={() =>
                  void send({ action: "bot", bot, brief, skillIds, guide, reason: botReason })
                }
              >
                提交岗位申请
              </Button>
            </section>
          )}
          {section === "project" && (
            <section>
              <h2 className="mb-3 font-medium">申请项目空间</h2>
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
              <h2 className="font-medium">
                {data.admin ? "公共岗位运行情况" : "我负责的公共岗位"}
              </h2>
              {data.posts.map((p) => (
                <article key={p.id} className="border-b py-3 last:border-0">
                  <strong>{p.name}</strong>
                  <p className="text-sm text-muted-foreground">
                    负责人 {p.owner} · {p.people} 人交流 · {p.turns} 条提问 · {p.failed} 次失败
                    {p.latest && " · 最近交流 " + new Date(p.latest).toLocaleString()}
                  </p>
                  {p.selected && <p className="text-sm font-medium">已入选团队分工候选</p>}
                  {data.admin && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-2"
                      disabled={busy}
                      onClick={() =>
                        void send({ action: "selectPost", bot: p.id, selected: !p.selected })
                      }
                    >
                      {p.selected ? "移出候选" : "列为分工候选"}
                    </Button>
                  )}
                  {p.applicant === data.uid && (
                    <PostEditor
                      key={p.id + ":" + p.revision}
                      post={p}
                      people={people}
                      busy={busy}
                      send={send}
                    />
                  )}
                </article>
              ))}
            </section>
          )}
          {(section === "workspaces" || approving) && (
            <section>
              <h2 className="font-medium">{approving ? "审批" : "我的申请记录"}</h2>
              {approving && (
                <div className="mt-3 flex gap-1" role="group" aria-label="审批状态">
                  {(["pending", "processed"] as const).map(value => (
                    <Button key={value} size="sm" variant={approvalList === value ? "secondary" : "ghost"}
                      aria-pressed={approvalList === value} onClick={() => setApprovalList(value)}>
                      {value === "pending" ? "待审批" : "已处理"}
                    </Button>
                  ))}
                </div>
              )}
              {!requests.length && <p className="py-3 text-muted-foreground">{approving ? (approvalList === "pending" ? "暂无待审批申请" : "暂无已处理申请") : "暂无申请"}</p>}
              {requests.map((r) => (
                <article key={r.id} className="space-y-2 border-b py-3">
                  <strong>{r.snapshot.name}</strong> · {states[r.state]}
                  <p className="text-sm text-muted-foreground">
                    提交于 {new Date(r.created_at).toLocaleString()}
                    {r.decided_at &&
                      " · " +
                        (data.people.find((p) => p.id === r.decided_by)?.name ?? "管理员") +
                        " 处理于 " +
                        new Date(r.decided_at).toLocaleString()}
                  </p>
                  <p>
                    {r.kind === "bot" ? "公共 AI 岗位" : "项目空间"} · {r.reason}
                  </p>
                  {approving && (
                    <p>
                      申请人　{data.people.find((p) => p.id === r.applicant)?.name ?? r.applicant}
                    </p>
                  )}
                  {r.kind === "project" && (
                    <p>
                      指定成员　
                      {r.audience
                        .map((id) => data.people.find((p) => p.id === id)?.name ?? id)
                        .join("、") || "无"}
                    </p>
                  )}
                  {r.kind === "bot" && (
                    <details>
                      <summary>查看申请版本</summary>
                      <p>{r.snapshot.description}</p>
                      <p className="whitespace-pre-wrap">{r.snapshot.brief}</p>
                      <p className="whitespace-pre-wrap">{r.snapshot.skills}</p>
                      <p className="whitespace-pre-wrap">{r.snapshot.instructions}</p>
                    </details>
                  )}
                  {approving && r.state === "pending" && (
                    <div className="flex gap-2">
                      {[true, false].map((approve) => (
                        <Button
                          key={String(approve)}
                          variant="outline"
                          disabled={busy}
                          onClick={() => void send({ action: "decide", id: r.id, approve })}
                        >
                          {approve ? "批准" : "拒绝"}
                        </Button>
                      ))}
                    </div>
                  )}
                </article>
              ))}
              {approving && data.spaces.filter(s=>s.kind==="shared").map(s=><AppointmentWorkspace key={s.id + approvalList} space={s.id} embedded historyOnly queue={approvalList} />)}
              {!approving && <>
              <Button
                variant="ghost"
                className="mt-3"
                onClick={() => setHistory(!history)}
                aria-expanded={history}
              >
                历史岗位任命记录
              </Button>
              {history && <AppointmentsPage embedded historyOnly />}
              </>}
            </section>
          )}
        </>
      )}
    </div>
  );
}
