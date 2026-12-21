# Wave 1 A · 本地克隆执行约定

仅在经核验的本机 PG15 一次性独占克隆中执行。使用现有本地配置、原属主与 ACL，在内存中从 torchling3 做 pg_dump -Fc 快照，pg_restore --single-transaction 还原至 template0、C、UTF8 新库。库名必须以 `torchling_` 开头、仅含小写字母数字下划线，末尾为至少 10 位随机十六进制串。禁止在源库执行以下步骤。不要用共享连接池，不启动服务。

## C 集成顺序

前提是已有项目基线和原授权。新库按原安装顺序完成 migrations 001–013、company-workspaces、private-positions 与 company-workspaces 的复跑、torchling-governance-access.sql、appointments/torchling-position-writes.sql 及 pi 依赖后再用本增量。缺少已批准队列策略时先停止。已有基线的独占快照直接执行下列顺序。严禁向源库回放基线。

1. 原属主 `tlowner` 连接自己的克隆。运行 `node dev/yansheng/governance/wave1/acl/queue.mjs <克隆库名>`，用项目锁定的 Graphile Worker 安装或核验队列。绝不启动 runner。安装与应用运行分离。
2. 用 `tlowner` 依次执行 `01-runtime.sql` → `03-dispatch.sql` → `04-publishing.sql` → `05-appointments.sql` → `06-appointment-reads.sql`。含 D3.07 的联合演练随后单独执行 `../organization/01-members.sql`，按该目录说明设置。已经安装 01 的克隆从 03 开始。已有 05 和 D 增量的独占克隆可直接追加 06。每次重跑 01 必须重新顺序执行 03–06，最后再装成员增量。未知函数版本会中断，不替换白名单摘要。同一连接预置 `SELECT set_config('wave1.target_db',$1,false)`，参数是克隆库名。用 psql 时等价于进程级 `PGOPTIONS=-c wave1.target_db=<克隆库名>`，加 `-X -w -v ON_ERROR_STOP=1 -f`。每个 SQL 文件自管事务，出错即断开，不包外层事务。
3. 仍用 `tlowner`，保持 target_db，执行 `02-archive.sql` 默认预览。在新连接设置相同 target_db 和 `wave1.mode=apply` 后再执行同一文件。恢复时用 `wave1.mode=restore`，恢复后不得启动消费端。模式用同样的 set_config 或 PGOPTIONS 传入。数量、归属或队列不符应停止，不要扩大范围。
4. 需要双跑时重复 1–3，保持相同克隆。应用验证单独以 `rakazo_app` 登录，禁止把迁移连接交给 API 或 worker。仅在停止消费且完成隔离、核验后开展其他集成测试。完成后只销毁自己的克隆并复核。

## 两种隔离路径互斥

第 3 步仅供原 12 条固定快照的兼容流程使用。切换演练请将整个第 3 步换成下方 `cutover.mjs`，同一克隆只选一种。固定路径只认 seq 1–4、7–14，6 个成员、6 个会话、1 个 Bot、12 个 nonce 及固定原始 SHA256。任何额外 pending 都拒绝。两条路径分别维护 `wave1_scripted_archive`、`wave1_cutover`。任一账本存在，即使已恢复，也不得切换到另一条路径。需要另一方式时另建克隆。原 SQL 仅给 NOTICE。新 CLI 输出逐行脱敏 JSON，最后一行是整批结果。

在工作区根目录运行。`$db` 来自本次建库记录，不能从当前连接反推。`$until` 是已停写的明确 UTC 截止点，毫秒格式且不得晚于数据库时钟。以下时间仅对应历史演练。全部程序复用既有本机配置，不传连接串，不打印正文。

```powershell
$a = "dev/yansheng/governance/wave1/acl"
$db = "<本人刚创建并核验的克隆库名>"
$until = "2026-12-14T14:50:00.000Z"
node "$a/queue.mjs" $db
if ($LASTEXITCODE) { throw "queue" }
@'
import {session,fail} from "./dev/yansheng/governance/wave1/acl/local.mjs";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const sql = ["01-runtime.sql","03-dispatch.sql","04-publishing.sql","05-appointments.sql","06-appointment-reads.sql"]
 .map(file=>readFileSync(new URL(file,pathToFileURL(process.argv[3])),"utf8")).join("\n");
await session(process.argv[2],false,c=>c.query(sql)).catch(fail);
'@ | node --input-type=module - $db "$a/01-runtime.sql"
if ($LASTEXITCODE) { throw "ACL" }
node "$a/cutover.mjs" $db "--until=$until" --preview
```

