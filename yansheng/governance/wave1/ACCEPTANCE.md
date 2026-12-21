# 炬灵 Wave 1 总验收索引

2026-12-15 · 仅限指定本机工作区。当前四组清单和实跑输入核对一致。联测通过，前端仍为候选。整套变更联合 Biome 零错误、零警告。全仓 pnpm checks 223/223。最终 14 个专属克隆和中间批次 14 个克隆均已核销。两个存量目录超过普通文件数上限。未执行上线、浏览器验收、真实模型调用或共享 Git 索引操作。

## 离线窗口增补

[独立运行手册](maintenance/README.md) · [固定目标入口](maintenance/window.mjs) · [克隆验证](maintenance/verification.json)。仅供未来另行授权的本机合成空间停写、停消费者窗口。保持原 cutover、种子、预演和应用输入不变。新增入口固定目标及 OID，缺目标拒绝，未指定动作时只读逐行预览。归档、数据种子和恢复均需分开确认停写停消费、逐条来源、数量和批次。原队列与 SQL 文件仍限克隆，目标未具备等价前置迁移时必须停止。维护工具不启动 Worker。

新增验证使用与目标入口共用的处理逻辑，实测快照 12 条和独立合成 13 条。两库归档与恢复均可重跑，Router 和指南各插入 1 后复跑 0，克隆已核销。首轮快照中视图不支持 xmin 的问题已修正并复验，见回执。20 项输入独立匹配。只对源库做了已授权的只读快照，未在其上调用维护入口或预览。[增补前原表与索引](maintenance/previous.zip)保留原 155 项口径。下文四组实测数字对应原批次，最后门禁计入本次新增文件。

## 如何核对交付

[全量 SHA-256](SHA256SUMS) 每行使用工作区根目录相对路径，共 163 项。包含子目录 121 项、本波其他源码及测试去重后 38 项、两份必要的种子输入、本索引和[逐组核对记录](FILE-AUDIT.json)。哈希表不自引用。外部输入仅收录 `dev/yansheng/router/torchling-v0.1.mjs` 和 `dev/yansheng/skills/catalog.v1.json` 两个种子来源。Web 目标只按 D 的基线和虚拟结果复核，交付两个补丁，未收录 Web 源码、无关改动、凭据、数据库或原始网络日志。

| 组  | 凭据与范围                                                                                                                                    | 独立核对                                                                                                                                                                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A   | [权限与队列](acl/REPORT.md) · [执行约定](acl/README.md)                                                                                       | 44 项匹配。实库覆盖原生租约、公共私聊跨连接持锁、草稿生产消费与重试、岗位、发布、审批及直读收口。                                                                        |
| B   | [种子](seeds/verification.md) · [R13](round13/README.md) · [逐条矩阵](round13/MATRIX.md)                                                      | 两份 SHA 表各 25 项，报告 23 和 2 项，R13 实际输入 57 项全部匹配。                                                                                                       |
| C   | [五级与用量](rehearsal/REPORT.md) · [门禁](rehearsal/gates.md) · [清单](rehearsal/SHA256SUMS.txt)                                             | 81 项匹配。三个最终 JSON 各 51 个文件加目录中内置包的内容摘要，共 52 个输入逐项一致，包含 run.mjs 和 stages.mjs。                                                        |
| D   | [候选说明](web-candidate/README.md) · [成员验证](web-candidate/membership-review.md) · [成员数据](web-candidate/membership-verification.json) | 说明 5 项、补丁 2 项、契约 25 项、成员输入 39 项、成员候选 2 项、后端结果 8 项全部一致。对 13 个目标核对原始摘要，使用 diff 7.0.0 零模糊度在内存套用后逐一匹配预期摘要。 |

按工作区原始字节校验，以下在新的 PowerShell 进程执行。清单自身的 SHA-256 与交付消息另行比对。

