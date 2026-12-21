import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { audit } from "./source.mjs";

const file = (name) => new URL(name, import.meta.url);
const json = (name) => JSON.parse(readFileSync(file(name), "utf8"));
const result = json("final.json"),
  source = audit();
const { isolation: i, checks, rows, inputs } = result;
const before = json("baseline.json"),
  early = json("probe.json");
assert(
  result.ok &&
    i.dropped &&
    i.stopped &&
    i.apiOnly &&
    i.role.user === "rakazo_app" &&
    !i.role.superuser &&
    !i.role.bypassRls &&
    Math.floor(i.role.version / 10000) === 15,
);
assert(i.signIns >= 2 && !i.modelRequests && !i.blocked && result.passes === 2);
const { version, readOnly, local, utc } = result.sourceIdentity;
assert(readOnly && local && utc && version === i.role.version && ![53134, 54134].includes(i.api));
assert.equal(checks.length, 303);
assert.deepEqual(
  result.seeds.map((s) => [s.routerInserted, s.guideInserted]),
  [
    [1, 1],
    [0, 0],
  ],
);
assert(result.seeds.every((s) => s.guideDigest === result.guideDigest));
assert.equal(result.seeds[0].routerDigest, result.seeds[1].routerDigest);
assert.deepEqual(result.files, source.files);
assert.deepEqual(result.references, source.references);
assert.deepEqual(
  rows.map(({ original: _o, revised: _r, ...rest }) => rest),
  source.rows,
);
assert.deepEqual(result.exceptions, []);
for (const [name, hash] of Object.entries(inputs)) {
  assert.equal(
    createHash("sha256")
      .update(readFileSync(file(name)))
      .digest("hex"),
    hash,
    name,
  );
}
const get = (label, phase = "revised", data = result) => {
  const c = data.checks.find((item) => item.label === label && item.phase === phase);
  assert(c, label);
  return c;
};
const checked = (label, status = 200, details) => {
  const c = get(label);
  assert.equal(c.status, status, label);
  if (details) assert.equal(c[details], true, label);
  return c;
};
for (const row of rows) {
  assert.equal(row.revised.status, 200);
  assert.equal(row.original.status, row.status === 500 ? 500 : 200);
  assert.equal(row.method === "GET" ? row.revised.read : row.revised.persisted, true);
}
for (const label of ["team-leader", "team-member", "private", "member-main", "member-private"]) {
  for (const key of ["name", "description"]) {
    checked(`${label}-${key}`, 200, "persisted");
    if (label.startsWith("team-"))
      assert.equal(get(`${label}-${key}`, "original", before).status, 403);
  }
}
for (const label of ["other-main", "other-private", "other-team", "other-tenant"])
  for (const key of ["name", "description"]) checked(`${label}-${key}`, 403, "unchanged");
for (const label of [
  "skill-save",
  "skill-bind",
  "catalog-recommended",
  "catalog-unbound",
  "catalog-installed",
  "catalog-removed",
  "confirm-add",
  "confirm-assign",
  "confirm-remove",
])
  checked(label, 200, "persisted");
for (const n of [1129, 1133]) {
  checked(`main-${n}-spec-change`, 200, "persisted");
  checked(`main-${n}-spec-stale`, 409, "unchanged");
}
for (const label of [
  "main-569-post-self",
  "main-575-post-self",
  "main-1777-project-self",
  "mirror-599-project-self",
  "other-decision",
  "other-application",
  "specs-new-denied",
  "specs-update-denied",
])
  checked(label, 403, "unchanged");
checked("specs-hidden", 200, "redacted");
checked("pair-preview", 200, "valid");
checked("skill-stale", 409);
for (const n of [1587, 1590]) checked(`debug-view-${n}`, 200, "empty");
for (const n of [761, 762, 763, 764, 765]) checked(`usage-${n}`, 200, "matches");
for (const action of ["reject", "approve"]) {
  checked(`self-${action}`, 403, "conflictAudit");
  const decision = checked(`reviewer-${action}`, 200, "audit");
  assert(decision.roster && decision.persisted);
  checked(`repeat-${action}`, 200, "replayed");
  checked(`opposite-${action}`, 409, "persisted");
}
checked("reviewer-approve", 200, "permissions");
checked("reviewer-processed", 200, "both");
checked("reviewer-final", 200, "cleared");
checked("restricted-action", 404, "unchanged");
checked("restricted-application", 200, "directReadDenied");
checked("reviewer-detail", 200, "matches");
checked("reviewer-reject-detail", 200, "matches");
checked("revoked-pending", 403);
checked("nonadmin-shared-list", 401);
checked("nonadmin-shared-action", 401, "persisted");
checked("foreign-decision", 401, "persisted");
checked("own-withdraw", 200, "persisted");
assert.equal(get("reviewer-pending", "original").submittedVisible, 0);
assert.equal(get("reviewer-pending").submittedVisible, 2);
const totals = get("public-appointments").baseline;
assert.equal(totals.eligible, 0);
for (const line of [598, 599])
  assert(get(`main-${line}-org`, "original", early).sql[0].includes("check_home_context"));
