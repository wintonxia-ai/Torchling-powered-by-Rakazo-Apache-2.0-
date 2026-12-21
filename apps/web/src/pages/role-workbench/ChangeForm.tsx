import { Button, FieldError, FieldLabel, OptionSelect } from "@rakazo/ui-web";
import { ArrowLeft, ArrowRight, GitPullRequest } from "lucide-react";
import type { FormEvent, ReactNode } from "react";
import { useId, useState } from "react";
import type {
  Actor,
  BotKey,
  Change,
  Ledger,
  Member,
  Request,
  Rule,
  RuleLevel,
  Scope,
  Seat,
  Skill,
  Team,
  Template,
  Tenure,
} from "./ledger";
import {
  activeSeats,
  bots,
  latest,
  people,
  roleFor,
  scopes,
  splitNames,
  teamPlan,
  today,
  uid,
} from "./ledger";

export type Edit =
  | { kind: "seat"; seat?: Seat; release?: boolean; role?: string }
  | { kind: "template"; template?: Template }
  | { kind: "rule"; rule?: Rule }
  | { kind: "skill"; name?: string; operation?: "新增" | "修改" | "测试" }
  | { kind: "team" };
export function editFor(c: Change): Edit {
  if ("seat" in c) return { kind: "seat", seat: c.seat, release: c.kind === "释放任职" };
  if (c.kind === "模板版本") return { kind: "template", template: c.template };
  if (c.kind === "规范版本") return { kind: "rule", rule: c.rule };
  if (c.kind === "技能建议") return { kind: "skill", name: c.skill.name, operation: c.operation };
  return { kind: "team" };
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <FieldLabel className="rw-field grid w-full items-stretch">
      <span>{label}</span>
      {children}
    </FieldLabel>
  );
}
const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const area = (name: string, value = "", required = true) => (
  <textarea name={name} rows={2} required={required} defaultValue={value} />
);
export function ChangeForm({
  edit,
  s,
  bot,
  actor,
  previous,
  cancel,
  onSubmit,
}: {
  edit: Edit;
  s: Ledger;
  bot: BotKey;
  actor: Actor;
  previous?: Request;
  cancel: () => void;
  onSubmit: (c: Change, by: string, reason: string) => void;
}) {
  const formId = useId();
  const roles = latest(s.templates),
    saved = previous?.change;
  const seat = edit.kind === "seat" ? edit.seat : undefined;
  const template = edit.kind === "template" ? edit.template : undefined;
  const rule = edit.kind === "rule" ? edit.rule : undefined;
  const team = saved?.kind === "组建团队" ? saved.team : undefined;
  const [kind, setKind] = useState<Tenure>(seat?.type ?? "项目");
  const [term, setTerm] = useState<Team["term"]>(team?.term ?? "项目");
  const [goal, setGoal] = useState(team?.goal ?? "");
  const [output, setOutput] = useState(team?.output ?? "");
  const [members, setMembers] = useState<Member[]>(team?.members ?? []);
  const [level, setLevel] = useState<RuleLevel>(rule?.level ?? "企业");
  const [operation, setOperation] = useState<"新增" | "修改" | "测试">(
    edit.kind === "skill" ? (edit.operation ?? "新增") : "新增",
  );
  const [skillName, setSkillName] = useState(edit.kind === "skill" ? (edit.name ?? "") : "");
  const [error, setError] = useState("");
  const roleOptions = roles.map((t) => ({ value: t.id, label: `${t.name} v${t.version}` }));
  const [role, setRole] = useState(
    seat?.role ?? (edit.kind === "seat" ? (edit.role ?? "ROLE-002") : rule?.role || "ROLE-001"),
  );
  const [scope, setScope] = useState<Scope>(seat?.scope ?? rule?.scope ?? scopes[1]);
  const scopeOptions = scopes
    .filter((value) => edit.kind !== "seat" || bot === "chief" || value !== scopes[0])
    .map((value) => ({ value, label: value }));
  const simulatesBot = bot === "chief" ? actor === "employee" : actor === "steward";
  const srcBy = edit.kind === "team" && simulatesBot ? bots[bot] : people[actor];
  const [by, setBy] = useState(previous?.by ?? srcBy);
  const adjusting = !!seat && s.seats.some((a) => a.id === seat.id);
  const title =
    edit.kind === "seat"
      ? edit.release
        ? "申请释放岗位"
        : adjusting
          ? "申请调整任职"
          : "申请增加岗位"
      : edit.kind === "team"
        ? "按目标组队"
        : edit.kind === "skill"
          ? "提出技能建议"
          : edit.kind === "rule"
            ? rule
              ? "修订规范"
              : "起草规范"
            : template
              ? "修订岗位模板"
              : "新建岗位模板";
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    try {
      const f = new FormData(e.currentTarget);
      let c: Change;
      if (edit.kind === "seat") {
        if (edit.release && seat) c = { kind: "释放任职", seat };
        else {
          const t = roles.find((t) => t.id === role);
          if (!t) throw Error("请选择岗位模板。");
          c = {
            kind: adjusting ? "调整任职" : "增加任职",
            seat: {
              id: seat?.id ?? uid(),
              bot: seat?.bot ?? bot,
              role: t.id,
              version: t.version,
              type: kind,
              scope,
              start: field(f, "start"),
              end: field(f, "end"),
              approver: "",
              released: false,
            },
          };
        }
      } else if (edit.kind === "template") {
        const id = template?.id ?? uid(),
          current = roles.find((t) => t.id === id);
        const required = splitNames(field(f, "required")),
          recommended = splitNames(field(f, "recommended"));
        if (required.some((n) => recommended.includes(n)))
          throw Error("同一技能只需在必需或推荐中选择一处。");
        c = {
          kind: "模板版本",
          template: {
            id,
            version: (current?.version ?? 0) + 1,
            name: field(f, "name"),
            goal: field(f, "goal"),
            duties: field(f, "duties"),
            output: field(f, "output"),
            boundary: field(f, "boundary"),
            required,
            recommended,
            partners: f.getAll("partners").map(String),
          },
        };
      } else if (edit.kind === "rule") {
        const id = rule?.id ?? uid(),
          current = latest(s.rules).find((r) => r.id === id);
        c = {
          kind: "规范版本",
          rule: {
            id,
            version: (current?.version ?? 0) + 1,
            name: field(f, "name"),
            level,
            role: level === "岗位" ? role : "",
            scope: level === "专项" ? scope : scopes[2],
            body: field(f, "body"),
          },
        };
      } else if (edit.kind === "skill") {
        const n = skillName.trim(),
          current = s.skills.find((k) => k.name === n);
        const skill: Skill = {
          name: n,
          version: (current?.version ?? 0) + (operation === "测试" ? 0 : 1),
          method: operation === "测试" ? (current?.method ?? "") : field(f, "method"),
          tested: false,
        };
        const sample =
          operation === "测试"
            ? {
                input: field(f, "sample"),
                expected: field(f, "expected"),
                observed: field(f, "observed"),
              }
            : undefined;
        c = { kind: "技能建议", bot, operation, skill, sample };
      } else {
        if (!members.length) throw Error("请先生成分工草案，再核对人选和岗位。");
        if (new Set(members.map((m) => `${m.bot}:${m.role}`)).size !== members.length)
          throw Error("同一 Bot 的同一岗位请只保留一次。");
        c = {
          kind: "组建团队",
          team: {
            goal: goal.trim(),
            output: output.trim(),
            scope: scopes[1],
            end: term === "长期" ? "" : field(f, "end"),
            term,
            members,
          },
        };
      }
      onSubmit(c, by, field(f, "reason"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "请核对申请内容。");
    }
  }
  return (
    <section className="rw-editor" aria-label={title}>
      <Button size="sm" variant="ghost" onClick={cancel}>
        <ArrowLeft />
        返回
      </Button>
      <h1>{title}</h1>
      <form id={formId} onSubmit={send}>
        {edit.kind === "seat" &&
          (edit.release && seat ? (
            <p>
              {bots[seat.bot]}
              <span className="ms-2 text-muted-foreground">{roleFor(s, seat).name}</span>
              <span className="ms-2 text-muted-foreground">{seat.scope}</span>
            </p>
          ) : (
            <>
              <Field label="岗位模板">
                <OptionSelect
                  aria-label="岗位模板"
                  value={role}
                  onValueChange={setRole}
                  options={roleOptions}
                />
              </Field>
              <div className="rw-pair">
                <Field label="岗位类型">
                  <OptionSelect
                    aria-label="岗位类型"
                    value={kind}
                    onValueChange={setKind}
                    options={(["长期", "项目", "临时"] as const).map((value) => ({
                      value,
                      label: value,
                    }))}
                  />
                </Field>
                <Field label="任职范围">
                  <OptionSelect
                    aria-label="任职范围"
                    value={scope}
                    onValueChange={setScope}
                    options={scopeOptions}
                  />
                </Field>
              </div>
              <div className="rw-pair">
                <Field label="生效日期">
                  <input type="date" name="start" required defaultValue={seat?.start ?? today()} />
                </Field>
                <Field label={kind === "长期" ? "截止日期（选填）" : "截止日期"}>
                  <input
                    type="date"
                    name="end"
                    required={kind !== "长期"}
                    defaultValue={seat?.end ?? ""}
                  />
                </Field>
              </div>
            </>
          ))}
        {edit.kind === "template" && (
          <>
            <Field label="模板名称">
              <input name="name" required defaultValue={template?.name} />
            </Field>
            <Field label="工作目标">{area("goal", template?.goal)}</Field>
            <Field label="职责">{area("duties", template?.duties)}</Field>
            <div className="rw-pair">
              <Field label="交付物">{area("output", template?.output)}</Field>
              <Field label="决策边界">{area("boundary", template?.boundary)}</Field>
            </div>
            <div className="rw-pair">
              <Field label="必需技能（顿号分隔）">
                <input name="required" defaultValue={template?.required.join("、")} />
              </Field>
              <Field label="推荐技能（顿号分隔）">
                <input name="recommended" defaultValue={template?.recommended.join("、")} />
              </Field>
            </div>
            <details>
              <summary>协作岗位</summary>
              <div className="rw-checks">
                {roles
                  .filter((t) => t.id !== template?.id)
                  .map((t) => (
                    <label key={t.id}>
                      <input
                        type="checkbox"
                        name="partners"
                        value={t.id}
                        defaultChecked={template?.partners.includes(t.id)}
                      />
                      {t.name}
                    </label>
                  ))}
              </div>
            </details>
          </>
        )}
        {edit.kind === "rule" && (
          <>
            <Field label="规范名称">
              <input name="name" required defaultValue={rule?.name} />
            </Field>
            <div className="rw-pair">
              <Field label="适用层级">
                <OptionSelect
                  aria-label="适用层级"
                  value={level}
                  onValueChange={setLevel}
                  options={(["企业", "岗位", "专项"] as const).map((value) => ({
                    value,
                    label: value,
                  }))}
                />
              </Field>
              {level === "岗位" && (
                <Field label="适用岗位">
                  <OptionSelect
                    aria-label="适用岗位"
                    value={role}
                    onValueChange={setRole}
                    options={roleOptions}
                  />
                </Field>
              )}
              {level === "专项" && (
                <Field label="适用范围">
                  <OptionSelect
                    aria-label="适用范围"
                    value={scope}
                    onValueChange={setScope}
                    options={scopeOptions}
                  />
                </Field>
              )}
            </div>
            <Field label="规范正文">{area("body", rule?.body)}</Field>
          </>
        )}
        {edit.kind === "skill" && (
          <>
            <Field label="建议类型">
              <OptionSelect
                aria-label="建议类型"
                value={operation}
                onValueChange={(v) => {
                  setOperation(v);
                  setSkillName("");
                }}
                options={(["新增", "修改", "测试"] as const).map((value) => ({
                  value,
                  label: value,
                }))}
              />
            </Field>
            <Field label="技能名称">
              {operation === "新增" ? (
                <input required value={skillName} onChange={(e) => setSkillName(e.target.value)} />
              ) : (
                <OptionSelect
                  aria-label="技能名称"
                  value={skillName || null}
                  onValueChange={setSkillName}
                  options={s.skills.map((k) => ({ value: k.name, label: k.name }))}
                  required
                  placeholder="选择已登记技能"
                />
              )}
            </Field>
            {operation !== "测试" && (
              <Field label="工作方法与检查标准">
                <textarea
                  key={skillName && operation === "修改" ? skillName : "new"}
                  name="method"
                  rows={3}
                  required
                  defaultValue={
                    saved?.kind === "技能建议"
                      ? saved.skill.method
                      : s.skills.find((k) => k.name === skillName)?.method
                  }
                />
              </Field>
            )}
            {operation === "测试" && (
              <>
                <p className="rw-muted">
                  在本地对照预期与观察输出。真实技能测试须由运行器返回结果。
                </p>
                <Field label="样例输入">
                  {area("sample", saved?.kind === "技能建议" ? saved.sample?.input : "")}
                </Field>
                <div className="rw-pair">
                  <Field label="预期输出">
                    {area("expected", saved?.kind === "技能建议" ? saved.sample?.expected : "")}
                  </Field>
                  <Field label="样例观察输出">
                    {area("observed", saved?.kind === "技能建议" ? saved.sample?.observed : "")}
                  </Field>
                </div>
              </>
            )}
          </>
        )}
        {edit.kind === "team" && (
          <>
            <Field label="工作目标">
              <textarea
                required
                rows={2}
                value={goal}
                placeholder="例如：为 NexusOne 开发并验证一个交付接口"
                onChange={(e) => {
                  setGoal(e.target.value);
                  setMembers([]);
                }}
              />
            </Field>
            <Field label="验收交付物">
              <input
                required
                value={output}
                onChange={(e) => setOutput(e.target.value)}
                placeholder="例如：接口变更、验收记录和交接清单"
              />
            </Field>
            <div className="rw-pair">
              <Field label="团队期限">
                <OptionSelect
                  aria-label="团队期限"
                  value={term}
                  onValueChange={setTerm}
                  options={(["项目", "长期"] as const).map((value) => ({ value, label: value }))}
                />
              </Field>
              {term === "项目" && (
                <Field label="项目截止日期">
                  <input
                    name="end"
                    type="date"
                    required
                    min={today()}
                    defaultValue={team?.end ?? ""}
                  />
                </Field>
              )}
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!goal.trim() || !output.trim()}
              onClick={() => setMembers(teamPlan(goal))}
            >
              生成分工草案
              <ArrowRight />
            </Button>
            {!!members.length && (
              <div className="rw-subpanel">
                <h3>建议分工</h3>
                <p className="rw-muted">按目标关键词与样例岗位匹配。第一位对交付结果负责。</p>
                {members.map((m, i) => (
                  <div key={i} className="rw-member">
                    <div className="rw-pair">
                      <Field label={i === 0 ? "负责 Bot" : "协作 Bot"}>
                        <OptionSelect
                          aria-label={i === 0 ? "负责 Bot" : "协作 Bot"}
                          value={m.bot}
                          onValueChange={(bot) =>
                            setMembers(members.map((v, j) => (j === i ? { ...v, bot } : v)))
                          }
                          options={(Object.keys(bots) as BotKey[]).map((value) => ({
                            value,
                            label: bots[value],
                          }))}
                        />
                      </Field>
                      <Field label="承担岗位">
                        <OptionSelect
                          aria-label="承担岗位"
                          value={m.role}
                          onValueChange={(role) =>
                            setMembers(members.map((v, j) => (j === i ? { ...v, role } : v)))
                          }
                          options={roleOptions}
                        />
                      </Field>
                    </div>
                    <Field label="本次任务职责">
                      <input
                        required
                        value={m.responsibility}
                        onChange={(e) =>
                          setMembers(
                            members.map((v, j) =>
                              j === i ? { ...v, responsibility: e.target.value } : v,
                            ),
                          )
                        }
                      />
                    </Field>
                    <small>
                      {activeSeats(s, m.bot).some((a) => a.role === m.role && a.scope !== scopes[0])
                        ? "沿用现有任职"
                        : "需确认项目任职"}{" "}
                      <span className="ms-2 text-muted-foreground">
                        必需技能：{roles.find((t) => t.id === m.role)?.required.join("、") || "无"}
                      </span>
                    </small>
                  </div>
                ))}
                <p className="rw-muted">
                  项目分工提交负责人确认。涉及公共 Bot
                  新任命、关键岗位或长期团队时进入正式任命流程。工具授权按任务核验。
                </p>
              </div>
            )}
          </>
        )}
        <div className="rw-divider" />
        <Field label="提案人">
          <OptionSelect
            aria-label="提案人"
            value={by}
            onValueChange={setBy}
            options={[
              ...new Set([
                people[actor],
                ...(simulatesBot ? [bots[bot]] : []),
                ...(previous ? [previous.by] : []),
              ]),
            ].map((value) => ({ value, label: value }))}
            disabled={!!previous}
          />
        </Field>
        <Field label="变更理由">{area("reason", previous?.reason)}</Field>
        {error && <FieldError>{error}</FieldError>}
        <Button type="submit">
          <GitPullRequest />
          提交变更单
        </Button>
      </form>
    </section>
  );
}
