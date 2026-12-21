import { Button, OptionSelect } from "@rakazo/ui-web";
import {
  ArrowLeft,
  ArrowRight,
  BookMarked,
  BriefcaseBusiness,
  Check,
  ChevronRight,
  ClipboardList,
  GitPullRequest,
  Layers3,
  Network,
  Plus,
  Waypoints,
} from "lucide-react";
import { useId, useState } from "react";
import type { Edit } from "./ChangeForm";
import { ChangeForm } from "./ChangeForm";
import type { Actor, BotKey, Change, Ledger, Request } from "./ledger";
import {
  activeSeats,
  applicable,
  bots,
  initial,
  people,
  roleFor,
  seatState,
  submit,
} from "./ledger";
import { belongs, Fold, Records, Skills, Standards, Templates, Trial, visible } from "./Sections";
import "./workbench.css";

const key = "torchling.role-workbench.demo.v1";
const tabs = [
  { key: "seats", label: "岗位任职", icon: BriefcaseBusiness },
  { key: "templates", label: "岗位模板", icon: Layers3 },
  { key: "skills", label: "技能与能力", icon: Waypoints },
  { key: "rules", label: "适用规范", icon: BookMarked },
  { key: "records", label: "变更与审批", icon: GitPullRequest },
] as const;
type Tab = (typeof tabs)[number]["key"];
const descriptions: Record<Tab, string> = {
  seats: "查看当前分工，申请兼岗或调整任职范围。",
  templates: "维护岗位职责、交付物与能力要求。任职引用具体版本。",
  skills: "核对岗位必需的方法，并为 Bot 选择辅助技能。",
  rules: "查看此 Bot 应遵守的规范，或提出新版本。",
  records: "跟踪提案、处理意见和生效结果。",
};
function restore(): Ledger {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as Ledger;
      if (
        Array.isArray(parsed.templates) &&
        Array.isArray(parsed.seats) &&
        Array.isArray(parsed.rules) &&
        Array.isArray(parsed.requests) &&
        Array.isArray(parsed.skills) &&
        Array.isArray(parsed.teams) &&
        Array.isArray(parsed.auxiliary)
      ) {
        // The proposal owner used to include punctuation between the name and role.
        const names = new Intl.Collator("zh-CN", { ignorePunctuation: true });
        for (const request of parsed.requests) {
          const author = Object.values(people).find(
            (person) => names.compare(person, request.by) === 0,
          );
          if (author) request.by = author;
        }
        return parsed;
      }
    }
  } catch {
    /* The demo can also run with session storage disabled. */
  }
  return initial();
}
export default function RoleWorkbench({ onExit }: { onExit: () => void }) {
  const fieldId = useId();
  const [s, setS] = useState<Ledger>(restore),
    [bot, setBot] = useState<BotKey>("chief"),
    [actor, setActor] = useState<Actor>("employee");
  const [tab, setTab] = useState<Tab>("seats"),
    [form, setForm] = useState<Edit | null>(null),
    [rev, setRev] = useState<Request>(),
    [focus, setFocus] = useState<string | null>(null);
  const [notice, setNotice] = useState(""),
    [history, setHistory] = useState(false);
  const ts = tabs.find((item) => item.key === tab)!,
    roles = activeSeats(s, bot);
  const mine = s.requests.filter((r) => visible(r, actor, bot) && r.state === "待处理");
  const all = s.seats.filter((a) => a.bot === bot),
    active = all.filter((a) => ["有效任职", "待生效"].includes(seatState(a)));
  const inactive = all.filter((a) => !active.includes(a));
  const viewing =
    tab === "records" &&
    !!focus &&
    s.requests.some((r) => r.id === focus && visible(r, actor, bot));
  function commit(next: Ledger, message: string) {
    setS(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
      setNotice(message);
    } catch {
      setNotice(`${message} 本标签页关闭后演示记录将清除。`);
    }
  }
  function go(v: Tab) {
    setTab(v);
    setForm(null);
    setRev(undefined);
    setFocus(null);
    setNotice("");
    setHistory(false);
  }
  function edit(v: Edit, prior?: Request) {
    setForm(v);
    setRev(prior);
    setNotice("");
  }
  function file(c: Change, by: string, reason: string) {
    const next = submit(s, c, by, reason, rev?.id);
    go("records");
    setFocus(next.requests[0]!.id);
    commit(next, "变更单已提交，等待指定身份处理。");
  }
  function choose(name: string) {
    const on = s.auxiliary.some((v) => v.bot === bot && v.name === name);
    if (!on && !s.skills.some((k) => k.name === name && k.tested)) return;
    commit(
      {
        ...s,
        auxiliary: on
          ? s.auxiliary.filter((k) => !(k.bot === bot && k.name === name))
          : [...s.auxiliary, { bot, name }],
      },
      on ? "已取消样例选用。" : "已加入此 Bot 的样例辅助技能。",
    );
  }
  const common = { s, bot, edit };
  const headingAction =
    tab === "seats"
      ? { label: "增加岗位", action: () => edit({ kind: "seat" }) }
      : tab === "templates"
        ? { label: "新建模板", action: () => edit({ kind: "template" }) }
        : tab === "skills"
          ? { label: "提出技能建议", action: () => edit({ kind: "skill" }) }
          : tab === "rules"
            ? { label: "起草规范", action: () => edit({ kind: "rule" }) }
            : null;
  return (
    <div className="role-workbench">
      <header className="rw-top">
        <button type="button" className="rw-back" onClick={onExit}>
          <ArrowLeft />
          返回实际岗位
        </button>
        <div className="rw-preview">
          <span>方案演练</span>
          <label htmlFor={`${fieldId}-actor`}>
            模拟身份
            <OptionSelect
              id={`${fieldId}-actor`}
              aria-label="模拟身份"
              value={actor}
              onValueChange={(value) => {
                setActor(value);
                setForm(null);
                setRev(undefined);
                setNotice("");
              }}
              options={(Object.keys(people) as Actor[]).map((value) => ({
                value,
                label: people[value],
              }))}
              className="w-auto"
            />
          </label>
        </div>
      </header>
      <div className="rw-layout">
        <aside className="rw-side">
          <div className="rw-identity">
            <div className="rw-face">
              <img src="/yansheng/torchling-flame-v1.png" alt="" />
            </div>
            <div>
              <label htmlFor="rw-bot">示例 Bot</label>
              <OptionSelect
                aria-label="示例 Bot"
                value={bot}
                onValueChange={(value) => {
                  setBot(value);
                  go("seats");
                }}
                options={(Object.keys(bots) as BotKey[]).map((value) => ({
                  value,
                  label: bots[value],
                }))}
                id="rw-bot"
              />
            </div>
          </div>
          <nav aria-label="岗位工作台导航">
            {tabs.map((item) => (
              <button
                type="button"
                key={item.key}
                aria-current={tab === item.key ? "page" : undefined}
                onClick={() => go(item.key)}
              >
                <item.icon />
                {item.label}
              </button>
            ))}
          </nav>
          <div className="rw-side-note">
            <small>演示环境</small>
            <p>使用虚构身份和记录。操作只保存在此浏览器标签页。</p>
          </div>
        </aside>
        <main className="rw-main" key={bot + tab + String(!!form)}>
          <div className="rw-frame">
            {notice && (
              <p role="status" className="rw-notice">
                <Check />
                {notice}
              </p>
            )}
            {form ? (
              <ChangeForm
                key={JSON.stringify(form) + rev?.id}
                {...common}
                actor={actor}
                edit={form}
                previous={rev}
                cancel={() => {
                  setForm(null);
                  setRev(undefined);
                }}
                onSubmit={file}
              />
            ) : (
              <>
                <div className="rw-heading">
                  <div>
                    <p className="rw-crumb">
                      {bots[bot]} <ChevronRight /> 岗位与规范
                    </p>
                    <h1>{ts.label}</h1>
                    <p className="rw-muted">{descriptions[tab]}</p>
                  </div>
                  {headingAction && (
                    <Button onClick={headingAction.action}>
                      <Plus />
                      {headingAction.label}
                    </Button>
                  )}
                </div>
                {tab === "seats" && (
                  <>
                    <div className="rw-stats">
                      {(
                        [
                          { label: "有效任职", value: roles.length, to: "seats" },
                          { label: "适用规范", value: applicable(s, bot).length, to: "rules" },
                          { label: "可见待办", value: mine.length, to: "records" },
                        ] as const
                      ).map((k) => (
                        <button type="button" key={k.to} onClick={() => go(k.to)}>
                          <small>{k.label}</small>
                          <b>{k.value}</b>
                        </button>
                      ))}
                    </div>
                    <div className="rw-columns">
                      <div>
                        <h2>我的岗位</h2>
                        <div className="rw-list">
                          {active.map((a) => (
                            <Fold
                              key={a.id}
                              title={roleFor(s, a).name}
                              meta={
                                <>
                                  {a.type}岗位
                                  <span className="ms-2 text-muted-foreground">{a.scope}</span>
                                  <span className="ms-2 text-muted-foreground">{seatState(a)}</span>
                                </>
                              }
                            >
                              <p>{roleFor(s, a).goal}</p>
                              <dl className="rw-facts">
                                <div>
                                  <dt>任职期间</dt>
                                  <dd>
                                    {a.start} 至 {a.end || "长期"}
                                  </dd>
                                </div>
                                <div>
                                  <dt>批准人</dt>
                                  <dd>{a.approver}</dd>
                                </div>
                                <div>
                                  <dt>岗位依据</dt>
                                  <dd>
                                    模板 v{a.version}
                                    <span className="ms-2 text-muted-foreground">
                                      {roleFor(s, a).output}
                                    </span>
                                  </dd>
                                </div>
                              </dl>
                              <div className="rw-actions">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => edit({ kind: "seat", seat: a })}
                                >
                                  调整任职
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => edit({ kind: "seat", seat: a, release: true })}
                                >
                                  申请释放
                                </Button>
                              </div>
                            </Fold>
                          ))}
                          {!active.length && (
                            <p className="rw-empty">目前没有有效或待生效的任职。</p>
                          )}
                        </div>
                        {inactive.length > 0 && (
                          <>
                            <button
                              type="button"
                              className="rw-text"
                              aria-expanded={history}
                              onClick={() => setHistory(!history)}
                            >
                              历史任职（{inactive.length}）
                            </button>
                            {history &&
                              inactive.map((a) => (
                                <p key={a.id}>
                                  {roleFor(s, a).name}
                                  <span className="ms-2 text-muted-foreground">{seatState(a)}</span>
                                  <span className="ms-2 text-muted-foreground">{a.scope}</span>
                                </p>
                              ))}
                          </>
                        )}
                        <h2>目标与团队</h2>
                        <div className="rw-goal">
                          <Network />
                          <div>
                            <h3>按目标组队</h3>
                            <p>从交付目标出发，建议负责人、协作 Bot 与岗位组合。</p>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => edit({ kind: "team" })}
                            >
                              拟定组队方案
                              <ArrowRight />
                            </Button>
                          </div>
                        </div>
                        {s.teams
                          .filter((t) => t.members.some((m) => m.bot === bot))
                          .map((t) => (
                            <Fold
                              key={t.ticket}
                              title={t.goal}
                              meta={
                                <>
                                  {t.scope}
                                  <span className="ms-2 text-muted-foreground">{t.term}团队</span>
                                </>
                              }
                            >
                              <p>交付物　{t.output}</p>
                              {t.members.map((m) => (
                                <p key={m.bot + m.role}>
                                  {bots[m.bot]}
                                  <span className="ms-2 text-muted-foreground">
                                    {m.responsibility}
                                  </span>
                                </p>
                              ))}
                            </Fold>
                          ))}
                      </div>
                      <aside className="rw-context">
                        <div className="rw-context-title">
                          <ClipboardList />
                          <h2>执行上下文</h2>
                        </div>
                        <Trial s={s} bot={bot} />
                      </aside>
                    </div>
                  </>
                )}
                {tab === "templates" && <Templates {...common} />}
                {tab === "rules" && <Standards {...common} />}
                {tab === "skills" && <Skills {...common} choose={choose} />}
                {tab === "records" && (
                  <Records
                    key={`${actor}-${String(viewing)}`}
                    {...common}
                    actor={actor}
                    focus={focus}
                    select={setFocus}
                    commit={commit}
                    revise={(e, r) => {
                      if (belongs(r, actor, bot)) edit(e, r);
                    }}
                  />
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