```powershell
Set-Location -LiteralPath 'D:\Codex\Projects\Torchling-3.0\2026-12-13'
$manifest = 'dev/yansheng/governance/wave1/SHA256SUMS'
Get-FileHash -Algorithm SHA256 -LiteralPath $manifest
$seen = @{}
foreach ($line in (Get-Content -Encoding UTF8 -LiteralPath $manifest)) {
  if ($line -cnotmatch '^([a-f0-9]{64})  (dev/[^\\:]+)$') { throw 'invalid manifest line' }
  $file = $Matches[2]
  $expected = $Matches[1]
  if ($file.Split('/') -contains '..' -or $seen.ContainsKey($file) -or $file -eq $manifest) { throw $file }
  if ((Get-FileHash -LiteralPath $file -Algorithm SHA256 -ErrorAction Stop).Hash -ne $expected) { throw $file }
  $seen[$file] = $true
}
if ($seen.Count -ne 163) { throw 'file count' }
$seen.Count
```

共享文件为 B/C 的 `company-workspace-policy.ts` 与 C/D 的 `private-ai-organizations.ts`。核对时无未归类的当前差异。历史清单比较详见 FILE-AUDIT 的 previous。B 的 [旧 R13](round13/previous-1070411/SHA256SUMS) 与当前同路径文件有 10 项差异，涉及两份脚本、三份重生成的结果文档及五份仅调整排版的 JSON。[旧 C](rehearsal/previous-06/SHA256SUMS.txt) 与当前同路径文件有 19 项差异，涉及 D 的两个接口和成员 SQL、B 的指南读取与技能工具、A 的本机环境与路由及技能模块、C 的八个脚本及三份文档。保留[原种子记录](seeds/verification-history-20261214.md)、中间验证、旧失败与旧清单，均仅归属于各自批次。后续任何输入修改都需要重新核对受影响的结果。

上轮曾单独归档 C 的一份历史用量回执。原始 19691 字节及其旧 SHA-256 已留存于 [ZIP](rehearsal/previous-06/usage-current.original.zip)，先还原验证，再格式化[查阅副本](rehearsal/previous-06/usage-current.json)。两份 JSON 的解析结果完全一致，字符串以外的空白是唯一变化。[恢复说明](rehearsal/previous-06/RECOVERY.md)含原始摘要、复算命令及当时的总清单摘要。

本次复验先归档排版前的文件，再归档首轮运行结果和门禁修复前的相关输入。两份归档按原字节校验，原 150 项摘要可逐一复算。[归档恢复及复验命令](freeze/README.md) 与 [数据库核销证据](freeze/database.json) 记录版本边界。下列结果采用最后一批重新执行的回执，文中首轮与上轮结果只作为追溯资料。

## 安全复现与迁移顺序

本机 Node 24.24.0、pnpm 12.18.0、锁定依赖与本机 PG15 工具。优先用下列命令自动建库、双跑、启动隔离服务并清理，已有证据不加记录参数。每次核对退出码 0 以及结果的 passed、clone.dropped、processesStopped。任何身份、指纹、来源、时钟、队列或端点校验失配都应停止。

```powershell
Set-Location -LiteralPath 'D:\Codex\Projects\Torchling-3.0\2026-12-13\dev'
$w = 'yansheng/governance/wave1'
node --test "$w/rehearsal/environment.test.mjs" "$w/rehearsal/model.test.mjs"
if ($LASTEXITCODE) { throw 'node tests' }
node "$w/rehearsal/run.mjs" integrated-current
if ($LASTEXITCODE) { throw 'integrated' }
node "$w/rehearsal/run.mjs" usage-current
if ($LASTEXITCODE) { throw 'usage' }
```

仅使用本机现有合规连接。源 `torchling3` 限非干扰只读快照，保留所有者和 ACL，从 template0 还原至本人随机命名、身份已核验的独占 PG15 克隆，保持 UTC。需要原有基线和四表队列策略，详见 [A 的前提](acl/README.md)。保持冷态，禁止原有消费者、外发、定时器、历史重入队和直轮询。设置仅在迁移连接生效的 `wave1.target_db` 为建库记录中的名字。每轮按下表执行，在同一克隆完整重复两轮。迁移属主 `tlowner`，SQL 各自管理事务，禁止套外层事务。