1. 保持目标库停写，停止 API 入口、直轮询的私聊消费者、工程回执和重试、重入队扫描、所有 Graphile 消费者。待已有事务自然结束，断开本方其他客户端。这里只操作自己的隔离克隆。脚本不操作进程，不断连，不自动切换，不能直接用于在线库。
2. 预览也可省略 `--preview`。复核每一行的 seq、UTC、来源摘要、依据、身份与空间、是否已领取、是否有关联任务和资格。核对末行的目标库名、OID、截止点、总数和 `confirmation`。不把预览输出自动送入写入参数。任一项未知、状态异常、存在其他连接或进程仍写入均停止。
3. 经人工确认后单独执行写入，使用刚才同一目标、截止点和原样复制的 64 位小写 SHA256。每次写入前会以 `EXCLUSIVE NOWAIT` 锁住候选及关联表并重核全集。失败或漂移时保持停写，先复核原因并重新预览。相同参数原地复跑应为 `changed=0`。

```powershell
$confirmation = "<本次独立复核通过的 confirmation>"
node "$a/cutover.mjs" $db "--until=$until" "--apply=$confirmation"
if ($LASTEXITCODE) { throw "archive" }
node "$a/cutover.mjs" $db "--until=$until" --preview
```

4. 再预览应全部为 `failed`、`linked=false`、`eligible=true`，并确认以下只读计数。pending 必须为 0，隔离批次不得有关联的 Graphile 作业、工程请求、委派、计划或原生运行。独立任务不得删除。若队列总数不为零，要确认每项均无重放关系，不能只看队列空闲状态。

```sql
SELECT count(*) FILTER (WHERE state='pending') AS pending,
       (SELECT count(*) FROM graphile_worker._private_jobs) AS jobs,
       (SELECT count(*) FROM graphile_worker._private_jobs WHERE locked_at IS NOT NULL) AS locked
FROM torchling_governance.bot_dm_turn;
```

5. 两轮安装与隔离通过后，运行 `node dev/yansheng/governance/wave1/seeds/seed.mjs $db` 并双跑核验。再以应用角色独立验收。仅当另行获准启动时，在复核零残留后先启消费者，确认无历史任务，再开放入口。本任务不启动服务。
6. 回退时继续停写停消费，用 `node "$a/cutover.mjs" $db "--until=$until" "--restore=$confirmation"`。仅恢复账本原批次，严格核对归档后摘要。重跑应为零变化。恢复后回合重新具备被消费的条件，禁止启动消费者。再次归档必须重做预览，原确认已经失效。

### 动态批次如何认定

从 2026-12-14 00:00:00 UTC 起，到指定截止点之前。完整枚举 pending，包括窗口外和不合格项，任何不合格项阻止整批写入。限定单组织 `tl3-local`、`local-shared` 指定合成空间和 Bot 的组合摘要、有效成员和完整小写账号 `tester0@example.invalid` 至 `tester13@example.invalid`。原 12 条继续由独立整批指纹核验。第 13 条 seq 15 已由项目经理确认是 CodeBuddy R13 浏览器合成消息，允许其已登记来源存在或缺席。后续添加同类账号不能自动获准。

仅在独立追溯确认来源、回合、合成操作人、时间、空间、Bot 和审批记录后，才可由维护人在 `reviewed-sources.mjs` 的 `reviewedSources` 增加预览里的单行 `source`，按以下已登记实例书写。不得将整批 `confirmation` 作为来源摘要，不接受临时跳过校验的 CLI 开关。变更后重新审查、在新克隆预览并做正反例。若来源无据，保留记录并拒绝。

```text
["b837d6da85c02370ac5c6b527eb0ef1966f6e9be98403eae993693c9310f7d4b", "R13-CodeBuddy-PM"],
```

