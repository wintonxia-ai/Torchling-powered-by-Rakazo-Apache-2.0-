# Wave 1 D3.07 已有组织的成员管理与确认

2026-12-15。路径相对 `dev/`。本次只更新组织成员路由、组织迁移及前端候选目录。前端仅提供候选补丁。在线实例与共享 Git 索引保持原状。

## 迁移与集成

1. 先核对 A 的 fixture、local、queue、01-runtime 四文件以及 03、04、05、06 的 SHA-256。C 提供的 `packages/db/src/spaces/private-ai-organizations.ts` 经 Biome 后为 `d5efbe8bfa19c5767e51da086e55dc21753ce1e99fb12e3ba8d0e288b8dad4cc`。核对转译后的导入集合及去除排版差异的语法树结构一致，再单独修改创建逻辑。C 的 `ensureTeamComputers` 与 `database/scope.ts` 均未改。
2. 仅在经核实的本机独占 PG15 克隆执行。运行 A 的队列准备后，由 tlowner 在同一连接设定 `wave1.target_db`，按 `yansheng/governance/wave1/acl/` 下 `01-runtime.sql`、`03-dispatch.sql`、`04-publishing.sql`、`05-appointments.sql`、`06-appointment-reads.sql`，再执行 `yansheng/governance/wave1/organization/01-members.sql`。一整轮连续执行两次。成员 SQL SHA-256 为 `6bee721bf0e5c4d52305ca317b81bcc1bfc29e95ffe277806b29d3703232a2b7`。A 的文件一律只读，脚本不适用于在线实例。
3. 升级验证另建克隆，用新版 SQL 在内存还原上版，必须匹配旧 SHA-256 `96d6eb44996653102611d1887fbb46390c2355050ce38e6e9e865f9610992702` 才安装。上版以同一组 A 迁移为前置，用当前 API 实证旧 SQL 仍拒绝普通成员，留一条管理员未决提案和一个普通成员已建团队。随后完整重放两轮新版，旧管理员提案确认 200，普通成员原团队提案 200。测试未部署旧版 API。正式集成顺序为迁移、当前 API 与 DB、在隔离副本核对最新 01 与 02 前端补丁。
4. 迁移保留原系统初始化守卫。非默认创建仍复用个人空间校验、锁、上限、创建幂等号、模板来源、私聊与电脑配置。独立数据库函数验证当前租户、本人有效会话、成员、私人工作台、同事务新空间、唯一归属人、同事务 Bot、模板导入与原生私聊。默认进化组织沿用受保护路径。会话缺失时，非默认创建提前拒绝。

## 私人团队与企业治理的边界

《炬灵数字员工身份岗位空间与任务运行架构》§8 与 `docs/torchling/intro/index.md` 第 70、76 行区分私人自管和企业审批。验收清单 25 的 D3.05、D3.07、D3.12 分开列出创建、成员编排和企业治理。前版套用了企业配置写权限，导致普通成员能创建却不能自管。现在仅放开本人非默认私人团队，默认团队继续要求本人兼企业 owner/admin。A03 组织设计和换任、岗位发布、企业审批、公共任命及初始化守卫均保持原权限。

- 组织路由核验在职成员与可见空间。SQL 复用 `gov_employee` 核验登录态、当前企业、在职账户和非访客身份，再绑定租户、团队、本人 owner_id、实际 AI 组织空间、唯一空间 owner、有效负责人、授权及独立私聊。写入在检查前锁定本人团队对应的空间行，配合空间成员外键和原有行锁防止并发增员改变独占性。
- 目录在每个团队的本人租户上下文内调用与提案及确认共用的校验，输出 `canManageMembers`。无权团队不列候选。只有核对合格会话与本人私人工作台后才返回 `canCreatePrivateTeam: true`。能力只供展示，提案、读待办、核验、应用全部即时复核。
- 独立候选入口为组织目录或 AI 组织模板 → 我的私人团队（`/w/org/private-teams`）。普通成员仍只能查阅企业树，在私人入口可以新建和按团队管理成员，无换任、企业设计和纲领编辑按钮。缺能力、缺成员修订或权限回收时不显示相关写操作。提案成功后进入负责人独立私聊复核。

## 接口与用户操作

使用当前会话、同源 JSON、目标空间头 `x-rakazo-space-id`。入口均在 `/api/v1/torchling/` 下。

| 用户操作         | 接口与条件                                                                                                                                                                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 新建             | `POST ai-organizations` 继续使用 `create`、UUID requestId、kind、name、charter 和 1 至 16 项 members。首位为负责人及协调者。相同请求号返回原 id。                                                                                                                                                            |
| 查看             | `GET ai-organizations` 返回本人团队列表及 canCreatePrivateTeam。各团队含 id、space、leader、revision、memberRevision、canManageMembers、members 与 candidates。候选只展示本人同空间可见、未在册、具备原生私聊和模板来源的 Bot。加入前再次核验模板、版本、岗位和归属。                                        |
| 提议变更         | 本人在 AI 组织的成员区选择操作。切换到目标团队作用域后 `POST ai-organizations` 发送 `{action:"proposeMember",id,revision,memberRevision,change}`，返回 `{id,summary,expiresAt}`。此时尚未生效。                                                                                                              |
| 复核             | 进入当前负责人独立私聊。`GET ai-organizations/member-confirmations?leader=…&threadId=…` 仅返回本人当前组织、该负责人和该会话仍可处理的提案。                                                                                                                                                                 |
| 明确确认         | 在私聊内点击「确认此变更」。`POST ai-organizations/member-confirmations` 只接收 `{teamId,proposalId,leader,threadId,nonce,confirm:true}`。返回 `{applied:true,proposalId,auditId,revision,memberRevision,bot}`，刷新组织、任职、待办与 Bot 列表。没有调用普通发送、模型或乐观消息列表。                      |
| 过期、失败及重试 | 数据库用时钟判断 15 分钟有效期，检查作者、团队、本人、负责人、私聊、组织、协调授权、成员修订和目标岗位版本。相同 nonce 和同提案可读回已提交的唯一回执。换 nonce 或旧版本 409，身份或空间有误 403，混合参数 400。命令式旧入口在 `modelSetup` 前拒绝，请改用负责人私聊按钮。原生 `threadSendOutput` 保持原样。 |

变更只允许单个操作。新增为 `{op:"add",template,name?}`。加入已有同空间 Bot 为 `{op:"attach",bot}`。任职为 `{op:"assign",bot,roles,positionRevision}`。移除为 `{op:"remove",bot}`。不接受父子边、用户自带身份或混入其他动作。当前组织成员关系平铺，层级或循环输入被拒绝。禁止移除负责人，换任仍用原双版本入口。移除归档 Bot 并撤下成员关系，保留历史任职、电脑、线程及审计。没有删组织、改名、迁移异空间 Bot 或代替用户确认的逻辑。

**历史任职保护**　原 GET 会过滤 ROLE-009 和 ROLE-010。旧接口在人造含两个受保护岗位的记录上实测读取 200、直接保存 200，数据库随后丢失两项。现在组织成员走提案，原岗位直写返回 403，数据库同时限制旧函数替换团队岗位。岗位提案只包含可选岗位。确认时按锁定的数据库原值合并历史受保护项。相关字段不进入响应、摘要或前端勾选项。非组织的旧写函数也通过触发器保留原有受保护项。

## 第十三轮失败映射

对应 `../qa/independent/round13-deep-detail-audit-20261214/全细节功能真人逐按钮操作实测排雷报告-20261214.md` 的 29、30、33 和四身份补测。下表是按脱敏步骤、控件、首位负责人和模板预设构建的等价合成输入。网络日志没有原始请求体。角色、名称和纲领使用测试值，未重放用户内容。

