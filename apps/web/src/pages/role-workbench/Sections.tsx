import { Button, OptionSelect } from "@rakazo/ui-web";
import { ArrowRight, ChevronDown, FileCheck2, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Notice } from "../../components/Notice";
import type { Edit } from "./ChangeForm";
import { editFor, Field } from "./ChangeForm";
import type { Actor, BotKey, Change, Ledger, Request, Rule, Template } from "./ledger";
import {
  activeSeats,
  applicable,
  bots,
  decision,
  latest,
  matchesExample,
  people,
  roleFor,
  seatState,
  skillPlan,
} from "./ledger";

export function Fold({
  title,
  meta,
  children,
  open = false,
}: {
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <details className="rw-fold" open={open || undefined}>
      <summary>
        <span>
          <strong>{title}</strong>
          {meta && <small>{meta}</small>}
        </span>
        <ChevronDown aria-hidden="true" />
      </summary>
      <div className="rw-fold-body">{children}</div>
    </details>
  );
}
function Facts({ entries }: { entries: [string, string][] }) {
  return (
    <dl className="rw-facts">
      {entries.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v || "无"}</dd>
        </div>
      ))}
    </dl>
  );
}
function templateFacts(s: Ledger, t: Template): [string, string][] {
  return [
    ["工作目标", t.goal],
    ["岗位职责", t.duties],
    ["交付物", t.output],
    ["决策边界", t.boundary],
    ["必需技能", t.required.join("、")],
    ["推荐技能", t.recommended.join("、")],
    [
      "协作岗位",
      t.partners
        .map((k) => latest(s.templates).find((a) => a.id === k)?.name ?? "归档岗位")
        .join("、"),
    ],
  ];
}
function ruleFacts(s: Ledger, r: Rule): [string, string][] {
  return [
    ["规范层级", r.level],
    [
      "适用范围",
      r.level === "岗位"
        ? (latest(s.templates).find((t) => t.id === r.role)?.name ?? "")
        : r.level === "专项"
          ? r.scope
          : "企业内全部 Bot，含私人 Bot",
    ],
    ["规范正文", r.body],
  ];
}
type Common = { s: Ledger; bot: BotKey; edit: (e: Edit) => void };
export function Templates({ s, edit }: Common) {
  const [q, setQ] = useState("");
  const roles = latest(s.templates).filter((t) => (t.name + t.goal).includes(q.trim()));
  return (
    <>
      <div className="rw-search">
        <input
          aria-label="搜索岗位模板"
          type="search"
          placeholder="搜索名称或工作目标"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="rw-list">
        {roles.map((t) => (
          <Fold
            key={t.id}
            title={t.name}
            meta={
              <>
                v{t.version}
                <span className="ms-2 text-muted-foreground">{t.goal}</span>
              </>
            }
          >
            <Facts entries={templateFacts(s, t)} />
            <div className="rw-actions">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => edit({ kind: "seat", role: t.id })}
              >
                <Plus />
                用此模板申请任职
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => edit({ kind: "template", template: t })}
              >
                修订模板
              </Button>
            </div>
            {s.templates
              .filter((v) => v.id === t.id && v.version < t.version)
              .map((v) => (
                <Fold key={v.version} title={`历史版本 v${v.version}`}>
                  <Facts entries={templateFacts(s, v)} />
                </Fold>
              ))}
          </Fold>
        ))}
      </div>
      {!roles.length && <p className="rw-muted">没有匹配的岗位模板。</p>}
    </>
  );
}
export function Standards({ s, bot, edit }: Common) {
  const [all, setAll] = useState(false);
  const current = applicable(s, bot),
    rules = all ? latest(s.rules) : current;
  return (
    <>
      <div className="rw-segment">
        <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>
          适用于此 Bot
        </button>
        <button type="button" aria-pressed={all} onClick={() => setAll(true)}>
          规范库
        </button>
      </div>
      <div className="rw-list">
        {rules.map((r) => (
          <Fold
            key={r.id}
            title={r.name}
            meta={
              <>
                {r.level}规范<span className="ms-2 text-muted-foreground">v{r.version}</span>
                <span className="ms-2 text-muted-foreground">已发布</span>
              </>
            }
          >
            <Facts entries={ruleFacts(s, r)} />
            <Button size="sm" variant="secondary" onClick={() => edit({ kind: "rule", rule: r })}>
              提出规范修订
            </Button>
            {s.rules
              .filter((v) => v.id === r.id && v.version < r.version)
              .map((v) => (
                <Fold key={v.version} title={`历史版本 v${v.version}`}>
                  <Facts entries={ruleFacts(s, v)} />
                </Fold>
              ))}
          </Fold>
        ))}
      </div>
    </>
  );
}
export function Skills({ s, bot, edit, choose }: Common & { choose: (name: string) => void }) {
  const { roles, required, recommended, missing } = skillPlan(s, bot);
  const selected = s.auxiliary.filter((k) => k.bot === bot).map((k) => k.name);
  return (
    <>
      <h2>岗位必需</h2>
      <div className="rw-list">
        {required.length ? (
          required.map((n) => {
            const absent = missing.includes(n),
              sk = s.skills.find((k) => k.name === n);
            return (
              <div className="rw-line" key={n}>
                <div>
                  <strong>{n}</strong>
                  <small>
                    {roles
                      .filter((t) => t.required.includes(n))
                      .map((t) => t.name)
                      .join("、")}
                  </small>
                </div>
                <span className={absent ? "rw-warn" : "rw-muted"}>
                  {absent ? "待补齐" : "执行前自动装载"}
                </span>
                {absent && (
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() =>
                      edit({ kind: "skill", name: n, operation: sk ? "测试" : "新增" })
                    }
                  >
                    {sk ? "申请测试" : "建议新增"}
                  </Button>
                )}
              </div>
            );
          })
        ) : (
          <p className="rw-empty">当前岗位未指定必需技能。</p>
        )}
      </div>
      <h2>推荐与辅助技能</h2>
      <p className="rw-muted">模拟 Bot 可选用已通过样例测试的辅助技能。</p>
      <div className="rw-list">
        {[...new Set([...recommended, ...selected])].map((n) => {
          const sk = s.skills.find((k) => k.name === n),
            on = selected.includes(n);
          return (
            <div className="rw-line" key={n}>
              <strong>{n}</strong>
              <Button
                size="xs"
                variant="secondary"
                onClick={() =>
                  on || sk?.tested
                    ? choose(n)
                    : edit({ kind: "skill", name: n, operation: sk ? "测试" : "新增" })
                }
              >
                {on ? "取消选用" : sk?.tested ? "Bot 选用" : sk ? "申请测试" : "建议新增"}
              </Button>
            </div>
          );
        })}
        {!recommended.length && !selected.length && (
          <p className="rw-empty">当前岗位未配置推荐技能。</p>
        )}
      </div>
      <h2>技能目录</h2>
      <div className="rw-list">
        {s.skills.map((k) => (
          <Fold
            key={k.name}
            title={k.name}
            meta={
              <>
                v{k.version}
                <span className="ms-2 text-muted-foreground">
                  {k.tested
                    ? "样例测试通过"
                    : k.lastResult === "未通过"
                      ? "样例测试未通过"
                      : "待测试"}
                </span>
              </>
            }
          >
            <p>{k.method}</p>
            <div className="rw-actions">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => edit({ kind: "skill", name: k.name, operation: "修改" })}
              >
                建议修改
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => edit({ kind: "skill", name: k.name, operation: "测试" })}
              >
                建议测试
              </Button>
            </div>
          </Fold>
        ))}
      </div>
    </>
  );
}
function changeFacts(s: Ledger, c: Change): [string, string][] {
  if ("seat" in c)
    return [
      ["Bot", bots[c.seat.bot]],
      ["岗位", `${roleFor(s, c.seat).name} v${c.seat.version}`],
      ["类型", c.seat.type],
      ["范围", c.seat.scope],
      ["任职期间", `${c.seat.start} 至 ${c.seat.end || "长期"}`],
    ];
  if (c.kind === "规范版本") return ruleFacts(s, c.rule);
  if (c.kind === "模板版本") return templateFacts(s, c.template);
  if (c.kind === "技能建议") {
    const facts: [string, string][] = [
      ["建议", `${c.operation}技能「${c.skill.name}」`],
      ["方法与检查标准", c.skill.method],
    ];
    if (c.sample)
      facts.push(
        ["样例输入", c.sample.input],
        ["预期输出", c.sample.expected],
        ["观察输出", c.sample.observed],
        ["本地样例比对", matchesExample(c.sample) ? "通过" : "未通过"],
      );
    return facts;
  }
  return [
    ["目标", c.team.goal],
    ["验收交付物", c.team.output],
    ["范围", c.team.scope],
    ["期限", c.team.end || "长期"],
    ...c.team.members.map((m, i): [string, string] => [
      `${i ? "协作" : "负责"} ${i + 1} ${bots[m.bot]}`,
      (latest(s.templates).find((t) => t.id === m.role)?.name ?? "") +
        "（" +
        m.responsibility +
        "）",
    ]),
  ];
}
export function belongs(r: Request, actor: Actor, bot: BotKey) {
  return (
    r.by === people[actor] ||
    (r.by === bots[bot] && (bot === "chief" ? actor === "employee" : actor === "steward"))
  );
}
export function visible(r: Request, actor: Actor, bot: BotKey) {
  return belongs(r, actor, bot) || r.steps.some((step) => step.actor === actor);
}
function Diff({ s, c }: { s: Ledger; c: Change }) {
  if (c.kind !== "规范版本" && c.kind !== "模板版本") return <Facts entries={changeFacts(s, c)} />;
  const old =
    c.kind === "规范版本"
      ? s.rules.find((v) => v.id === c.rule.id && v.version === c.rule.version - 1)
      : s.templates.find((v) => v.id === c.template.id && v.version === c.template.version - 1);
  if (!old) return <Facts entries={changeFacts(s, c)} />;
  const before = "body" in old ? ruleFacts(s, old) : templateFacts(s, old);
  const fields = changeFacts(s, c);
  const previousName = old.name,
    currentName = c.kind === "规范版本" ? c.rule.name : c.template.name;
  const diffs = [
    ["名称", previousName, currentName],
    ...fields.map(([k, v]) => [k, before.find((it) => it[0] === k)?.[1] ?? "", v]),
  ].filter(([, a, b]) => a !== b);
  return (
    <div className="rw-diff">
      {diffs.length ? (
        diffs.map(([k, a, b]) => (
          <div key={k}>
            <strong>{k}</strong>
            <small>现行版本</small>
            <p>{a || "无"}</p>
            <small>提案版本</small>
            <p>{b || "无"}</p>
          </div>
        ))
      ) : (
        <p>该提案沿用原版本内容。</p>
      )}
    </div>
  );
}
export function Records({
  s,
  actor,
  bot,
  focus,
  select,
  commit,
  revise,
}: {
  s: Ledger;
  actor: Actor;
  bot: BotKey;
  focus: string | null;
  select: (id: string | null) => void;
  commit: (s: Ledger, msg: string) => void;
  revise: (edit: Edit, r: Request) => void;
}) {
  const [mine, setMine] = useState(false),
    [note, setNote] = useState(""),
    [error, setError] = useState("");
  const list = s.requests.filter((r) => visible(r, actor, bot));
  const r = list.find((v) => v.id === focus);
  function handle(r: Request, action: "通过" | "退回" | "拒绝") {
    try {
      const next = decision(s, r.id, actor, action, note);
      setError("");
      setNote("");
      commit(next, "处理结果已记入本页变更记录。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法处理。");
    }
  }
  if (r) {
    const step = r.steps[r.cursor],
      can = r.state === "待处理" && step?.actor === actor;
    return (
      <>
        <Button size="sm" variant="ghost" onClick={() => select(null)}>
          返回变更列表
        </Button>
        <h2>{r.title}</h2>
        <p className="rw-muted">
          {r.change.kind}
          <span className="mx-2">{r.by} 提案</span>
          {r.state === "待处理" ? `等待${people[step!.actor]}${step!.action}` : r.state}
        </p>
        <h3>变更内容</h3>
        <Diff s={s} c={r.change} />
        <p>理由　{r.reason}</p>
        <h3>处理流程</h3>
        <ol className="rw-process">
          {r.steps.map((v, i) => (
            <li key={i} aria-current={i === r.cursor && r.state === "待处理" ? "step" : undefined}>
              <span>{v.action}</span>
              <small>{people[v.actor]}</small>
            </li>
          ))}
        </ol>
        {can && (
          <div className="rw-decision">
            <Field label="处理意见">
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="退回或拒绝时请填写理由"
              />
            </Field>
            <div className="rw-actions">
              <Button size="sm" onClick={() => handle(r, "通过")}>
                {step!.action}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => handle(r, "退回")}>
                退回修改
              </Button>
              <Button size="sm" variant="ghost" onClick={() => handle(r, "拒绝")}>
                拒绝
              </Button>
            </div>
          </div>
        )}
        {r.state === "已退回" && belongs(r, actor, bot) && (
          <Button size="sm" onClick={() => revise(editFor(r.change), r)}>
            修订后重新提交
          </Button>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        <h3>办理记录</h3>
        <ol className="rw-timeline">
          {r.events.map((ev, i) => (
            <li key={i}>
              <strong>{ev.text}</strong>
              <small>
                <span className="me-2">{ev.who}</span>
                {new Date(ev.at).toLocaleString("zh-CN", {
                  timeZone: "Asia/Shanghai",
                  hour12: false,
                })}
              </small>
              {ev.note && <p>{ev.note}</p>}
              {ev.proposal && (
                <Fold title="查看本次提交内容">
                  <Facts entries={changeFacts(s, ev.proposal)} />
                </Fold>
              )}
            </li>
          ))}
        </ol>
      </>
    );
  }
  const items = list.filter(
    (v) => !mine || (v.state === "待处理" && v.steps[v.cursor]?.actor === actor),
  );
  return (
    <>
      <div className="rw-segment">
        <button type="button" aria-pressed={!mine} onClick={() => setMine(false)}>
          全部可见记录
        </button>
        <button type="button" aria-pressed={mine} onClick={() => setMine(true)}>
          待我确认
        </button>
      </div>
      <div className="rw-list">
        {items.length ? (
          items.map((v) => (
            <button
              type="button"
              className="rw-record"
              key={v.id}
              onClick={() => {
                setNote("");
                setError("");
                select(v.id);
              }}
            >
              <FileCheck2 />
              <span>
                <strong>{v.title}</strong>
                <small>
                  {v.change.kind}
                  <span className="ms-2 text-muted-foreground">{v.by}</span>
                </small>
              </span>
              <em>{v.state === "待处理" ? `待${v.steps[v.cursor]!.action}` : v.state}</em>
              <ArrowRight />
            </button>
          ))
        ) : (
          <p className="rw-empty">
            {mine
              ? "当前身份没有待办。"
              : "还没有可见的变更单。可从任职、模板、技能或规范发起提案。"}
          </p>
        )}
      </div>
    </>
  );
}
export function Trial({ s, bot }: { s: Ledger; bot: BotKey }) {
  const [selected, setSelected] = useState(""),
    [ran, setRan] = useState(false);
  const tasks = [
    ...s.teams.flatMap((t) =>
      t.members.flatMap((m, i) =>
        m.bot === bot
          ? [
              {
                id: `${t.ticket}-${i}`,
                seatId: t.seats[i],
                title: `${t.goal}（${m.responsibility}）`,
                output: t.output,
                scope: t.scope,
              },
            ]
          : [],
      ),
    ),
    ...activeSeats(s, bot).map((a) => ({
      id: a.id,
      seatId: a.id,
      title: `${roleFor(s, a).name}交付预检`,
      output: roleFor(s, a).output,
      scope: a.scope,
    })),
  ];
  const task = tasks.find((t) => t.id === selected) ?? tasks[0];
  const seat = s.seats.find((a) => a.id === task?.seatId),
    role = seat && roleFor(s, seat);
  const required = role?.required ?? [],
    loaded = required.filter((n) =>
      s.skills.some((k) => k.name === n && k.tested && k.method.trim()),
    ),
    missing = required.filter((n) => !loaded.includes(n));
  const rules = latest(s.rules).filter(
    (r) =>
      r.level === "企业" || (r.level === "岗位" ? r.role === seat?.role : r.scope === task?.scope),
  );
  return (
    <div className="rw-trial">
      <h3>任务预检</h3>
      {tasks.length ? (
        <Field label="分工或样例任务">
          <OptionSelect
            aria-label="分工或样例任务"
            value={task?.id ?? null}
            onValueChange={(value) => {
              setSelected(value);
              setRan(false);
            }}
            options={tasks.map((t) => ({ value: t.id, label: t.title }))}
          />
        </Field>
      ) : (
        <p>尚无可用的任职或分工。</p>
      )}
      <Button size="sm" variant="secondary" disabled={!task} onClick={() => setRan(true)}>
        运行样例预检
      </Button>
      {ran && task && (
        <div role="status">
          <Facts
            entries={[
              ["任务交付物", task.output],
              ["使用岗位", role ? `${role.name} v${role.version}` : "已失效"],
              ["参与规范", rules.map((r) => `${r.name} v${r.version}`).join("、")],
              ["样例装载", loaded.join("、") || "无"],
              ["待补齐", missing.join("、") || "无"],
              ["GitHub 写入 / 服务器操作", "未获任务授权"],
              [
                "执行结果",
                !seat || seatState(seat) !== "有效任职"
                  ? "参与任职已失效，暂停该分工"
                  : missing.length
                    ? "必需技能缺失，暂停执行"
                    : "写入被阻止，需独立授权",
              ],
            ]}
          />
        </div>
      )}
    </div>
  );
}