const digest = (name) => {
  const found = Object.entries(inputs).find(([k]) => k.endsWith(`/${name}`));
  assert(found, name);
  return found[1].slice(0, 12);
};
const core = digest("01-runtime.sql"),
  publishing = digest("04-publishing.sql"),
  team = digest("01-members.sql"),
  policy = digest("company-workspace-policy.ts"),
  workspace = digest("company-workspaces.ts");
const descriptions = {
  personal: ["自建私人技能详情，岗位及摘要", "只读", core],
  role: ["本人 Bot 的技能岗位列表", "只读", core],
  flow: ["工作流任职列表", "只读", core],
  saveFlow: ["草稿保存", "版本 1 回读，旧版 409", core],
  model: ["私人 Bot 重选智能路由", "无手选记录，回读为空", core],
  publicModel: ["公共 Bot 重选智能路由", "无手选记录，回读为空", core],
  post: ["私人 Bot 岗位发布申请", "待审，自审 403", `${publishing} / ${workspace}`],
  project: ["新项目提案", "待审，自审 403", `${publishing} / ${workspace}`],
  org: ["组织创建", "成员数与回读一致", team],
  rename: ["私人主 Bot 改名", "名称回读及落库", policy],
  profile: ["私人主 Bot 名片", "description 回读及落库", policy],
  spec: ["公共 Bot 的 BotSpecs 新建和更新", "1 → 2，旧版 409", publishing],
  router: ["路由配置及版本摘要", "只读", core],
};
const out = [
  "# R13 逐条复验矩阵",
  "",
  `本轮克隆 OID ${i.oid}，PG ${i.role.version}，独立回环 API 端口 ${i.api}。真实登录 ${i.signIns} 次，记录 ${checks.length} 项 HTTP 检查。两遍增量后，39 条历史 500 的合成请求均为 200，两条名称与名片请求也均为 200。`,
  "",
  "A 为 R13-8e03a8/network.jsonl，B 为 R13-cc824b/network.jsonl，H 为 R13-8e03a8/http.jsonl。表中来源使用文件代号和物理行号，步骤列为响应 idx。主轮 27 条 500，补轮 7 条，另有 5 条同方法、同路径、同状态且相差不超过 1 毫秒的镜像。镜像保留并各自执行，扣除后为 34 条。每次均为等价重构，原查询、请求体和身份未还原。",
  "",
  "原授权和修订授权均运行当前 API。下表显示克隆实测的 SQLSTATE 及依赖对象。组织创建在早期 probe.json 中曾因 check_home_context 返回 42501，D 修改 API 后配旧库时为 42883，不能将后者倒推为历史成因。私人主 Bot 在原授权下也通过，团队 Bot 在 baseline.json 的旧字段白名单下重现 403。修订列为 SHA-256 前 12 位，完整依赖哈希在 final.json 的 inputs。",
  "",
  "| 来源 | 步骤 | 方法与脱敏路由 | 历史 | 合成请求 | 原授权 | 实测原因 | 修订 | 复验 | 落库或读取 |",
  "|---|---|---|---|---|---|---|---|---|---|",
];
for (const r of rows) {
  const [task, stored, version] = descriptions[r.action];
  const origin = r.group === "mirror" ? "H" : r.group === "extra" ? "B" : "A";
  let cause =
    r.original.sql[0]?.split("/").slice(0, 2).join(" ") ?? "主 Bot 未复现，团队白名单限制";
  if (cause.includes("42883")) cause = "42883 register_private_team 缺失";
  const op =
    r.line === 612
      ? "组织纲领提案"
      : r.action === "org"
        ? `${task} ${r.revised.count} 人`
        : r.action === "saveFlow"
          ? `${task} ${r.revised.nodes} 节点`
          : task;
  out.push(
    `| ${origin}${r.line}${r.mirrorOf ? ` ↔ A${r.mirrorOf}` : ""} | ${r.step ?? "—"} | ${r.method} ${r.route} | ${r.status} | ${op} | ${r.original.status} | ${cause} | ${r.line === 612 ? core : version} | ${r.revised.status} | ${r.line === 612 ? "待确认提案回读" : stored} |`,
  );
}
out.push(
  "",
  "## 新报告的步骤和身份对照",
  "",
  "下表补充其他 HTTP 关联。页面步骤与响应 idx 可能错开，按相邻操作定位，无法从历史 200 判断队列内容。",
  `用量筛选原先受跨空间写操作限制。复验使用 C 的只读范围修订 ${policy} 与本人用量过滤 ${digest("usage-breakdown.ts")}。五个空间分别预置 101 至 105 个合成计量单位，每次返回一条对应本人用量。两轮均使用修订后代码，因此原授权列已为 200。工作流预检不写库，保存验证见 B564。`,
  "",
  "| 来源 | 响应步骤 | 页面定位 | 方法与路由 | 历史 | 等价重构和验证 | 原授权 | 复验 |",
  "|---|---|---|---|---|---|---|---|",
);
const refs = {
  515: ["A342", "request-reject", "申请入库"],
  517: ["A345", "request-approve", "另一申请入库"],
  553: ["A375", "self-reject", "自审驳回受拒，仍待审"],
  557: ["A384", "self-reject", "身份确认后仍拒自审"],
  558: ["A386", "self-approve", "拒绝自批，仍待审"],
  110: ["B93", "reviewer-pending", "第二人在本人空间看合格待审，两笔由 0 变 2"],
  111: ["B93", "reviewer-shared", "同一管理员在原公共空间作对照"],
  880: ["B602", "reviewer-pending", "本人空间可见合格队列"],
  881: ["B602", "reviewer-shared", "公共空间可见合格队列"],
  882: ["B602", "reviewer-pending", "受众外原申请始终隐藏"],
  2102: ["A1587", "debug-view-1587", "调试页，仅读合成空会话"],
  2104: ["A1590", "debug-view-1590", "调试页，仅读合成空会话"],
  562: ["B303", "pair-preview", "两节点预检，零问题"],
  761: ["B434", "usage-761", "私人工作台"],
  762: ["B437", "usage-762", "公共空间"],
  763: ["B440", "usage-763", "项目一"],
  764: ["B443", "usage-764", "AI 组织"],
  765: ["B446", "usage-765", "项目二"],
};
for (const r of source.references.filter((x) => x.method)) {
  const [step, label, detail] = refs[r.line];
  out.push(
    `| ${r.step[0]}${r.line} | ${r.step} | ${step} | ${r.method} ${r.route} | ${r.status} | ${detail} | ${get(label, "original").status} | ${get(label).status} |`,
  );
}
out.push(
  "",
  "A1587、A1590 在报告第 225 行关联技能，但原 steps 路径均为调试页，附近 POST 200 与技能失败没有直接证据关系。技能对照为 A1849、A1852、A1971 和 B411、B423，B235 为重试。B67、B75、B120 对应 B82、B83、B138。B303 为预检，B306 保存对应 B564。A632 相邻 A769 没有数值 HTTP 状态，不增记一次 403。",
  "",
  "## 协作审批与最小读取权限",
  "",
  `原代表岗位核对得到 ${totals.independent} 名独立管理员，符合岗位受众的有 ${totals.eligible} 名。对照岗位在同企业另建，邀请第二管理员，不修改原岗位。第二人从本人空间能看到全部合格待审，受众外的原样本在本人和公共空间仍为 404，两次查询均核对未泄露该项。队列与审批修订 ${digest("05-appointments.sql")}，直接读取修订 ${digest("06-appointment-reads.sql")}。`,
  "",
  "| 场景 | 原授权 | 修订授权 |",
  "|---|---|---|",
);
for (const [label, description] of Object.entries({
  "restricted-detail": "受众外管理员在本人空间看详情",
  "restricted-shared-detail": "受众外管理员在公共空间看详情",
  "restricted-action": "受众外管理员审批，仍待审",
  "reviewer-detail": "有权管理员在本人空间看详情",
  "reviewer-reject": "第二管理员驳回，名册不变",
  "reviewer-approve": "第二管理员批准，名册版本递增",
  "reviewer-cannot-withdraw": "第二管理员不可替申请人撤回",
  "own-withdraw": "申请人在原空间撤回",
  "nonadmin-pending": "普通成员请求管理队列",
  "nonadmin-shared-action": "普通成员不能切换至公共目录办理",
  "revoked-pending": "登录期间失去管理员身份后看队列",
  "revoked-action": "失权后办理，仍待审",
}))
  out.push(`| ${description} | ${get(label, "original").status} | ${get(label).status} |`);