| 网络行与步骤             | 等价输入                       | 隔离实测          |
| ------------------------ | ------------------------------ | ----------------- |
| R13-8e03a8 598，A495/498 | custom，BOT-003 负责人，另两人 | 200，3 人         |
| R13-8e03a8 599，A504     | evolution，BOT-E01、E02        | 200，2 人         |
| R13-8e03a8 612，A516/518 | propose，现有修订保存纲领待办  | 200，重读命中待办 |
| R13-cc824b 82，B64/67    | custom，BOT-002                | 200，1 人         |
| R13-cc824b 83，B72/75    | coding，BOT-002、005、007、C01 | 200，4 人         |
| R13-cc824b 138，B117/120 | evolution，BOT-E01、E02        | 200，2 人         |

主轮和补轮上述 6 个 POST 的原日志均为 500。本工位在 A 新版 01 授权下直接复现了非默认创建 500，纲领提案当时已是 200。没有把历史 612 的原因归给成员脚本。最终五个新组织均比对了实际成员数、负责人、有效协调者、初始任职、电脑关联和专属私聊。新增及调整全过程在新组织内做，不替换原来的默认团队。

## 最终核验与限制

本次用统一的本机 PG 子进程环境读取入口重新验证新装与升级。程序与 39 项输入指纹在 [核验记录](membership-verification.json) 中，verified 和 verifiedUpgrade 是本次结果。旧版核验程序、38 项输入与断言见[封存说明](../freeze/README.md)。历史探索、前端和独立单测保留原批次归属。

- 两个合成用户经 Better Auth 真实登录，使用项目 `requestSessions`、`runAsTenant`、实际 rakazo_app 角色、Prisma 与 Hono 进程内请求。普通成员无企业提权。本人非默认团队创建、从模板新增、调岗、移除、加入同空间现有 Bot、四次负责人私聊待办和明确确认均为 200。成员版本从 1 变为 5，四条审计，私聊新增消息与模型运行均为 0。新增后实查可派工，移除后不可派工且工作区访问已撤销。
- 失去空间 owner、加入第二人导致不再独占时，提案、待办和确认均为 403，候选为空。降为 guest 后提交和确认均为 403。所有测试身份变化只作用于克隆内的合成业务行，测试后恢复。普通成员默认团队、其他所有者、跨企业空间、错会话、移除负责人均拒绝。旧版测试名 `memberDesignDenied` 只指普通成员默认团队。管理员本人默认团队能力延续，两个默认组织摘要不变。
- 两个不同岗位方案使用同一修订并发确认，实测 200 与 409。数据库读回保留两个隐藏岗位、原可见岗位及胜出的新增岗位，前端可见结果只含两项。过期、换 nonce 重放、旧提案及版本冲突均为 409。同 nonce 重试取得相同审计 ID。重复身份、跨域加入、重复岗位、混合输入和移除负责人均拒绝。
- 移除最初遇到原生 `public.signal_bot_computer_change()` 的未限定调用，SQLSTATE 42883。保留原生触发器、通知及特权函数严格搜索路径。归档操作经受限 INVOKER 在治理 schema 解析单一转发函数，显式调用 `public.signal_lease_topic(text)`，未把 public 放进搜索路径。只在克隆内故意让审计插入后失败，预期得到一次 500 和 P0001。回滚前后核对组织与成员修订、负责人、关联、提案、审计数、归档标记、电脑及派工资格一致。撤下测试触发器后同 nonce 重试 200，换 nonce 409，原生租约通知恰好一次。
- 新建成员可由实际 `privateRoutingPeers` 选中。移除后该函数不再返回此 Bot，`bot_access_workspace` 拒绝访问，原聊天仍在。其他默认团队摘要未变。三次操作对应三项审计，之后又独立验证同空间现有 Bot 加入。确认、失败和重放期间负责人聊天的消息序号、事件序号、消息和运行总数不变。C 已在本次 [Worker 联测](../rehearsal/REPORT.md) 核验移除后旧派工证据保留、其他成员重新执行并向原会话回传，参见 `../rehearsal/members.mjs` 和该工位记录。
- 新装克隆 `torchling_acl_97bf899ae63df04319e6`，OID 1396822，84 个 HTTP 状态断言。升级克隆 `torchling_acl_08e8700cd509098da853`，OID 1390177，86 个 HTTP 状态断言及升级前角色对照。均为 PG15.19，销毁前仅余清理连接，按库名及 OID 复核已销毁。首轮探索克隆 `torchling_acl_28aa326bf23ef007d0d8`，OID 1097086，误传移除岗位修订导致 400，已核销。此输入保留为负例，正式移除只传 op 与 bot。记录中的 `steps.removed` 表示业务状态码，根级 `removed` 表示克隆核销。
- 未运行在线系统、真实浏览器、截图、完整 Web 构建或全仓检查。原 DB 测试文件中针对无会话非默认创建的断言已按提前拒绝更新，未运行其嵌入式数据库套件，遵守本机专属 PG15 克隆约束。未做负责人换任或删除组织。工作流真实过期仍由服务端裁定。

## 后端离线核验

在 `dev/` 运行。API 套件实测 4/4。两个 TS 项目检查均为 0 错误。Biome 检查 7 文件无错误，有 7 条信息提示。

```powershell
$ErrorActionPreference='Stop'
foreach ($project in @('apps/api/tsconfig.json','packages/db/tsconfig.json')) {
 $output=& '.\node_modules\.bin\tsrs.cmd' --noEmit -p $project
 Write-Output ($project+' exit '+$LASTEXITCODE)
 if ($LASTEXITCODE -ne 0) {throw 'tsrs failed'}
}
$files=@('packages/db/src/spaces/private-ai-organizations.ts','apps/api/src/routes/organization/ai-team-members.ts','apps/api/src/routes/organization/ai-organizations.ts','apps/api/src/routes/organization/private-positions.ts','apps/api/src/threads/thread-send.ts','packages/db/src/database/company-home-acl.test.ts','apps/api/src/routes/organization/ai-team-members.test.ts')
& '.\node_modules\.bin\biome.cmd' check --vcs-enabled=false @files
if ($LASTEXITCODE -ne 0) {throw 'biome failed'}
@'
const path=require("node:path");
(async()=>{
const {createVitest}=await import("vitest/node");
const tests=["apps/api/src/routes/organization/ai-team-members.test.ts"].map(n=>path.resolve(n).replaceAll("\\","/"));
const ctx=await createVitest({config:false,watch:false,run:true,api:false,environment:"node",cache:false,fsModuleCache:false,passWithNoTests:false,maxWorkers:1,pool:"threads",isolate:true,include:tests,testTimeout:20000,hookTimeout:20000,reporters:["default"]},{configFile:false,envDir:false,server:{hmr:false,watch:null,middlewareMode:true}});
try{await ctx.standalone();const project=ctx.getRootProject();const result=await ctx.runTestSpecifications(tests.map(file=>project.createSpecification(file)));
const report=result.testModules.map(m=>({file:path.basename(m.moduleId),state:m.state(),count:[...m.children.allTests()].length}));
console.log("report",JSON.stringify(report));if(report.length!==tests.length||report.some(m=>m.state!=="passed"||m.count===0)||result.unhandledErrors?.length)process.exitCode=1;
}finally{await ctx.close()}
})().catch(()=>{process.exitCode=1});
'@ | node -
if ($LASTEXITCODE -ne 0) { throw 'api test failed' }
```

## PostgreSQL 隔离复验

仅在获准使用同一台机器的专属本机 PG15 克隆时，在工作区根通过独立 PowerShell 执行下面的命令。该步骤与前端离线复验相互独立。脚本核对 39 项实际输入与程序 SHA-256，命中后才进入克隆流程。另有 13 份历史和治理参考文件单列，未用作写操作的运行输入。若发现漂移，应先核对新版。每个模式只输出一行脱敏断言，要求进程退出 0、stage 为 finished、removed 为 true。失败时保留本轮克隆身份核验信息并按原夹具检查，不强制断连。

