import catalog from "../../../../../yansheng/governance/role-templates.v1.json";

export const people = {
  employee: "林然 · 员工",
  lead: "陈宁 · NexusOne 项目负责人",
  steward: "沈禾 · 治理管理员",
  director: "任命批准人",
} as const;
export type Actor = keyof typeof people;
export const bots = { chief: "秘书1号", engineer: "砺行", reviewer: "蓝砚" } as const;
export type BotKey = keyof typeof bots;
export const scopes = ["我的私人工作台", "NexusOne 项目", "焱盛公共空间"] as const;
export type Scope = (typeof scopes)[number];
export type Tenure = "长期" | "项目" | "临时";
export type RuleLevel = "企业" | "岗位" | "专项";
export type Template = {
  id: string;
  version: number;
  name: string;
  duties: string;
  goal: string;
  output: string;
  boundary: string;
  required: string[];
  recommended: string[];
  partners: string[];
};
export type Seat = {
  id: string;
  bot: BotKey;
  role: string;
  version: number;
  type: Tenure;
  scope: Scope;
  start: string;
  end: string;
  approver: string;
  released: boolean;
};
export type Rule = {
  id: string;
  version: number;
  name: string;
  level: RuleLevel;
  role: string;
  scope: Scope;
  body: string;
};
export type Skill = {
  name: string;
  version: number;
  method: string;
  tested: boolean;
  lastResult?: "通过" | "未通过";
};
export type SkillExample = { input: string; expected: string; observed: string };
export const matchesExample = (sample?: SkillExample) =>
  !!sample?.input.trim() &&
  !!sample.expected.trim() &&
  sample.expected.trim() === sample.observed.trim();
export type Member = { bot: BotKey; role: string; responsibility: string };
export type Team = {
  goal: string;
  output: string;
  scope: Scope;
  end: string;
  term: "项目" | "长期";
  members: Member[];
};
export type Change =
  | { kind: "增加任职" | "调整任职"; seat: Seat }
  | { kind: "释放任职"; seat: Seat }
  | { kind: "模板版本"; template: Template }
  | { kind: "规范版本"; rule: Rule }
  | {
      kind: "技能建议";
      bot: BotKey;
      operation: "新增" | "修改" | "测试";
      skill: Skill;
      sample?: SkillExample;
    }
  | { kind: "组建团队"; team: Team };
type Step = { actor: Actor; action: string };
type Event = { who: string; at: string; text: string; note: string; proposal?: Change };
export type Request = {
  id: string;
  by: string;
  title: string;
  reason: string;
  change: Change;
  steps: Step[];
  cursor: number;
  state: "待处理" | "已完成" | "已退回" | "已拒绝";
  events: Event[];
  beforeSeat?: Seat;
};
export type Ledger = {
  seats: Seat[];
  templates: Template[];
  rules: Rule[];
  skills: Skill[];
  auxiliary: { bot: BotKey; name: string }[];
  requests: Request[];
  teams: (Team & { ticket: string; seats: string[] })[];
};
export function today(now = new Date()) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return parts;
}
export const uid = () => crypto.randomUUID();
export const splitNames = (value: string) => [
  ...new Set(
    value
      .split(/[、，,\n]/)
      .map((s) => s.trim())
      .filter(Boolean),
  ),
];
export function latest<T extends { id: string; version: number }>(records: T[]) {
  const map = new Map<string, T>();
  for (const item of records)
    if ((map.get(item.id)?.version ?? 0) < item.version) map.set(item.id, item);
  return [...map.values()];
}
export const roleFor = (s: Ledger, seat: Pick<Seat, "role" | "version">) =>
  s.templates.find((t) => t.id === seat.role && t.version === seat.version)!;
export function seatState(a: Seat, day = today()) {
  if (a.released) return "已释放";
  if (a.end && a.end < day) return "已到期";
  return a.start > day ? "待生效" : "有效任职";
}
export const activeSeats = (s: Ledger, bot: BotKey) =>
  s.seats.filter((a) => a.bot === bot && seatState(a) === "有效任职");