out.push(
  "",
  "核对原申请空间、目标、岗位、申请人、决策人、审计结果、名册版本及岗位权限。批准只授岗位能力，驳回不改名册。同决策重复 200 且标记 replay，反向决策 409。跨企业无效空间会话的队列、详情和处理均 401，原状态不变。",
  "",
  "| 表 | 阶段 | 整表 SELECT | 任一列可读 | RLS | 申请人 EXISTS | 无关成员 EXISTS |",
  "|---|---|---|---|---|---|---|",
);
for (const [label, data, phase] of [
  ["原授权", result, "original"],
  ["05 后", json("verified.json"), "revised"],
  ["06 后", result, "revised"],
]) {
  for (const [table, a] of Object.entries(get("restricted-application", phase, data).privileges)) {
    out.push(
      `| ${table} | ${label} | ${a.full_read} | ${a.any_read} | ${a.rls} | ${a.author} | ${a.other} |`,
    );
  }
}
out.push(
  "",
  "仅对刚创建的合成任命执行布尔查询。05 后数据来自另一次相同合成场景。06 撤去应用直接读取授权，原受限函数仍可办理授权业务。",
);
writeFileSync(file("MATRIX.md"), `${out.join("\n")}\n`);
console.log("R13 matrix verified", rows.length, checks.length);