```powershell
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
$OutputEncoding=[System.Text.Encoding]::UTF8
$dir='yansheng/governance/wave1/web-candidate'
Push-Location -LiteralPath dev
try {
  $record=Get-Content -LiteralPath "$dir/membership-verification.json" -Encoding UTF8 -Raw | ConvertFrom-Json
  foreach ($p in $record.inputs.PSObject.Properties) {
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $p.Name).Hash -ne $p.Value) {throw "Input drift $($p.Name)"}
  }
  $doc=Get-Content -LiteralPath "$dir/membership-review.md" -Encoding UTF8 -Raw
  $program=[regex]::Match($doc,'(?ms)^\x60{3}javascript\r?\n(.*?)^\x60{3}\s*$').Groups[1].Value
  $sha=[System.Security.Cryptography.SHA256]::Create()
  try {
    $digest=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($program))).Replace('-','')
  } finally { $sha.Dispose() }
  if (!$program -or $digest -ne $record.programSha256) {throw 'Probe drift'}
  & {
    $env:TSX_DISABLE_CACHE='1'
    $env:NODE_ENV='test'
    $env:TORCHLING_ISOLATED_DRAFTS='1'
    foreach ($mode in @('upgrade','fresh')) {
      $env:D_MEMBER_MODE=$mode
      $out=$program | node --import tsx --input-type=module - 2>$null
      $rc=$LASTEXITCODE
      $line=$out | Where-Object {$_ -match '^D-TEAM \{'}
      $line
      if (!$line -or $rc -ne 0) {throw 'Check test and clone cleanup status'}
    }
  }
} finally { Pop-Location }
```

### 实测程序