| 步骤 | 文件及约束                                                                                                                                                                                                                                                                                                                                                                   |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | [queue.mjs](acl/queue.mjs) 核验或安装 Graphile Worker 迁移 1–20，不启动 runner。                                                                                                                                                                                                                                                                                             |
| 2    | [01-runtime.sql](acl/01-runtime.sql) → [03-dispatch.sql](acl/03-dispatch.sql) → [04-publishing.sql](acl/04-publishing.sql) → [05-appointments.sql](acl/05-appointments.sql) → [06-appointment-reads.sql](acl/06-appointment-reads.sql) → D [01-members.sql](organization/01-members.sql)。重跑 01 后必须补齐后续增量。                                                       |
| 3    | C 实跑采用 [02-archive.sql](acl/02-archive.sql) 固定 12 条。默认预览，新属主连接再次设置目标及 `wave1.mode=apply`，恢复时设 `wave1.mode=restore`。另一方案见下节，同库互斥。                                                                                                                                                                                                 |
| 4    | [installTorchlingRouter(db)](../../router/install.mjs) 后调 [seedWave1Builtins(db, name, org)](seeds/seed.mjs)。[种子契约](seeds/README.md) 要求先核对全局 0.1 原始文本，再核对企业指南，保护自定义内容，仅按已审核官方清单升级，复跑无新增。包内指南与目录规范正文一致，UTF-8 共 9721 字节，SHA-256 为 `d1cd64b50408c34346243a8f047ed88bff62f2a24bf21280d300f7f13ad3e000`。 |

### 可逆整批切换演练

[A 的整批 CLI](acl/cutover.mjs) 只能在另一份已核验、停止写入与消费、无其他客户端且从未用过固定归档的克隆执行。两个账本互斥，恢复后仍不能切换。**不允许将 cutover 用于任何非克隆库**，包括源库、维护库、共享测试库和线上库。工具只核对可验证的本机身份、库名和数据前置条件，无法代替对建库记录和独占权的独立核验。此处由人工控制各阶段，沿用上方 dev 目录和 $w。截止点必须经批准且不晚于数据库当前时钟，例如 A 历史演练用过 `2026-12-14T14:50:00.000Z`，不复用历史确认。先执行表中步骤 1 和 2，再预览。

```powershell
$db = Read-Host '输入此次自己创建并核验的独占克隆名'
if ($db.Length -gt 63 -or $db -cnotmatch '^torchling_[a-z0-9_]*[a-f0-9]{10,}$') { throw 'expected unique clone' }
$until = Read-Host '输入经复核的停写截止 UTC，精确到毫秒并以 Z 结尾'
node "$w/acl/queue.mjs" $db
if ($LASTEXITCODE) { throw 'queue' }
@'
import {session,fail,checkName} from "./yansheng/governance/wave1/acl/local.mjs";
import {readFileSync} from "node:fs";
const files = ["acl/01-runtime.sql","acl/03-dispatch.sql","acl/04-publishing.sql","acl/05-appointments.sql","acl/06-appointment-reads.sql","organization/01-members.sql"];
checkName(process.argv[2]);
await session(process.argv[2],false,async c=>{
  for (const file of files) await c.query(readFileSync("yansheng/governance/wave1/"+file,"utf8"));
}).catch(fail);
'@ | node --input-type=module - $db
if ($LASTEXITCODE) { throw 'increments' }
node "$w/acl/cutover.mjs" $db "--until=$until" --preview
if ($LASTEXITCODE) { throw 'preview' }
```

逐行对照来源登记、身份、空间、领取与关联状态，再核对目标名、OID、截止点、总数和整批摘要。任何不明来源、资格异常、窗口外待答或其他客户端都应停止。人工独立确认后才执行，不用预览结果自动驱动写入。