单行来源绑定组织、会话、成员、Bot、空间、回合、nonce、模型引用和创建时间。整批确认另绑定库名、OID、截止点、排序后的完整集合、身份版本和回合内容的数据库内摘要。第 2 版确认将回合及身份的 xmin 按本机快照的 xid8 纪元换算，拒绝跨度达到半轮的歧义。旧确认和旧账本不可混用，另建新克隆复验。正文不出库。工具原地转换 `pending → failed`，保留原行和其他任务。`wave1_cutover` 仅属主可读，追加操作、时间、角色、库 OID、截止点、序号、来源依据、确认和前后摘要，不复制正文。`company-private-chat.ts` 直接轮询最早 pending，即使 Graphile 为零也会执行。两条路径还检查 `engineering_requests`、`task_delegations`、`router_plans`、`runs` 和 Graphile 任务标识、作业键及负载关联。未知的新型入队编码仍须人工核对，切勿通过删作业使检查过关。

## 运行权限与人工核对

`matrix.md` 逐关系列出 `rakazo_app` 实际有效权限和增量。矩阵中的文件名是检索线索，下面补充 Prisma 别名、触发器、视图、锁及 SQL 冲突分支。无全库、全 schema、默认权限、角色成员或新 RLS 策略。原有效的整表权限不是本次新增。

| 运行链路           | 调用与权限依据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目录和激活         | `catalog.ts` 读 `router_settings`、`router_versions`。`execution-router.ts` 用 `available_router_models` 的公开字段做 `FOR SHARE`，写入版本、变更及激活设置。冲突分支的 `updated_by` 直接绑定可信 `adminId`，不授予该列 SELECT。`pi_lock_only` 拒绝经目录视图改写连接，包含属主通过该查询视图进行的更新。底表管理路径保持原样。                                                                                                                                                                                                                                                                 |
| 平台回复与主备     | `packages/db/src/models/model-roles.ts` 的 `updateModelRole` 按 scope 切换 `user_model_role_choices` 或 `space_model_role_choices`，管理员保存主模型时 upsert `platform_reply_source`。`packages/adapters/src/models/model-roles.ts` 联查有效成员、`platform_reply_models`、账户凭据与密钥归属。`company-workspace.ts` 读默认回复，`chat_reply_choice` 允许用户覆盖及撤销。`deployment_settings`、`organization_model_connections`、`user_model_credentials`、`secrets` 与两张选择表沿用原权限。`usage_records` 写入的 `attribute_usage_record` 触发器需附加 `usage_record_org(usage_id,org)`。 |
| 数据许可           | `company-chat-model-consent.ts` 同时约束 userId、spaceId、recipientKey、version。`ai_data_consents` 原库没有 RLS，SQL 能力与业务授权须分开看。未增加权限或宣称数据库能单独隔离此表。                                                                                                                                                                                                                                                                                                                                                                                                            |
| 计划与调试         | `route.ts` 和 `author-skill.ts` 只经 `route-plan.ts` 调用 `pi_route_plan`。应用角色无 `router_plans` 任意列直读写。`debug_session`、`debug_decisions` 仍归 `torchling_workspace_reader`，无 PUBLIC EXECUTE。`bot_debug_grants` 不准应用写。`project_sources`、`principals`、`rakazo_organization_binding`、`dm_review_scope` 继续零直权。安装前后运行原 `check_workspace_reader`，递归验证治理边界。                                                                                                                                                                                            |
| 原生租约与私聊     | 固定函数要求真实应用登录及已有带密钥的系统上下文。原生租户调用先核对当前用户、空间，仅为该函数切入系统上下文。核对组织、有效成员、Bot、任务、会话、来源消息、运行与 attempt、租约持有人、fence、时效。私聊核对首条待答、可见性、专属设备、Bot 与消息，另一个应用连接须持有该行排他锁。联合检查 `xmax`、实时事务、进程和关系锁，以 `FOR KEY SHARE NOWAIT` 确认冲突。事务号不能单独放行。多锁或无法核实均拒绝。工作流 `directModel` 保留原路径。                                                                                                                                                  |
| 计划写与技能       | 同一运行首写生效，重放返回已存计划。核验版本、来源摘要及允许的状态，拒绝直接附带 personalSkillId。仅本人私人训练通过 `remember` 关联合法技能。`recent` 仅给同会话紧邻技能的 id 和 name。`agent_skills`、`agent_skill_spaces` 等 Prisma 表沿用 RLS 和原权限，`personal_skill_training`、`skill_case_runs`、技能中心安装、读取、事件、角色绑定和启停仅补实际写列或必要删除。内置版本、指南不开放导入写。两个原岗位函数仍为 INVOKER，受保护的公开岗位分支由 `pi_public_positions` 仅返回 id 和名称。                                                                                               |
| 委派和草稿         | `delegation-plan.ts`、`delegation-returns.ts`、`engineering-dispatch.ts`、`torchling-task-roles.ts` 对应委派、角色固定、工程请求和回执。`bot-drafts.ts` 的生产、领取、重试和审计由 01 与 03 共同约束。`pi_draft_write_guard` 要求系统身份及合法转换，输出绑定本事务锁定的作业。`gov_draft` 仍按租户核验项目授权，判定后由调用方恢复原系统上下文。`project-draft-dispatch.ts` 用 `pi_bind_project_dispatch` 核验新任务和消息再绑定，`pi_draft_admit` 校验生产、入队和事件的授权与租户。原有 `bot_draft_jobs` 整表读能力保持原状。                                                                |
| 团队、工作流与同步 | `private-ai-organizations.ts`、`workflow-runs.ts`、`team-workflow-confirmation.ts`、`workflow-runner.ts` 对应团队变更、协调员、不可改写的草稿和发布、实例、节点、产物与事件。`current_private_coordinators` 是不可直接更新的连接视图。另三处 FOR SHARE 仅授单列且由触发器阻止应用改写时间戳。`export_workflow_event` 触发器写 `sync_outbox` 并递增实例版本。原 `a01_home_guard` 未动，自定义团队章程和协调员新修订仍受原限制。                                                                                                                                                                  |
| 队列与序列         | `queue.mjs` 仅属主用仓库 Graphile Worker 执行迁移，空 schema 安装至 20，已装的必须为 1–20。新装缺少经批准的四张私有表队列 RLS，后续 ACL 会拒绝，不能自行补创策略。`wakeup.ts` 调 `add_job`、`add_jobs`、`remove_job`，重试、领取和命名队列依赖原四表权限及 `rakazo_app_queue`。现有序列授权不变，identity 插入随表写入。应用无建 schema 的新增能力。                                                                                                                                                                                                                                            |