```javascript
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { withClone } from "./yansheng/governance/wave1/acl/fixture.mjs";
import { session, withRuntime } from "./yansheng/governance/wave1/acl/local.mjs";
import { queue } from "./yansheng/governance/wave1/acl/queue.mjs";
import { mountTorchlingOrg } from "./apps/api/src/routes/torchling-org/index.ts";
import { mountPrivatePositions } from "./apps/api/src/routes/organization/private-positions.ts";
import { mountAiOrganizations } from "./apps/api/src/routes/organization/ai-organizations.ts";
const local = createRequire(new URL("./apps/api/package.json", import.meta.url));
const { Hono } = local("hono");

import { createDb } from "./packages/db/src/database/client.ts";
import { runAsTenant } from "./packages/db/src/database/row-security.ts";
const print = console.log.bind(console);
const report = {};
let stage = "preflight";
console.log = (label, a, b) => {
  if (label === "snapshot") report.snapshot = { bytes: a, sha256: b };
  if (label === "clone" && /^torchling_acl_[a-f0-9]{20}$/.test(a))
    report.clone = { name: a, oid: b };
  if (label === "removed" && a === report.clone?.name) report.removed = true;
};
console.warn = console.error = console.info = () => {};
const sqlState = (e) =>
  [e?.meta?.code, e?.code, e?.cause?.code, e?.meta?.driverAdapterError?.cause?.originalCode].find(
    (s) => /^[0-9A-Z]{5}$/.test(s ?? ""),
  ) ?? "unclassified";
const safe = (e) => {
  const detail = [
    e?.meta?.message,
    e?.message,
    e?.meta?.driverAdapterError?.cause?.originalMessage,
  ].join(" ");
  const table = detail.match(
    /(?:relation|table|function) (ai_organization[s]?|ai_org_members|ai_org_changes|representative_posts|private_bot_positions|workspace_private_bot|workflow_instances|gov_private_roles|gov_save_roles|private_position_records|bots|spaces|agent_imports|workflow_coordinators|personal_workspaces|member|gov_employee|workflow_releases|workflow_node_runs)\b/,
  )?.[1];
  return {
    state: sqlState(e),
    relation: table,
    fn: e?.where?.match(/function (?:torchling_governance\.)?([a-z_]+)/)?.[1],
    line: e?.where?.match(/line (\d+)/)?.[1],
  };
};
const check = (ok, label) => {
  if (!ok) {
    stage = label;
    throw Error("probe guard");
  }
};
const one = async (client, text, args = []) => (await client.query(text, args)).rows[0];
const sha = (content) => createHash("sha256").update(content).digest("hex");
const aclFile = "yansheng/governance/wave1/acl/01-runtime.sql";
const acl = readFileSync(aclFile, "utf8");
const origin = "https://fixture.invalid";
const freezeSql = `SELECT a.id,a.space_id,a.leader,a.revision,md5(a.charter) AS charter_hash,w.bot,w.revision AS coordinator_revision,w.active,
 (SELECT array_agg(mm.bot ORDER BY mm.bot) FROM torchling_governance.ai_org_members mm WHERE mm.ai_org=a.id) members,
 (SELECT count(*) FROM torchling_governance.ai_org_changes g WHERE g.ai_org=a.id) changes
 FROM torchling_governance.ai_organizations a JOIN torchling_governance.workflow_coordinators w
 ON w.org=a.org AND w.owner_id=a.owner_id AND w.space_id=a.space_id WHERE a.id=$1`;
const freeze = async (c, id) => sha(JSON.stringify(await one(c, freezeSql, [id])));
const context = async (c, a) => {
  await c.query("BEGIN");
  await c.query(
    "SELECT set_config('app.rls_bypass','off',true),set_config('app.user_id',$1,true),set_config('app.space_id',$2,true)",
    [a.uid, a.space],
  );
};
async function prepare(c) {
  stage = "prepare";
  const { rows: teams } =
    await c.query(`SELECT DISTINCT ON(a.owner_id) a.org,a.owner_id uid,a.space_id space,a.id AS team,m.bot,p.revision,p.roles,
     h.space AS home,sm.role AS ownership,em.role AS mandate
     FROM torchling_governance.ai_organizations a
     JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.bot<>a.leader
     JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id AND b."archivedAt" IS NULL
     JOIN torchling_governance.private_bot_positions p ON p.bot=m.bot AND p.owner_id=a.owner_id AND p.space_id=a.space_id
     JOIN torchling_governance.personal_workspaces h ON h.org=a.org AND h.uid=a.owner_id
     JOIN public.space_members sm ON sm."spaceId"=a.space_id AND sm."userId"=a.owner_id AND sm.role='owner'
     JOIN public.member em ON em."organizationId"=a.org AND em."userId"=a.owner_id AND em.role IN('member','admin','owner')
     JOIN public."user" u ON u.id=a.owner_id AND u."deactivatedAt" IS NULL
     JOIN public.spaces s ON s.id=a.space_id AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
     WHERE a.is_default ORDER BY a.owner_id,m.bot`);
  report.eligible = teams.length;
  const a = teams.find((t) => t.mandate === "admin" || t.mandate === "owner"),
    b = teams.find(
      (t) => t.mandate === "member" && t.org === a?.org && t.team !== a.team && t.uid !== a.uid,
    );
  check(a && b, "two existing teams");
  process.env.TORCHLING_COMPANY_WORKSPACE_ORG = a.org;
  report.guards = await one(
    c,
    `SELECT
   position('PERFORM torchling_governance.check_home_context()' in pg_get_functiondef('torchling_governance.guard_home_initialization()'::regprocedure))>0 AS context_gate,
   position('a.id=NEW.ai_org AND a.is_default' in pg_get_functiondef('torchling_governance.guard_home_initialization()'::regprocedure))>0 AS default_only,
   NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='torchling_governance' AND table_name='ai_org_changes' AND column_name IN ('members','bot','template_id','member_id')) AS no_member_payload,
   EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='torchling_governance.ai_org_members'::regclass AND tgname='a01_home_guard' AND tgenabled='O') AS guarded,
  has_column_privilege('rakazo_app','torchling_governance.ai_org_members','template_id','SELECT') AS template_read,
  has_column_privilege('rakazo_app','torchling_governance.ai_organizations','revision','SELECT') AS revision_read,
  has_function_privilege('rakazo_app','torchling_governance.gov_save_roles(text,text,text[],integer)','EXECUTE') AS assign,
  has_any_column_privilege('rakazo_app','torchling_governance.private_bot_positions','UPDATE') AS direct_role_write`,
  );
  return { a, b, before: await freeze(c, a.team) };
}
import { runAsSystem } from "./packages/db/src/database/row-security.ts";
import { createAuth } from "./packages/auth/src/index.ts";
import { requestSessions } from "./apps/api/src/auth/request-session.ts";
async function signIn(db, prisma, who) {
  stage = "auth";
  const auth = createAuth(prisma, {
    secret: randomUUID() + randomUUID(),
    webOrigin: origin,
    baseURL: origin,
    extraOrigins: [],
    signupsEnabled: undefined,
    logger: {
      level: "error",
      log(level, label, ...args) {
        const info = [label, ...args].map((x) => x?.message ?? String(x)).join("|");
        report.authInfo ??= [];
        report.authInfo.push([
          info
            .match(
              /\b(?:Prisma\w+|TypeError|ReferenceError|Error|RLS|P\d{4}|permission denied|signupsEnabled|prisma\.\w+\.\w+|not found|Cannot read properties|is not a function|user.create|session.create|account|violates|invalid input|does not exist|timeout)\b/gi,
            )
            ?.slice(0, 12),
          args.map(safe),
        ]);
      },
    },
  });
  const password = randomUUID() + randomUUID();
  const hashed = await (await auth.$context).password.hash(password);
  const email = await session(db, false, async (c) => {
    const test = await one(
      c,
      `SELECT email FROM public."user" WHERE id=$1 AND email LIKE '%@example.invalid'`,
      [who.uid],
    );
    check(test, "synthetic actor");
    const v = await c.query(
      `UPDATE public.account SET password=$1 WHERE "userId"=$2 AND "providerId"='credential'`,
      [hashed, who.uid],
    );
    if (!v.rowCount)
      await c.query(
        `INSERT INTO public.account(id,"accountId","providerId","userId",password,"createdAt","updatedAt") VALUES(gen_random_uuid()::text,$1,'credential',$1,$2,now(),now())`,
        [who.uid, hashed],
      );
    return test.email;
  });
  stage = "signIn";
  const login = await runAsSystem("isolated fixture sign in", () =>
    auth.handler(
      new Request(origin + "/api/auth/sign-in/email", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      }),
    ),
  );
  report.logins ??= [];
  report.logins.push(login.status);
  check(login.status === 200, "login");
  const cookie = login.headers
    .getSetCookie()
    .map((v) => v.split(";")[0])
    .join("; ");
  const { requestSession } = requestSessions({ auth, prisma });
  const app = new Hono();
  let problem;
  app.onError((e, c) => {
    problem = safe(e);
    return c.json({}, 500);
  });
  app.use("*", async (c, next) => {
    const found = await runAsSystem("initial membership", () => requestSession(c.req.raw));
    if (!found || found.actor.userId !== who.uid) return c.json({}, 403);
    return runAsTenant(found.actor, next);
  });
  mountAiOrganizations(app, prisma, origin, requestSession);
  mountPrivatePositions(app, prisma, origin, requestSession);
  return async (space, body, path = "ai-organizations") => {
    problem = undefined;
    const headers = {
      cookie,
      origin,
      "content-type": "application/json",
      "x-rakazo-space-id": space,
    };
    const response = await app.request(origin + "/api/v1/torchling/" + path, {
      headers,
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    const data = await response.json();
    return { s: response.status, d: data, problem };
  };
}
const createBody = (kind = "custom") => ({
  action: "create",
  requestId: randomUUID(),
  name: "验证" + randomUUID().slice(0, 8),
  charter: "测试组织",
  kind,
  members: [{ template: "BOT-002" }, { template: "BOT-005" }],
});
import { createAiMemberBot } from "./packages/db/src/spaces/private-ai-organizations.ts";
import { privateRoutingPeers } from "./packages/adapters/src/models/torchling-router/routing-peers.ts";
async function exercise(db, a, b, prisma, call, upgrade) {
  const read = async (id, user = call, base = a.home) =>
    (await user(base)).d.items?.find((t) => t.id === id);
  const sql = (q, args = []) => session(db, false, (c) => one(c, q, args));
  const status = async (label, r, expect) => {
    const { s, d, problem } = await r;
    report.steps[label] = s;
    if (problem) report.problem = problem;
    check(s === expect, label);
    return d;
  };
  report.steps = {};
  const send = (space, body, path) => call(space, body, path);
  const create = (kind, templates) => ({
    ...createBody(kind),
    members: templates.map((template) => ({ template })),
  });
  let team;
  for (const [label, kind, templates] of [
    ["A598", "custom", ["BOT-003", "BOT-002", "BOT-005"]],
    ["A599", "evolution", ["BOT-E01", "BOT-E02"]],
    ["B67", "custom", ["BOT-002"]],
    ["B75", "coding", ["BOT-002", "BOT-005", "BOT-007", "BOT-C01"]],
    ["B120", "evolution", ["BOT-E01", "BOT-E02"]],
  ]) {
    stage = label;
    const req = create(kind, templates);
    const result = await status(label, send(a.home, req), 200);
    const row = await read(result.id);
    const fact = await sql(
      `SELECT count(*)::int n,bool_and(b."archivedAt" IS NULL AND b."computerId" IS NOT NULL AND t.id IS NOT NULL AND p.revision=1) ready,
    bool_or(m.bot=a.leader AND w.bot=a.leader AND w.active AND m.template_id=$2) lead
    FROM torchling_governance.ai_organizations a JOIN torchling_governance.ai_org_members m ON a.id=m.ai_org
    JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id
    JOIN torchling_governance.workflow_coordinators w ON w.org=a.org AND w.space_id=a.space_id AND w.owner_id=a.owner_id
    LEFT JOIN public.threads t ON t."botId"=b.id AND t."spaceId"=a.space_id AND t."userId"=a.owner_id AND t."groupId" IS NULL
    LEFT JOIN torchling_governance.private_bot_positions p ON p.bot=b.id AND p.owner_id=a.owner_id AND p.space_id=a.space_id
    WHERE a.id=$1 AND NOT a.is_default`,
      [result.id, templates[0]],
    );
    report.rosters ??= {};
    report.rosters[label] = fact;
    check(
      row?.members.length === templates.length &&
        row.members[0].id === row.leader &&
        fact.n === templates.length &&
        fact.ready &&
        fact.lead,
      "created roster",
    );
    if (!team) {
      team = row;
      check(
        (await status("createReplay", send(a.home, req), 200)).id === team.id,
        "creation idempotent",
      );
    }
  }
  const { id, leader, space } = team;
  const charter = await status(
    "A612",
    send(a.home, { action: "propose", id, revision: team.revision, charter: "测试纲领" }),
    200,
  );
  check((await read(id)).pending?.id === charter.id, "pending charter");
  const other = await signIn(db, prisma, b);
  check(!(await read(id, other, b.home)), "other list");
  const othersTeam = await read(b.team, other, b.home);
  check(othersTeam && !(await read(b.team)), "own only");
  await status(
    "memberDesignDenied",
    other(b.space, {
      action: "proposeMember",
      id: b.team,
      revision: othersTeam.revision,
      memberRevision: othersTeam.memberRevision,
      change: { op: "add", template: "BOT-007" },
    }),
    403,
  );
  // This is the ordinary employee, with no promotion or enterprise approval.
  const directory = await status("memberList", other(b.home), 200);
  check(
    directory.canCreatePrivateTeam === true &&
      othersTeam.canManageMembers === false &&
      othersTeam.candidates.length === 0,
    "default stays read only",
  );
  check((await read(a.team)).canManageMembers === true, "admin default unchanged");
  const privateReq = createBody();
  const ownId = (await status("selfCreate", other(b.home, privateReq), 200)).id;
  const mine = () => read(ownId, other, b.home);
  let own = await mine();
  const ownSpace = own.space,
    ownLead = own.leader,
    reviewPath = "ai-organizations/member-confirmations";
  const query = await sql(
    'SELECT t.id FROM public.threads t JOIN torchling_governance.ai_organizations x ON x.leader=t."botId" AND x.owner_id=t."userId" AND x.space_id=t."spaceId" WHERE x.id=$1 AND x.owner_id=$2 AND NOT x.is_default AND t."groupId" IS NULL AND t."externalConversationId" IS NULL',
    [ownId, b.uid],
  );
  check(
    own.canManageMembers === true && own.members.length === 2 && query?.id && !(await read(ownId)),
    "self ownership",
  );
  const post = (change) => ({
    action: "proposeMember",
    id: own.id,
    revision: own.revision,
    memberRevision: own.memberRevision,
    change,
  });
  const pre = async (label, change) => {
    const item = await status(label, other(ownSpace, post(change)), 200);
    const inbox = await status(
      label + "Inbox",
      other(ownSpace, null, reviewPath + "?leader=" + ownLead + "&threadId=" + query.id),
      200,
    );
    check(inbox.teamId === own.id && inbox.items.some((p) => p.id === item.id), "self pending");
    return {
      teamId: own.id,
      proposalId: item.id,
      leader: ownLead,
      threadId: query.id,
      nonce: randomUUID(),
      confirm: true,
    };
  };
  const confirmSelf = async (label, cmd) => {
    const result = await status(label, other(ownSpace, cmd, reviewPath), 200);
    const after = await mine();
    check(
      result.applied === true &&
        result.auditId &&
        result.proposalId === cmd.proposalId &&
        result.memberRevision === own.memberRevision + 1 &&
        result.revision === own.revision + 1 &&
        after.memberRevision === result.memberRevision &&
        after.leader === ownLead &&
        after.space === ownSpace,
      label + " committed",
    );
    own = after;
    return result;
  };
  const selfAdd = { op: "add", template: "BOT-007" };
  const plan = await pre("selfPropose", selfAdd);
  const defaultLeader = othersTeam.leader;
  const def = await sql(
    'SELECT id FROM public.threads WHERE "botId"=$1 AND "userId"=$2 AND "spaceId"=$3',
    [defaultLeader, b.uid, b.space],
  );
  check(def?.id, "default chat");
  await status(
    "defaultInbox",
    other(b.space, null, reviewPath + "?leader=" + defaultLeader + "&threadId=" + def.id),
    403,
  );
  await status(
    "defaultConfirm",
    other(
      b.space,
      { ...plan, teamId: b.team, leader: defaultLeader, threadId: def.id },
      reviewPath,
    ),
    403,
  );
  await status("selfForeignOwner", call(space, post(selfAdd)), 403);
  await status("selfForeignConfirm", call(space, plan, reviewPath), 403);
  await status(
    "selfWrongChat",
    other(ownSpace, { ...plan, threadId: randomUUID() }, reviewPath),
    403,
  );
  await status("selfLeaderProtected", other(ownSpace, post({ op: "remove", bot: ownLead })), 403);
  const independent = await runAsTenant({ userId: b.uid, spaceId: ownSpace }, () =>
    prisma.$transaction((tx) =>
      createAiMemberBot(tx, ownSpace, b.uid, { template: "BOT-008", name: "同空间候选" }),
    ),
  );
  check(
    (await mine()).candidates.some((m) => m.id === independent.bot),
    "private candidates",
  );
  const suspended = async (label) => {
    const restricted = await mine();
    check(!restricted.canManageMembers && !restricted.candidates.length, "restricted capabilities");
    await status(label + "Propose", other(ownSpace, post(selfAdd)), 403);
    await status(
      label + "Inbox",
      other(ownSpace, null, reviewPath + "?leader=" + ownLead + "&threadId=" + query.id),
      403,
    );
    await status(label + "Confirm", other(ownSpace, plan, reviewPath), 403);
  };
  const ownerRole = (role) =>
    sql(
      'UPDATE public.space_members SET role=$1 WHERE "spaceId"=$2 AND "userId"=$3 RETURNING role',
      [role, ownSpace, b.uid],
    );
  check((await ownerRole("member")).role === "member", "lost ownership");
  try {
    await suspended("lostOwner");
  } finally {
    await ownerRole("owner");
  }
  const link = randomUUID();
  await sql(
    'INSERT INTO public.space_members(id,"spaceId","organizationId","userId",role,"createdAt") VALUES($1,$2,$3,$4,$5,now())',
    [link, ownSpace, b.org, a.uid, "member"],
  );
  try {
    await suspended("nonExclusive");
  } finally {
    await sql('DELETE FROM public.space_members WHERE id=$1 AND "spaceId"=$2 AND "userId"=$3', [
      link,
      ownSpace,
      a.uid,
    ]);
  }
  const changeMandate = (role) =>
    sql(
      'UPDATE public.member SET role=$1 WHERE "organizationId"=$2 AND "userId"=$3 RETURNING role',
      [role, b.org, b.uid],
    );
  check((await changeMandate("guest")).role === "guest", "lost mandate");
  try {
    await status("guestPropose", other(ownSpace, post(selfAdd)), 403);
    await status("guestConfirm", other(ownSpace, plan, reviewPath), 403);
  } finally {
    await changeMandate("member");
  }
  const untouched = await sql(
    "SELECT member_revision=1 AND NOT EXISTS(SELECT FROM torchling_governance.member_decisions WHERE proposal=$2) AS ok FROM torchling_governance.ai_organizations WHERE id=$1",
    [ownId, plan.proposalId],
  );
  check(untouched.ok, "no partial effects");
  const joined = await confirmSelf("selfAdded", plan);
  check(
    own.members.some((m) => m.id === joined.bot),
    "new roster",
  );
  const same = await status("selfRetry", other(ownSpace, plan, reviewPath), 200);
  check(same.auditId === joined.auditId, "one self audit");
  await status("selfReplay", other(ownSpace, { ...plan, nonce: randomUUID() }, reviewPath), 409);
  const selfBot = joined.bot;
  const getPosition = () => other(ownSpace, null, "positions?bot=" + selfBot);
  const initial = await status("selfPosition", getPosition(), 200);
  const pick = initial.roles.includes("ROLE-003") ? "ROLE-002" : "ROLE-003";
  await status(
    "selfNoDirect",
    other(
      ownSpace,
      { action: "assign", bot: selfBot, roles: [pick], revision: initial.revision },
      "positions",
    ),
    403,
  );
  await confirmSelf(
    "selfAssigned",
    await pre("selfAssign", {
      op: "assign",
      bot: selfBot,
      roles: [pick],
      positionRevision: initial.revision,
    }),
  );
  const current = await status("selfRecheck", getPosition(), 200);
  check(
    current.revision === initial.revision + 1 &&
      current.roles.length === 1 &&
      current.roles[0] === pick,
    "self roles",
  );
  const peer = () =>
    runAsTenant({ userId: b.uid, spaceId: ownSpace }, () =>
      privateRoutingPeers(prisma, b.org, { userId: b.uid, spaceId: ownSpace, botId: ownLead }),
    ).then((rows) => rows.some((x) => x.id === selfBot));
  check(await peer(), "self routing before");
  await status(
    "selfRemoveExtraField",
    other(ownSpace, post({ op: "remove", bot: selfBot, positionRevision: current.revision })),
    400,
  );
  await confirmSelf("selfRemoved", await pre("selfRemove", { op: "remove", bot: selfBot }));
  check(!own.members.some((m) => m.id === selfBot) && !(await peer()), "self revoked");
  await confirmSelf(
    "selfAttached",
    await pre("selfAttach", { op: "attach", bot: independent.bot }),
  );
  check(
    own.members.some((m) => m.id === independent.bot) &&
      !own.candidates.some((x) => x.id === independent.bot),
    "joined existing",
  );
  report.self = await sql(
    `SELECT x.member_revision AS revision,
   (SELECT count(*)::int FROM torchling_governance.member_decisions d JOIN torchling_governance.member_proposals p ON p.id=d.proposal WHERE p.ai_org=x.id AND d.author=$2) AS audits,
   (SELECT count(*)::int FROM public.runs WHERE "threadId"=$3) AS runs,
   (SELECT count(*)::int FROM public.messages WHERE "threadId"=$3) AS messages,
   torchling_governance.bot_access_workspace(x.org,x.owner_id,$4,x.space_id) IS NULL AS revoked
   FROM torchling_governance.ai_organizations x WHERE x.id=$1 AND x.owner_id=$2 AND NOT x.is_default`,
    [ownId, b.uid, query.id, selfBot],
  );
  check(
    report.self.revision === 5 &&
      report.self.audits === 4 &&
      report.self.runs === 0 &&
      report.self.messages === 0 &&
      report.self.revoked,
    "self proof",
  );
  if (upgrade) {
    const oldTeam = await read(upgrade.id);
    check(oldTeam.canManageMembers && oldTeam.revision === 1, "upgrade kept roster");
    const result = await status(
      "oldPlanApplied",
      call(oldTeam.space, upgrade.cmd, reviewPath),
      200,
    );
    check(result.applied && (await read(upgrade.id)).memberRevision === 2, "upgrade kept proposal");
    const restored = await read(upgrade.mine, other, b.home);
    check(restored.canManageMembers && restored.memberRevision === 1, "existing owner");
    await status(
      "oldTeamNewPropose",
      other(restored.space, { ...post(selfAdd), id: restored.id, memberRevision: 1, revision: 1 }),
      200,
    );
  }
  const propose = (change, base = team) => ({
    action: "proposeMember",
    id,
    revision: base.revision,
    memberRevision: base.memberRevision,
    change,
  });
  const add = propose({ op: "add", template: "BOT-007" });
  const path = "ai-organizations/member-confirmations";
  const threadId = (await sql('SELECT id FROM public.threads WHERE "botId"=$1', [leader])).id;
  const guard = (p) => ({
    teamId: id,
    leader,
    threadId,
    proposalId: p.id,
    confirm: true,
    nonce: randomUUID(),
  });
  const apply = (input) => send(space, input, path);
  const verify = (label, r, code) => status(label, r, code);
  await verify("otherOwner", other(b.space, add), 403);
  await verify("adminForeignTeam", send(space, { ...add, id: b.team }), 403);
  await verify("space", send(a.home, add), 403);
  await verify("leaderRemoval", send(space, propose({ op: "remove", bot: leader })), 403);
  await verify("foreignBot", send(space, propose({ op: "remove", bot: b.bot })), 403);
  await verify(
    "cycle",
    send(space, propose({ op: "add", template: "BOT-007", parent: leader })),
    400,
  );
  await verify(
    "mixed",
    send(space, { action: "propose", id, revision: 1, charter: "测试", members: [] }),
    400,
  );
  const traffic = async () =>
    sha(
      JSON.stringify(
        await sql(
          `SELECT t."nextMessageSeq", t."nextEventSeq",(SELECT count(*) FROM public.messages WHERE "threadId"=t.id) messages,(SELECT count(*) FROM public.runs WHERE "threadId"=t.id) runs FROM public.threads t WHERE t.id=$1`,
          [threadId],
        ),
      ),
    );
  const initialTraffic = await traffic();
  const pending = await verify("pending", send(space, add), 200);
  const inbox = await verify(
    "review",
    send(space, null, path + "?leader=" + leader + "&threadId=" + threadId),
    200,
  );
  check(inbox.items.some((x) => x.id === pending.id) && inbox.teamId === id, "proposal visible");
  const approval = guard(pending);
  await verify("wrongChat", apply({ ...approval, threadId: randomUUID() }), 403);
  await verify("wrongLeader", apply({ ...approval, leader: b.bot }), 403);
  await verify("wrongUser", other(b.space, approval, path), 403);
  await verify("mixedConfirmation", apply({ ...approval, roles: [] }), 400);
  const old = guard(
    await verify("competing", send(space, propose({ op: "add", template: "BOT-006" })), 200),
  );
  const expired = guard(
    await verify("expireDraft", send(space, propose({ op: "add", template: "BOT-008" })), 200),
  );
  await sql(
    "UPDATE torchling_governance.member_proposals SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
    [expired.proposalId],
  );
  await verify("expired", apply(expired), 409);
  const before = team;
  const result = await verify("added", apply(approval), 200);
  check(result.applied && result.memberRevision === 2 && result.revision === 2, "applied receipt");
  const replay = await verify("retry", apply(approval), 200);
  check(result.auditId === replay.auditId, "same receipt");
  await verify("replay", apply({ ...approval, nonce: randomUUID() }), 409);
  await verify("outdated", apply(old), 409);
  team = await read(id);
  const bot = result.bot;
  check(
    team.members.length === 4 &&
      team.members.some((m) => m.id === bot) &&
      team.leader === leader &&
      team.space === space,
    "same team",
  );
  await verify("oldVersion", send(space, propose({ op: "remove", bot }, before)), 409);
  await verify("duplicate", send(space, propose({ op: "add", template: "BOT-007" })), 409);
  await verify("attachTwice", send(space, propose({ op: "attach", bot })), 409);
  const visible = async () =>
    runAsTenant({ userId: a.uid, spaceId: space }, () =>
      privateRoutingPeers(prisma, a.org, { userId: a.uid, spaceId: space, botId: leader }),
    ).then((rows) => rows.some((row) => row.id === bot));
  report.dispatchBefore = await visible();
  check(report.dispatchBefore, "routing before");
  const seed = await sql(
    `UPDATE torchling_governance.private_bot_positions SET roles=ARRAY['ROLE-005','ROLE-009','ROLE-010'],revision=revision+1 WHERE bot=$1 AND owner_id=$2 AND space_id=$3 RETURNING revision`,
    [bot, a.uid, space],
  );
  const view = await verify("filteredRead", send(space, null, "positions?bot=" + bot), 200);
  check(
    JSON.stringify(view.roles) === '["ROLE-005"]' &&
      !JSON.stringify(view).match(/ROLE-00[9]|ROLE-010/),
    "visible only",
  );
  await verify(
    "legacyDirect",
    send(
      space,
      { action: "assign", bot, roles: ["ROLE-002"], revision: seed.revision },
      "positions",
    ),
    403,
  );
  const assignment = (roles) =>
    propose({ op: "assign", bot, positionRevision: seed.revision, roles });
  await verify("hiddenRole", send(space, assignment(["ROLE-009"])), 400);
  await verify("duplicateRole", send(space, assignment(["ROLE-002", "ROLE-002"])), 400);
  await verify(
    "stalePosition",
    send(space, propose({ op: "assign", bot, roles: ["ROLE-003"], positionRevision: 0 })),
    409,
  );
  const first = guard(
    await verify("roleA", send(space, assignment(["ROLE-005", "ROLE-002"])), 200),
  );
  const second = guard(
    await verify("roleB", send(space, assignment(["ROLE-005", "ROLE-003"])), 200),
  );
  const wins = await Promise.all([apply(first), apply(second)]);
  report.race = wins.map((x) => x.s).sort();
  check(report.race.join() === "200,409", "race");
  const state = await sql(
    `SELECT roles @> ARRAY['ROLE-009','ROLE-010','ROLE-005']::text[] AND cardinality(roles)=4 AS kept,revision FROM torchling_governance.private_bot_positions WHERE bot=$1`,
    [bot],
  );
  report.kept = state.kept;
  check(state.kept && state.revision === seed.revision + 1, "kept hidden");
  const updated = await verify("visibleAfter", send(space, null, "positions?bot=" + bot), 200);
  check(
    updated.roles.length === 2 && !JSON.stringify(updated).match(/ROLE-009|ROLE-010/),
    "not exposed",
  );
  team = await read(id);
  const remove = guard(await verify("remove", send(space, propose({ op: "remove", bot })), 200));
  await verify("nonceReuse", apply({ ...remove, nonce: approval.nonce }), 409);
  stage = "rollback";
  const stateHash = async () =>
    sha(
      JSON.stringify(
        await sql(
          `SELECT a.revision,a.member_revision,a.leader,m.bot,b."computerId",b."archivedAt",q.id,q.change,q.expires_at,
 (SELECT count(*) FROM torchling_governance.member_decisions WHERE proposal=q.id) AS audited
 FROM torchling_governance.ai_organizations a JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id
 JOIN public.bots b ON b.id=m.bot JOIN torchling_governance.member_proposals q ON q.ai_org=a.id
 WHERE a.id=$1 AND m.bot=$2 AND q.id=$3`,
          [id, bot, remove.proposalId],
        ),
      ),
    );
  const beforeFail = await stateHash();
  await sql(
    `CREATE FUNCTION torchling_governance.d_fixture_failure() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$ BEGIN RAISE EXCEPTION 'fixture rollback'; END $$`,
  );
  await sql(
    "CREATE TRIGGER d_after_decision AFTER INSERT ON torchling_governance.member_decisions FOR EACH ROW EXECUTE FUNCTION torchling_governance.d_fixture_failure()",
  );
  await verify("rollback", apply(remove), 500);
  report.rollback = beforeFail === (await stateHash()) && (await visible());
  check(report.rollback, "rollback");
  await sql("DROP TRIGGER d_after_decision ON torchling_governance.member_decisions");
  await sql("DROP FUNCTION torchling_governance.d_fixture_failure()");
  const comp = await sql('SELECT "computerId" AS link FROM public.bots WHERE id=$1', [bot]);
  report.leaseSignals = 0;
  await session(db, false, async (c) => {
    c.on("notification", (event) => {
      if (
        event.channel === "rakazo_events" &&
        JSON.parse(event.payload).topic === "computer-lease:" + comp.link
      )
        report.leaseSignals++;
    });
    await c.query("LISTEN rakazo_events");
    await verify("removed", apply(remove), 200);
    await verify("once", apply({ ...remove, nonce: randomUUID() }), 409);
    await c.query("SELECT 1");
  });
  check(report.leaseSignals === 1, "lease notification");
  team = await read(id);
  report.dispatchAfter = await visible();
  report.audit = await sql(
    `SELECT count(*)::int n,count(DISTINCT d.nonce)::int decisions FROM torchling_governance.member_decisions d JOIN torchling_governance.member_proposals p ON p.id=d.proposal WHERE p.ai_org=$1`,
    [id],
  );
  report.evidence = await sql(
    `SELECT b."archivedAt" IS NOT NULL archived,t.id IS NOT NULL history,torchling_governance.bot_access_workspace($1,$2,b.id,b."spaceId") IS NULL revoked FROM public.bots b JOIN public.threads t ON t."botId"=b.id WHERE b.id=$3`,
    [a.org, a.uid, bot],
  );
  check(
    report.audit.n === 3 &&
      report.audit.decisions === 3 &&
      team.memberRevision === 4 &&
      team.members.length === 3 &&
      team.leader === leader &&
      team.space === space &&
      before.members.every((m) => team.members.some((n) => n.id === m.id)),
    "audit",
  );
  check(
    !report.dispatchAfter &&
      report.evidence.revoked &&
      report.evidence.history &&
      report.evidence.archived,
    "revoked",
  );
  report.noChatWrites = initialTraffic === (await traffic());
  check(report.noChatWrites, "no chat writes");
  stage = "existing eligible";
  const attachTeam = await read(id);
  const existing = await runAsTenant({ userId: a.uid, spaceId: space }, () =>
    prisma.$transaction((tx) =>
      createAiMemberBot(tx, space, a.uid, { template: "BOT-008", name: "独立合成岗位" }),
    ),
  );
  const attachView = await read(id);
  check(
    attachView.candidates.some((x) => x.id === existing.bot),
    "attach list",
  );
  const attached = await verify(
    "attach",
    send(space, propose({ op: "attach", bot: existing.bot }, attachTeam)),
    200,
  );
  await verify("attachConfirmed", apply(guard(attached)), 200);
  const attachedTeam = await read(id);
  check(
    attachedTeam.members.some((x) => x.id === existing.bot) &&
      !attachedTeam.candidates.some((x) => x.id === existing.bot),
    "attached",
  );
  await verify(
    "otherAttach",
    send(space, propose({ op: "attach", bot: b.bot }, attachedTeam)),
    403,
  );
  const active = await sql('SELECT "computerId" IS NOT NULL ok FROM public.bots WHERE id=$1', [
    existing.bot,
  ]);
  check(active.ok, "computer");
  stage = "other enterprise";
  const org = randomUUID(),
    foreign = randomUUID();
  await session(db, false, async (c) => {
    await c.query(
      'INSERT INTO public.organization(id,name,slug,"createdAt") VALUES($1,$1,$1,now())',
      [org],
    );
    await c.query(
      'INSERT INTO public.member(id,"organizationId","userId",role,"createdAt") VALUES(gen_random_uuid()::text,$1,$2,\'owner\',now())',
      [org, a.uid],
    );
    await c.query(
      'INSERT INTO public.spaces(id,name,"organizationId","createdAt") VALUES($1,$1,$2,now())',
      [foreign, org],
    );
    await c.query(
      'INSERT INTO public.space_members(id,"spaceId","organizationId","userId",role,"createdAt") VALUES(gen_random_uuid()::text,$1,$2,$3,\'owner\',now())',
      [foreign, org, a.uid],
    );
  });
  await verify("otherCompany", send(foreign, approval, path), 403);
  await verify("memberOtherCompany", other(foreign, plan, path), 403);
  await verify("memberOtherCompanyPropose", other(foreign, post(selfAdd)), 403);
}
async function main() {
  const pins = {
    "yansheng/governance/wave1/acl/fixture.mjs":
      "09f8e13544f55c185a346e31f46427562552eaec3ed90d63077d4fed0b194d68",
    "yansheng/governance/wave1/acl/local.mjs":
      "6ddbcf6be17f6f753f8c7ae5f9af36216f183887e0fcb96813c793f650369a3d",
    "yansheng/governance/wave1/rehearsal/environment.cjs":
      "8fbef01a2eb642ca15f4b9edd40541fff8818ef5941d24fdb0994f4b7a590422",
    "yansheng/governance/wave1/acl/queue.mjs":
      "04e11342f60eefa9336009ca9f46993b61effe5ba3f8c5d1d461adfc01af3346",
    "yansheng/governance/wave1/acl/01-runtime.sql":
      "46d6e35f17f1b205015484e4c1c9cf1a59c438c9f5081940df81c41784ab55d8",
    "apps/api/src/routes/organization/ai-organizations.ts":
      "531cf2c080ad89aaf45f85d91312e504f291b29d9fe740c2469c77195885b921",
    "apps/api/src/routes/organization/private-positions.ts":
      "267c1281ff1be8b2f0e90050d17b86fb8a7c57724f4c35f50a1e1c3f835d7675",
    "apps/api/src/threads/thread-send.ts":
      "3b3ccc4e872b8d83336da183cc22a62c7ca544d42263762ca09a3b4e3ab1c950",
    "packages/db/src/spaces/private-ai-organizations.ts":
      "f593b65606187185914af1ec71cda2e7c29048c30d3f2c936764ba93627f25e6",
    "yansheng/governance/wave1/acl/03-dispatch.sql":
      "74876cf3269b9c5db41a4fccaf4fd45b1ebbe79b61cce20c96f509fe4c8b7b6c",
    "apps/api/src/routes/organization/ai-team-members.ts":
      "44dfab14c26c940d6a8772c8817acee2f2687216ebe572b3f048bfc57cbe4bb1",
    "yansheng/governance/wave1/organization/01-members.sql":
      "6bee721bf0e5c4d52305ca317b81bcc1bfc29e95ffe277806b29d3703232a2b7",
    "packages/contracts/src/threads/thread-send.ts":
      "074a54c0e6c2162a0cca978e90d01f20b9c3d954f9c8061eacea28c17ad45784",
    "apps/api/src/routes/organization/ai-team-members.test.ts":
      "0ecfa1a96263bdaeaadb6d8979b87ac59f7a6044d3328abdc03c6a7bdb7c6f8b",
    "yansheng/governance/wave1/acl/04-publishing.sql":
      "699f54e118962b08164a7ac20dec1712fe3ca8123baf79226be8715e57b1ea71",
    "yansheng/governance/wave1/acl/05-appointments.sql":
      "2c486ccc8a5501723b8c049e669518f1e09305621c8b7e5f5255798be5e08922",
    "yansheng/governance/wave1/acl/06-appointment-reads.sql":
      "02a923c64c39187ab49d1cf2449f3a142eba3066a3531d3a06f19f96f243fc50",
  };
  for (const [name, digest] of Object.entries(pins))
    if (sha(readFileSync(name)) !== digest) throw Error("drift");
  stage = "snapshot";
  report.acl = sha(acl);
  const dispatch = readFileSync("yansheng/governance/wave1/acl/03-dispatch.sql", "utf8");
  const members = readFileSync("yansheng/governance/wave1/organization/01-members.sql", "utf8");
  report.dispatch = sha(dispatch);
  report.members = sha(members);
  report.rounds = 0;
  const extras = ["04-publishing", "05-appointments", "06-appointment-reads"].map((n) =>
    readFileSync("yansheng/governance/wave1/acl/" + n + ".sql", "utf8"),
  );
  const previous = members.replace(
    / -- Fence concurrent space membership inserts[^]*?(?=\n IF operation='read' THEN)/,
    ' SELECT * INTO employee FROM torchling_governance.gov_employee(sid);\n IF NOT FOUND OR NOT employee.admin THEN RETURN denied; END IF;\n SELECT * INTO a FROM torchling_governance.ai_organizations\n WHERE id=team AND owner_id=employee.user_id AND space_id=employee.scope_id AND org=employee.org_id FOR UPDATE;\n IF NOT FOUND OR NOT EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=a.space_id\n    AND sm."userId"=a.owner_id AND sm.role=\'owner\')\n    OR EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=a.space_id AND sm."userId"<>a.owner_id)\n THEN RETURN denied; END IF;\n SELECT w.revision INTO grant_no FROM torchling_governance.workflow_coordinators w\n WHERE w.org=a.org AND w.owner_id=a.owner_id AND w.space_id=a.space_id AND w.bot=a.leader AND w.active FOR UPDATE;\n IF NOT FOUND THEN RETURN stale; END IF;\n SELECT t.id INTO chat FROM public.threads t JOIN public.bots b ON b.id=t."botId" AND b."archivedAt" IS NULL\n JOIN torchling_governance.ai_org_members m ON m.bot=b.id AND m.ai_org=a.id\n WHERE b.id=a.leader AND b."userId"=a.owner_id AND b."spaceId"=a.space_id\n   AND t."spaceId"=a.space_id AND t."userId"=a.owner_id AND t."groupId" IS NULL AND t."externalConversationId" IS NULL\n FOR SHARE OF t,b;\n IF NOT FOUND OR (operation<>\'propose\' AND (payload->>\'leader\' IS DISTINCT FROM a.leader\n      OR payload->>\'threadId\' IS DISTINCT FROM chat)) THEN RETURN denied; END IF;',
  );
  report.previous = sha(previous);
  check(
    report.previous === "96d6eb44996653102611d1887fbb46390c2355050ce38e6e9e865f9610992702",
    "previous SQL hash",
  );
  report.extraHashes = extras.map(sha);
  report.mode = process.env.D_MEMBER_MODE;
  check(["fresh", "upgrade"].includes(report.mode), "explicit mode");
  let upgrade;
  const install = async (c, file) => {
    for (const [i, source] of [acl, dispatch, ...extras, file].entries()) {
      stage = "install-" + i;
      await c.query(source);
    }
  };
  await withClone(async (db) => {
    stage = "queue";
    await queue(db);
    const { a, b, before, ordinaryBefore } = await session(db, false, async (c) => {
      const meta = await one(
        c,
        "SELECT current_database()=$1 AS matched,current_setting('server_version_num')::int AS version",
        [db],
      );
      check(meta.matched && Math.floor(meta.version / 10000) === 15, "verified clone");
      report.version = meta.version;
      await c.query("SELECT set_config('wave1.target_db',$1,false)", [db]);
      if (report.mode === "upgrade") {
        await install(c, previous);
        const { a, b } = await prepare(c);
        await withRuntime(db, createDb, async ({ prisma }) => {
          const createAndPropose = async (account, expected) => {
            const call = await signIn(db, prisma, account);
            const made = await call(account.home, createBody());
            check(made.s === 200, "upgrade setup");
            const info = await one(
              c,
              'SELECT x.id,x.space_id,x.leader,t.id AS chat FROM torchling_governance.ai_organizations x JOIN public.threads t ON t."botId"=x.leader AND t."spaceId"=x.space_id WHERE x.id=$1 AND x.owner_id=$2',
              [made.d.id, account.uid],
            );
            const draft = await call(info.space_id, {
              action: "proposeMember",
              id: info.id,
              revision: 1,
              memberRevision: 1,
              change: { op: "add", template: "BOT-007" },
            });
            check(draft.s === expected, "previous policy");
            return {
              id: info.id,
              cmd: {
                teamId: info.id,
                leader: info.leader,
                threadId: info.chat,
                proposalId: draft.d.id,
                confirm: true,
                nonce: randomUUID(),
              },
            };
          };
          upgrade = await createAndPropose(a, 200);
          upgrade.mine = (await createAndPropose(b, 403)).id;
          report.previousPolicy = { admin: 200, member: 403 };
        });
      }
      for (let i = 0; i < 2; i++) {
        await install(c, members);
        report.rounds++;
      }
      const prepared = await prepare(c);
      return { ...prepared, ordinaryBefore: await freeze(c, prepared.b.team) };
    });
    await session(db, true, async (c) => {
      await context(c, a);
      try {
        await c.query("SELECT torchling_governance.check_home_context()");
        report.guards.tenant = "unexpected";
      } catch (e) {
        report.guards.tenant = sqlState(e);
      } finally {
        await c.query("ROLLBACK");
      }
    });
    await session(db, false, async (finalClient) => {
      await withRuntime(db, createDb, async ({ prisma, pool }) => {
        pool.on("connect", (c) => {
          const query = c.query.bind(c);
          c.query = (...args) => {
            const res = query(...args);
            if (res?.catch)
              res.catch((e) => {
                report.sqlFault = safe(e);
              });
            return res;
          };
        });
        const call = await signIn(db, prisma, a);
        await exercise(db, a, b, prisma, call, upgrade);
      });
      stage = "recheck";
      report.defaultUnchanged =
        before === (await freeze(finalClient, a.team)) &&
        ordinaryBefore === (await freeze(finalClient, b.team));
      stage = "cleanup";
      report.soleClient = (
        await one(
          finalClient,
          `SELECT NOT EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend') AS ok`,
        )
      ).ok;
    });
  });
  check(
    report.removed &&
      report.defaultUnchanged &&
      report.soleClient &&
      report.guards.tenant === "42501",
    "final checks",
  );
  stage = "finished";
}
try {
  await main();
} catch (e) {
  report.error = safe(e);
  process.exitCode = 1;
}
print("D-TEAM " + JSON.stringify({ stage, ...report }));
```