```powershell
$confirmation = Read-Host '输入逐行审核通过的本批 confirmation'
if ($confirmation -cnotmatch '^[0-9a-f]{64}$') { throw 'confirmation' }
node "$w/acl/cutover.mjs" $db "--until=$until" "--apply=$confirmation"
if ($LASTEXITCODE) { throw 'archive' }
node "$w/acl/cutover.mjs" $db "--until=$until" --preview
if ($LASTEXITCODE) { throw 'archive verification' }
```

逐行应为 `failed`、`linked=false`、`eligible=true`。按 A 的只读计数确认 pending、jobs、原生运行、工程请求、委派、计划与历史重入队均无可消费残留。继续步骤 4，Router 安装会读取已有 [schema.sql](../../router/schema.sql)，其基线 SHA-256 为 `2870f61f360efccf5376dba5649e4a8a1fee3ae6c4d35640e71cdc07d18b9b04`。在已登记的单企业快照中，以下命令分别安装 Router 和填充种子。检查步骤先匹配本次克隆名，使用本地机制建立属主连接，不读取或打印连接串。

```powershell
@'
import {session,fail,checkName} from "./yansheng/governance/wave1/acl/local.mjs";
import {installTorchlingRouter} from "./yansheng/router/install.mjs";
checkName(process.argv[2]);
await session(process.argv[2],false,c=>installTorchlingRouter(c)).catch(fail);
'@ | node --input-type=module - $db
if ($LASTEXITCODE) { throw 'router' }
node "$w/seeds/seed.mjs" $db
if ($LASTEXITCODE) { throw 'seed' }
```

在同一冷态克隆复跑步骤 1–4，使用原批准的目标、截止点及确认值，应用应 `changed=0`。仅在另行决定恢复时，停写停消费后使用原账本的同组参数，单独执行以下命令。恢复后待答会重新具备消费条件，禁止启动消费者。复跑应为零变化，再次归档需重新预览并确认。克隆使用结束只清理由本人创建且复核名称、OID 与属主的目标。

```powershell
node "$w/acl/cutover.mjs" $db "--until=$until" "--restore=$confirmation"
if ($LASTEXITCODE) { throw 'restore' }
node "$w/acl/cutover.mjs" $db "--until=$until" --preview
if ($LASTEXITCODE) { throw 'restore verification' }
```

[历史差集](rehearsal/history.md) 中的 13→12→0 为获批单独隔离后运行固定脚本的旧记录。A 的整批工具测试见 [A 的报告](acl/REPORT.md)。当前 C 三个克隆均只有固定的 12 条，差集 0，归档后 pending 和 jobs 均为 0，未重演当前版本的真实 13 条整批切换。

## Worker 与环境边界

构建后包入口为 `pnpm --filter @rakazo/worker start`，对应 apps/worker 下的 `node --enable-source-maps dist/index.js`。本轮未启动部署入口。隔离预演由 [services.mjs](rehearsal/services.mjs) 管理 IPC、回环端口、进程与文件目录。以下展示实际源码入口参数，单独复制无法替代父进程的克隆、IPC 和进程配置校验。复现请用上面的 integrated-current。

```powershell
node --permission --allow-fs-read=* "--allow-fs-write=$runDir" --allow-worker --allow-child-process --allow-addons --require "$w/rehearsal/offline.cjs" --import tsx apps/worker/src/index.ts
```