### 后续增量边界

- 03 只允许在新任务所属事务中绑定一次。新行 xmin 与当前 xid8 的低 32 位比较，私聊还要通过完整事务号的活跃性、锁冲突和精确行核验。草稿持锁写入再对同一行执行 NOWAIT。租约、版本、时效、授权和业务摘要分别核对。绕开业务直接更新调度或写任务授权仍被拒绝。
- 04 仅允许有效成员为自己的私人 Bot 或新项目提交待审申请。规格发布者须是该空间的公开 Bot，操作者须能访问且拥有管理资格，首版为 1，更新只增 1。没有新增申请决定、审批、撤销、授权或发布者修改权限。RETURNING id/version 复用既有读取。
- 05 仅允许同组织同治理域的合格管理员从自己个人空间审核原 shared 目录的任命申请。原目录映射至 Bot 专属空间的情况由原 gov_bots 验证。授权、来源、状态、摘要、目标与申请人重新核对，撤回仍限原申请人和原空间。会话内临时切换目录后恢复，异常由 PostgreSQL 事务回滚。未增加底表读取。
- 基线明确要求审批者也须通过岗位受众校验。dev/apps/api/src/routes/organization/governance-access.test.ts 第 615–626 行把岗位限定给 staff，明确断言 admin 的 processed 队列和 subjects 均为空。dev/yansheng/governance/torchling-governance-access.sql 第 143–147 行只允许无限制、收件人或该岗位原获批申请人，第 184 和 238 行对查询及决策均强制调用 gov_bots，第 270–276 行另要求管理员且非申请人、非受益人。05 保留拒绝，原样本只能由现有合格受众内的独立管理员审批，或岗位负责人依 company-workspaces.ts 第 192–211 行在授权业务下调整受众后再重核，不能自动扩大。无人具备双重资格时保持待审，申请人可凭原摘要从原空间撤回，否则过期不可批准。
- 项目源和授权维护、企业审批策略、目录凭证、下载审计未开放。新增 SECURITY DEFINER 固定安全 search_path、限定对象、撤销 PUBLIC 执行。触发器不对应用开放直接调用。授权依赖现有可信应用进程、系统上下文和租约机制。数据库凭据不得提供给用户或模型。