export function applicable(s: Ledger, bot: BotKey) {
  const seats = activeSeats(s, bot);
  return latest(s.rules).filter(
    (r) =>
      r.level === "企业" ||
      seats.some((a) => (r.level === "岗位" ? a.role === r.role : a.scope === r.scope)),
  );
}
export function skillPlan(s: Ledger, bot: BotKey) {
  const roles = activeSeats(s, bot).map((a) => roleFor(s, a));
  const required = [...new Set(roles.flatMap((r) => r.required))];
  const recommended = [...new Set(roles.flatMap((r) => r.recommended))].filter(
    (k) => !required.includes(k),
  );
  const missing = required.filter((k) => !s.skills.some((v) => v.name === k && v.tested));
  return { required, recommended, missing, roles };
}
export function initial(): Ledger {
  const required: Record<string, string[]> = {
    "ROLE-001": ["任务拆解"],
    "ROLE-002": ["项目规划", "任务拆解"],
    "ROLE-005": ["代码评审"],
    "ROLE-007": ["验收设计"],
    "ROLE-010": ["任命核验"],
  };
  const templates = catalog.roles.map((r) => ({
    id: r.id,
    version: 1,
    name: r.name,
    goal: r.objective,
    duties: r.responsibilities.join("\n"),
    output: r.deliverables,
    boundary: r.boundaries.join("\n"),
    required: required[r.id] ?? [],
    recommended: splitNames(r.skills).filter((k) => !required[r.id]?.includes(k)),
    partners: r.id === "ROLE-002" ? ["ROLE-005", "ROLE-007"] : [],
  }));
  const seed = (id: string, bot: BotKey, role: string, scope: Scope, type: Tenure): Seat => ({
    id,
    bot,
    role,
    scope,
    type,
    version: 1,
    start: "2026-01-01",
    end: "",
    approver: "示例任命记录",
    released: false,
  });
  return {
    templates,
    seats: [
      seed("chief-base", "chief", "ROLE-001", scopes[0], "长期"),
      seed("dev-base", "engineer", "ROLE-005", scopes[2], "长期"),
      seed("qa-base", "reviewer", "ROLE-007", scopes[2], "长期"),
    ],
    rules: [
      {
        id: "company",
        version: 1,
        name: "企业协作与信息使用规范",
        level: "企业",
        role: "",
        scope: scopes[2],
        body: "引用资料时标明来源。只向任务中已获授权的协作者共享相应资料。敏感操作提交人工确认。",
      },
      {
        id: "assistant",
        version: 1,
        name: "私人助理交接规范",
        level: "岗位",
        role: "ROLE-001",
        scope: scopes[0],
        body: "交接时列出已确认结论、待办和资料位置。私人对话只保留在私人工作台。",
      },
      {
        id: "project",
        version: 1,
        name: "项目交付复核规程",
        level: "专项",
        role: "",
        scope: scopes[1],
        body: "交付前同时记录版本、验收标准和复核人。未确认的问题写入待核实清单。",
      },
    ],
    skills: ["任务拆解", "代码评审", "验收设计", "需求理解", "风险识别"].map((name) => ({
      name,
      version: 1,
      method: "工作方法和检查清单",
      tested: true,
    })),
    auxiliary: [],
    requests: [],
    teams: [],
  };
}
export function summary(s: Ledger, c: Change) {
  if ("seat" in c) return bots[c.seat.bot] + " · " + roleFor(s, c.seat).name;
  if (c.kind === "模板版本") return c.template.name + " · v" + c.template.version;
  if (c.kind === "规范版本") return c.rule.name + " · v" + c.rule.version;
  if (c.kind === "技能建议") return c.operation + "技能 · " + c.skill.name;
  return c.team.goal;
}
function route(s: Ledger, c: Change): Step[] {
  const formal: Step[] = [
    { actor: "steward", action: "核验" },
    { actor: "director", action: "批准任命" },
    { actor: "steward", action: "办理任命" },
  ];
  if ("seat" in c) {
    const old = s.seats.find((a) => a.id === c.seat.id);
    if (
      [c.seat, ...(old ? [old] : [])].some(
        (a) => a.bot !== "chief" || a.scope === scopes[2] || a.role === "ROLE-010",
      )
    )
      return formal;
    if (c.seat.scope === scopes[1] || old?.scope === scopes[1])
      return [{ actor: "lead", action: "确认项目任职" }];
    return [{ actor: "employee", action: "确认私人任职" }];
  }
  if (c.kind === "组建团队")
    return c.team.term === "长期" ||
      c.team.members.some(
        (m) =>
          m.role === "ROLE-010" ||
          (m.bot !== "chief" &&
            !activeSeats(s, m.bot).some((a) => a.role === m.role && a.scope === scopes[2])),
      )
      ? formal
      : [{ actor: "lead", action: "确认项目分工" }];
  if (c.kind === "规范版本" || c.kind === "模板版本")
    return [
      { actor: "steward", action: "审核" },
      { actor: "director", action: "批准发布" },
    ];
  return [{ actor: "steward", action: c.operation === "测试" ? "确认样例测试" : "确认技能变更" }];
}
function verify(s: Ledger, c: Change) {
  if ("seat" in c) {
    const a = c.seat,
      old = s.seats.find((x) => x.id === a.id);
    if (!roleFor(s, a)) throw Error("岗位版本不存在，请重新选择。");
    if (c.kind !== "增加任职" && (!old || old.released))
      throw Error("这条任职已变化，请重新选择。");
    if (c.kind === "释放任职") return;
    if (!a.start || (a.type !== "长期" && !a.end) || (a.end && a.end < a.start))
      throw Error("请核对任职起止日期。");
    if (
      s.seats.some(
        (x) =>
          x.id !== a.id &&
          !x.released &&
          x.bot === a.bot &&
          x.role === a.role &&
          x.scope === a.scope &&
          (!x.end || a.start <= x.end) &&
          (!a.end || x.start <= a.end),
      )
    )
      throw Error("同范围已有同期任职，请调整原任职。");
  } else if (c.kind === "模板版本" || c.kind === "规范版本") {
    const current = c.kind === "模板版本" ? latest(s.templates) : latest(s.rules);
    const item = c.kind === "模板版本" ? c.template : c.rule;
    if (item.version !== (current.find((r) => r.id === item.id)?.version ?? 0) + 1)
      throw Error("已有更新版本，请基于现行版本重新提案。");
  } else if (c.kind === "技能建议") {
    const old = s.skills.find((k) => k.name === c.skill.name);
    if (c.operation === "新增" ? !!old : !old) throw Error("请按技能目录选择新增、修改或测试。");
    if (old && c.skill.version !== old.version + (c.operation === "修改" ? 1 : 0))
      throw Error("技能版本已变化，请重新选取。");
    if (
      c.operation === "测试" &&
      !(c.sample?.input.trim() && c.sample.expected.trim() && c.sample.observed.trim())
    )
      throw Error("请补全样例、预期输出和观察输出。");
  } else {
    if (!c.team.members.length || !c.team.goal.trim() || !c.team.output.trim())
      throw Error("请补全目标、交付物和团队分工。");
    if (c.team.term === "项目" && (!c.team.end || c.team.end < today()))
      throw Error("请选择有效的项目截止日期。");
  }
}
const ev = (who: string, text: string, note = ""): Event => ({
  who,
  text,
  note,
  at: new Date().toISOString(),
});
export function submit(s: Ledger, c: Change, by: string, reason: string, revises?: string): Ledger {
  if (!reason.trim()) throw Error("请填写变更理由。");
  verify(s, c);
  const previous = revises ? s.requests.find((r) => r.id === revises) : undefined;
  if (revises && (!previous || previous.state !== "已退回" || previous.by !== by))
    throw Error("只有提案人可以修订已退回的单据。");
  const r: Request = {
    id: previous?.id ?? uid(),
    title: summary(s, c),
    change: c,
    by,
    reason,
    steps: route(s, c),
    cursor: 0,
    state: "待处理",
    beforeSeat: "seat" in c ? s.seats.find((a) => a.id === c.seat.id) : undefined,
    events: [
      ...(previous?.events ?? []),
      { ...ev(by, previous ? "修订后重新提交" : "提交", reason), proposal: c },
    ],
  };
  return { ...s, requests: [r, ...s.requests.filter((x) => x.id !== r.id)] };
}
function apply(s: Ledger, r: Request, confirmer: string): Ledger {
  const c = r.change;
  verify(s, c);
  if ("seat" in c) {
    if (
      r.beforeSeat &&
      JSON.stringify(s.seats.find((a) => a.id === r.beforeSeat!.id)) !==
        JSON.stringify(r.beforeSeat)
    )
      throw Error("原任职已经变化，请退回并重新核对。");
    const a = {
      ...c.seat,
      released: c.kind === "释放任职",
      approver: c.kind === "释放任职" ? c.seat.approver : confirmer,
    };
    return { ...s, seats: [...s.seats.filter((x) => x.id !== a.id), a] };
  }
  if (c.kind === "模板版本") return { ...s, templates: [...s.templates, c.template] };
  if (c.kind === "规范版本") return { ...s, rules: [...s.rules, c.rule] };
  if (c.kind === "技能建议") {
    const tested = c.operation === "测试" && matchesExample(c.sample);
    return {
      ...s,
      skills: [
        ...s.skills.filter((k) => k.name !== c.skill.name),
        {
          ...c.skill,
          tested,
          lastResult: c.operation === "测试" ? (tested ? "通过" : "未通过") : undefined,
        },
      ],
    };
  }
  const seats = [...s.seats],
    ids: string[] = [];
  for (const m of c.team.members) {
    const t = latest(s.templates).find((k) => k.id === m.role)!;
    const existing = seats.find(
      (a) =>
        a.bot === m.bot &&
        (a.scope === c.team.scope || a.scope === scopes[2]) &&
        a.role === m.role &&
        seatState(a) === "有效任职" &&
        (!a.end || (c.team.term !== "长期" && a.end >= c.team.end)),
    );
    if (existing) {
      ids.push(existing.id);
      continue;
    }
    const a: Seat = {
      id: uid(),
      bot: m.bot,
      role: t.id,
      version: t.version,
      type: c.team.term,
      scope: c.team.scope,
      start: today(),
      end: c.team.term === "长期" ? "" : c.team.end,
      approver: confirmer,
      released: false,
    };
    verify({ ...s, seats }, { kind: "增加任职", seat: a });
    seats.push(a);
    ids.push(a.id);
  }
  return { ...s, seats, teams: [...s.teams, { ...c.team, ticket: r.id, seats: ids }] };
}
export function decision(
  s: Ledger,
  id: string,
  actor: Actor,
  action: "通过" | "退回" | "拒绝",
  note: string,
): Ledger {
  const r = s.requests.find((x) => x.id === id),
    step = r?.steps[r.cursor];
  if (!r || r.state !== "待处理" || !step || step.actor !== actor)
    throw Error("此步骤需要由指定的示例身份确认。");
  if (action !== "通过" && !note.trim()) throw Error("请填写处理理由。");
  const passed = action === "通过",
    complete = passed && r.cursor === r.steps.length - 1;
  const rr: Request = {
    ...r,
    cursor: r.cursor + (passed ? 1 : 0),
    state: complete ? "已完成" : passed ? "待处理" : action === "退回" ? "已退回" : "已拒绝",
    events: [...r.events, ev(people[actor], passed ? step.action : action, note)],
  };
  const authorizer = r.steps.some((x) => x.action === "批准任命") ? people.director : people[actor];
  const changed = complete ? apply(s, r, authorizer) : s;
  return { ...changed, requests: changed.requests.map((x) => (x.id === id ? rr : x)) };
}
export function teamPlan(goal: string): Member[] {
  const work = /开发|代码|软件|接口|系统|上线|集成/.test(goal)
    ? { bot: "engineer", role: "ROLE-005", responsibility: "实现与自测，提交可复核的变更" }
    : /研究|调研|分析|调查/.test(goal)
      ? { bot: "reviewer", role: "ROLE-003", responsibility: "核实资料来源，交付研究结论" }
      : { bot: "engineer", role: "ROLE-008", responsibility: "整理材料，编写并核对交付文档" };
  return [
    { bot: "chief", role: "ROLE-002", responsibility: "负责范围、里程碑和交付协调" },
    work as Member,
    { bot: "reviewer", role: "ROLE-007", responsibility: "独立复核成果与验收条件" },
  ];
}