| 作用 | 名称与条件                                                                                                                                                                                                                                                                                         |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 运行 | `DATABASE_URL` 必填，只给非超管、无 BYPASSRLS 的 `rakazo_app` 克隆登录。`DATABASE_MIGRATION_URL` 只留控制端。`DB_POOL_MAX` 至少 6，默认 8。`REALTIME_DATABASE_URL` 默认复用数据库，`WAKEUP_DRIVER` 未改成内存。                                                                                    |
| 企业 | `AGENT_RUNTIME=pi` 与可信 `TORCHLING_COMPANY_WORKSPACE_ORG`。本轮 `NODE_ENV=test`、`TORCHLING_ISOLATED_DRAFTS=1` 开启隔离草稿轮询。生产公司策略需 `NODE_ENV=production`、`TORCHLING_PRODUCTION_GOVERNANCE=1`、有效公司 ID、HTTPS `WEB_ORIGIN` 和 pi，不能据此启用测试轮询。                        |
| 服务 | `ENCRYPTION_KEY`、`BETTER_AUTH_SECRET` 由合规机制注入，不打印值。服务端加密配置一致。登录和同源检查还涉及 `API_HOST`、`API_PORT`、`API_URL`、`BETTER_AUTH_URL`、`WEB_ORIGIN`、`RAKAZO_ADMIN_EMAILS`。                                                                                              |
| 端点 | `MCP_ALLOW_PRIVATE_ENDPOINT` 只接受可信进程的字符串 true 开启原契约支持的私有兼容端点。私聊、技能练习、工作流三入口覆盖缺省、false 和 true。没有任务或客户端覆盖路径。正向仅允许指定回环桩，另两台 Worker 各 0 桩请求。                                                                            |
| 隔离 | `WAVE_PROCESS`、`WAVE_PG_PORT`、`WAVE_STUB_PORT` 为父进程限定。使用 `DATA_DIR`、临时目录和用户缓存目录分离文件。`RAKAZO_ENV_FILE`、`TSX_DISABLE_CACHE`、`RAKAZO_LIVE_MODEL_CATALOG`、`RAKAZO_OPENAI_COMPAT_ALLOW_PUBLIC` 禁用环境自动加载、缓存和外部连接。详见[完整环境表](rehearsal/README.md)。 |

## 实跑判定

**五级**　[完整回执](rehearsal/integrated-final.json) 对应 PG 15.19 克隆 OID 1324061，210 个 HTTP 请求、36 次本机桩请求，API 初始 PID 95676、主 Worker PID 27832。使用真实登录、API、pi 和 Worker，兼容桩覆盖 Chat Completions 与 Responses 流和工具调用。正常业务 42501 为 0。启动前停用历史外发与调度，结束已核对自建进程退出和克隆销毁。

1. 企业连接、账号主备、数据授权、智能路由和部署默认模型保存与落库通过。重复激活成功，实际操作者可核对，普通成员路由管理 403，禁止任意列直读 router_plans。
2. 原生租约单轮流式进度峰值 1，Worker 回写后授权读取最终回复。公共私聊单独核对持锁跨连接计划、两次调用和 100 token。空队列轮询分别为 99、5、4 次。原生交接使用本轮 API 正常停机路径。
3. 负责人 HANDOFF 生成计划，message_bot 写入 task_delegations、task_role_bindings。岗位执行后回传并在原会话汇总。
4. skill_read 完整指南、skill_create v1、skill_case_runs 与 run_case 均产出可复核的 Worker 结果，skill_update v2 关联岗位。私人编写及确认可由 API 内联处理。
5. 合法三节点工作流保存、发布与启动，负责人确认前 409，完成实例、三次节点执行和六条事件。B303/306 合法两节点图分别覆盖组织确认和私人手动启动，各完成两节点四事件。缺项图允许存草稿，发布 422。

**D3.07**　管理员与普通成员在自己创建的非默认私人团队上均完成提案、专用确认、真实新成员委派和回传。成员修订 1→2→3，原 nonce 重放无重复生效，换 nonce 409，错会话 403，保留命令 400。确认无模型调用、消息、任务或运行，后续上下文不含确认标识。移除后旧成员从可派工候选消失，旧委派留存，余下成员成功回传。普通成员默认团队无管理权。D 的[工作流补丁](web-candidate/01-workflows.patch)和[组织补丁](web-candidate/02-ai-organizations.patch)分别含 7 和 6 个目标。候选测试与浏览器实机验收分开。