### 任命直接读取的收口和回退

原快照的 `appointments`、`appointment_audit` 两张表都直接授予 `rakazo_app` 整表 SELECT。两表无 RLS、无单列 SELECT 授予、无依赖视图或策略。06 只撤这两项表权限。它先核对 05 的函数属主、签名、函数体摘要及执行权限，遇到另有列授权、转授权、视图或策略依赖就拒绝。成功后两表的 has_table_privilege 和 has_any_column_privilege 对 SELECT 均为 false，应用角色按 id 或 trace_id 作 EXISTS 也必须分别得到 42501。

`apps/api/src/routes/organization/public-appointments.ts` 第 122、171、239 行通过 gov_requests 和 gov_transition 读写。运行时 API、Worker、DB 与适配器无这两表直读依赖。`torchling-governance-access.sql` 第 537–541 行保留 reader 的申请读取和插入、state 更新及审计指定列读取和插入。05 内部辅助函数也在 reader 下执行。`migrations/012-public-appointments.sql` 和 013 建表扩列，`database-access.ts` 第 90–98 行批量授权限定 public，第 125 行核验治理前置条件。岗位写入增量和 D3.07 无重授。若另有旧快照还原、外部授权脚本或重装治理函数，重新核对权限后依序重装 05 和 06，禁止带着裸读继续演练。

06 使用独立事务，出错断开即回滚。已提交后的回退只在停写停消费的专属克隆内进行。保留脱敏记录，按建库记录核对名称、属主和 OID，销毁本次克隆后以同一基线新建独占克隆，从头复跑至 05 及原有成员增量，用于基线对照。此时两表可能恢复旧裸读，不得用该状态启动业务。不得用全表重授、修改角色或放宽策略来回退。本方案不执行线上恢复。

## 独立复验

从 `dev` 目录执行。`--members` 仅在第二个独占克隆验证 05 加成员增量后补 06 及完整顺序重跑，省略时只验证 A 的增量。`--matrix` 会更新本目录矩阵，去掉该参数只做验证。仅测试脚本创建新的独占克隆。快照在内存完成，校验来源、PG15 实例及克隆身份后才写。结束逐库核对名称、OID 和属主并正常 DROP，检查不存在。若遇异常，先保留失败信息，核对本次建库记录和自己的连接，绝不强制断连。

```powershell
$env:TSX_DISABLE_CACHE = "1"
node --import tsx yansheng/governance/wave1/acl/verify.mjs --matrix --members
& ./node_modules/.bin/biome.cmd format --write yansheng/governance/wave1/acl/matrix.md
node yansheng/governance/wave1/acl/cli-checks.mjs
node yansheng/governance/wave1/acl/batch-checks.mjs
& ./node_modules/.bin/tsrs.cmd --noEmit -p apps/api/tsconfig.json
& ./node_modules/.bin/tsrs.cmd --noEmit -p packages/adapters/tsconfig.json
& ./node_modules/.bin/vitest.cmd run --no-cache apps/api/src/threads/thread-dispatch-error.test.ts packages/adapters/src/models/torchling-router/author-skill.test.ts packages/adapters/src/models/torchling-router/router.test.ts
```

`verify.mjs` 的归档测试故意执行恢复，随后用待答行做持锁测试，不启动消费器。`cli-checks.mjs` 在独立库实跑本页安装代码与 CLI 进程，固定使用上述历史截止点。新快照含其他来源或窗口外记录时预期拒绝，不改白名单或原摘要来通过测试。

`batch-checks.mjs` 在真实 12 条时另造第 13 条合成记录，先核验正式工具拒绝它，再以独立测试模块仅替换本次合成来源清单。正式登记、CLI 与核验代码不变。覆盖完整归档恢复、13 减至 12、数量还原但版本改变及归档后新 pending。`catalog-checks.mjs` 使用已复核的受限合成目录，若快照样本变化，应复核样本来源。