**用量**　[用量专项](rehearsal/usage-final.json)和[独立复跑](rehearsal/usage-current.json) 的 OID 分别为 1396823、1410150，各 49 个 HTTP 请求，无模型调用，均已销毁。B437–446 四空间用量依次为成员 112、123、134、145，管理员 212、223、234、245 token。含私人空间本人合计 615、1115，管理员企业合计 1730。合成账单用于区分范围。不可见、异企、非成员、暂停与失权均 403，暂停、撤权后本人合计 492、347。未赋予普通成员企业统计或模型配置权。三个 C 克隆中，任命表和审计表的直接读取各得到一次预期 42501，业务请求无 42501。

**R13**　[B 的最终证据](round13/final.json) 保留 41 条主矩阵及 18 条补充响应。主轮 27、补轮 7、镜像 5 共 39 条历史 500 等价请求，旧授权均 500，修订后均 200。旧组 114 与新组 189 共 303 项检查，新组 147 个 200、5 个 401、20 个 403、7 个 404、10 个 409，均符合预期。历史两条 Bot 403 在核实的本人上下文未复现，原请求体和有效空间不全，不能断言原始请求已逐字重放。

## 门禁和剩余限制

- [完整命令、临时索引与测试文件](rehearsal/gates.md) 记录从 HEAD 建独立 `GIT_INDEX_FILE`，只在该索引执行 `git add --intent-to-add -- .` 后从 dev 执行 `pnpm checks`。首次 222/223 的跨包引用由各组改为公开包或受支持测试入口，指南改包内资源。离线窗口增补后共 8482 个有效索引项，导入边界来源 6483 个，包含指南和 wave1 全部 124 个文件中的 56 个来源文件。磁盘缺项、未纳入的 wave1 文件、未忽略且仍未跟踪文件均 0。完整 223/223，退出 0，无跳过。folder-size 和 ratchets 单跑 111 项，含 34 条机械规则。
- API、Worker、DB、adapters 四包类型检查退出 0，关联 Vitest 21 文件 180 项、Node 5 项通过。未跑全仓 Vitest 或远端 CI。
- C 原 12 条 noUndeclaredEnvVars 全来自新增脚本。沿用的 5 个名称产生 6 处引用，4 个本轮名称产生另 6 处。按项目进程配置入口风格在 [environment.cjs](rehearsal/environment.cjs) 校验实际配置并冻结，去掉 WAVE_ROOT，依赖按脚本位置解析。未改根配置、白名单或规则。C 的 14 个后端及测试文件加整个 rehearsal 递归 Biome 共 51 个文件，含历史查阅副本，退出 0，错误 0、警告 0、useTemplate 信息 106 条。预演环境变量专项递归退出 0。
- 全范围初查含 17 份需排版的文档和 JSON、4 个 adapters 文件的格式与导入问题，以及 acl/local.mjs 一条环境警告。已用项目 Biome 和既有环境校验入口修复。初次排版后门禁 221/223，随后提取 turn-routing.ts，改用共享 retry 处理一次草稿校验修复。最终将完整 wave1 和 38 个变更文件联合检查，`biome check --error-on-warnings` 检查 142 个文件，退出 0，无错误无警告，另有 191 条信息提示。
- 环境变量单规则检查在整个 wave1 的 104 个文件上通过。强制单独选择此规则并额外覆盖 38 个源码及配置文件时，Worker、DB、路由三个 TypeScript 文件出现 19 条警告。对应环境变量名称和引用次数与 HEAD 一致，未改动这些既有访问或规则。范围、差异和命令见[统一门禁](freeze/README.md)。
- governance 和 API routes 直接普通文件分别为 44、51。按目录门禁排除前者 2 个测试和 2 个 JSON、后者 11 个测试后均为 40。按普通文件上限仍分别超 4 和 11，未为数字移动存量文件。
- 本次仅验证已核验的本机克隆与隔离进程，未接入在线端口、真实模型、外部网络或生产定时器。回环限制覆盖本次 Node 路径，不代表系统级防火墙。未应用 Web 候选，未提交、推送或发起 PR。
