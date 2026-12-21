# 炬灵 Wave 1 固定测试库迁移附包

**本文件不授予执行许可。** 只适用于指定工作区的本机 PG15 合成测试空间 `torchling3`，OID `16384`。本次只在授权的只读快照克隆上实测。尚未连接固定库执行本附包的任何动作。没有启动服务。旧版 [wave1](../wave1/ACCEPTANCE.md) 的 163 项保持原样，包括所有克隆保护。此附包补齐[离线手册](../wave1/maintenance/README.md)所需的受限前置迁移，独审及部署批准前不能用于切换。

## 2026-12-15 原位目录复核

事项 34 仅批准本机合成库的默认权限表示归一化。原版 19 项摘要为 `baddbdff5177bb42bce0d58c6147ad4b1914bc52f9429b5c3c80af0fdf44f647`。保留原 verification.json 作历史记录。

catalog.sql 在列明的 23 个治理表和视图上，逐一比较显式 relacl 与 PostgreSQL acldefault('r', relowner)。只有数组完全相等时，才在目录摘要的输入中表示为 NULL。四个客户表用其自身属主。未改授权、表、角色或列权限。校验器继续绑定 SQL 字节，并同时要求初态 2766 项与原 b51cf04d… 摘要、迁移后 2832 项与原 3640f0bb… 摘要各自匹配。任何其他差异停止部署。

合入 Wave 2 后，使用独立冻结目录运行 audit.mjs，保留主包 163 件的原始字节。逐一核实合入文件在候选清单中的原始与候选摘要，并核实实际部署目录中的 19 件、四个辅助依赖及六份 SQL 与复核版本一致。受保护的原始 Router 0.1 文本逐字节核验。部署和维护只从实际 dev 工作区执行。

## 依赖、顺序和等价性

控制端使用本机现有 `DATABASE_MIGRATION_URL` 配置的 `tlowner` 独占直连。身份、实例标识、数据目录、PG15 非恢复态、回环地址和端口、库名与 OID、属主、UTF8/C、唯一企业 `tl3-local`、合成来源、原角色权限、无其他会话和预备事务均须匹配。不改全局角色、配置、队列策略或应用登录。按[主包基线](../wave1/acl/README.md)验收后执行，一次调用顺序如下。

| 次序 | 文件                                                     | 约束                                                                                                        |
| ---- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 0    | [00-queue.sql](sql/00-queue.sql)                         | 原 Graphile Worker schema 属主、迁移编号恰为 1–20，`add_job`、`add_jobs`、`remove_job` 可用，作业总数为零。 |
| 1    | [01-runtime.sql](sql/01-runtime.sql)                     | 主包 acl/01-runtime.sql 第 22–414 行。                                                                      |
| 2    | [03-dispatch.sql](sql/03-dispatch.sql)                   | 主包 acl/03-dispatch.sql 第 22–252 行。                                                                     |
| 3    | [04-publishing.sql](sql/04-publishing.sql)               | 主包 acl/04-publishing.sql 第 22–95 行。                                                                    |
| 4    | [05-appointments.sql](sql/05-appointments.sql)           | 主包 acl/05-appointments.sql 第 22–154 行。                                                                 |
| 5    | [06-appointment-reads.sql](sql/06-appointment-reads.sql) | 主包 acl/06-appointment-reads.sql 第 22–68 行，收回两表裸读。                                               |
| 6    | [01-members.sql](sql/01-members.sql)                     | 主包 organization/01-members.sql 第 30–286 行，另保留第 15–28 行的业务前提与触发器检查。                    |

四张私有队列表 `_private_jobs`、`_private_tasks`、`_private_job_queues`、`_private_known_crontabs` 均应由原属主控制，启用 RLS，各自仅有原 `rakazo_app_queue` 策略，指定 `rakazo_app`、ALL、PERMISSIVE、USING 与 WITH CHECK 为 true。已装至 20 的原队列无待安装迁移。固定入口对此执行严格等价核验，不启动 runner，不重复调用可能另开连接的迁移器。**缺 schema、编号不全、策略不符或存在作业，拒绝整批。** 这种情况需另审基线，禁止借用克隆队列脚本、清空作业或临时补权。

[逐项摘要](order.json) 冻结原脚本、业务段、整段载荷及部署文件。独立的 [audit.mjs](audit.mjs) 只读比对原始字节，不产生运行脚本。部署只读附包内固定业务载荷，无运行时剪裁或修改主包 SQL。成员脚本首个业务条件在新守卫中直接作为 IF 首项，后续条件原样保留。主包各文件自管事务，本附包改由单连接单事务控制六步，以便任一步失败时整体回滚。

部署顺序由 [migration.mjs](migration.mjs) 和 [gate.sql](sql/gate.sql) 双重检查。六份 SQL 均为事务私有函数调用，直接提交缺少该函数就会拒绝。执行过程中绑定当前事务号、目标、步骤顺序、窗口与静态 SHA-256，使用调用者身份，提交前移除临时函数，事务结束销毁临时表。没有持久化部署函数或任意 SQL 参数。归档与种子单独审批。

## 开窗前

以下 PowerShell 分段从指定项目的 `dev` 目录执行，使用本机 Node 24、PG15 工具及仓库锁定依赖。先从独立交付消息取得附包清单摘要，原样核对磁盘内容。不得用当前目录自行生成的摘要替代。第一段只有文件校验。

```powershell
$ErrorActionPreference = 'Stop'
$p = 'yansheng/governance/wave1-deploy'
$w = 'yansheng/governance/wave1'
$expected = Read-Host '独立交付消息中的附包 SHA256SUMS 摘要'
if ($expected -notmatch '^[a-f0-9]{64}$' -or (Get-FileHash "$p/SHA256SUMS" -Algorithm SHA256).Hash -ne $expected) { throw 'manifest' }
$seen = @{}
foreach ($line in Get-Content -Encoding UTF8 -LiteralPath "$p/SHA256SUMS") {
  if ($line -cnotmatch '^([a-f0-9]{64})  dev/(yansheng/governance/wave1-deploy/(?:sql/)?[a-zA-Z0-9._-]+)$') { throw 'entry' }
  $file = $Matches[2]
  $digest = $Matches[1]
  if ($seen.ContainsKey($file) -or $file.Contains('..') -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $digest) { throw 'input' }
  $seen[$file] = $true
}
if ($seen.Count -ne 19 -or (Get-ChildItem -LiteralPath $p -Force -Recurse -File).Count -ne 20) { throw 'scope' }
node "$p/audit.mjs"
if ($LASTEXITCODE) { throw 'main or migration mismatch' }
```

主包 `SHA256SUMS` 为 `d60dd26135694ae823051ef5c5db91046f317084ee729aac8a2ee1e0bf9673a8`。附包运行输入 `bundle` 应为 `81bae1682ee1749cdfeac5200fecbb33ccb51f80f39a0e9d79f1c70f3228806b`。如果其他波次已改写这些文件，应回到合并审查，不能现场重算放行。

1. 独立核实本次批准记录。记录应包含目标、窗口起止 UTC、来源、冻结包、备份恢复、迁移、归档和种子许可范围，以及回退负责人。其他波次会改变治理或队列目录时，先复核依赖。本附包只接受[实测](verification.json)的初始或六步完成状态，任何不同均须停止。
2. 在窗口内确认所有写入口、直轮询、Worker、定时器、外发、连接池、重启机制均停止，并阻止重连。保持独占至验收和明确放行。程序只检查连接、事务和库内状态，不能证明一个已断开的进程不会重连，不会代为断连。
3. 按获准的本机备份程序，用 PG15 `pg_dump -w -Fc --lock-wait-timeout=2s` 对已核实的目标制作独立、受保护的持久备份。保留 ACL、属主及恢复所需受控依赖，记录文件字节数和 SHA-256。备份不得进仓库、终端输出或公共目录。单独保管与当前版本匹配的应用制品和加密配置。
4. 在隔离的全新 `template0`、C、UTF8 专属异名库，事先核实不同名称、不同 OID 和相同属主，再以 PG15 `pg_restore -w --single-transaction --exit-on-error` 恢复**同一份备份**。严禁恢复到固定库或现有共享库。复核备份摘要、恢复退出码、治理与队列基线、合成来源及关键计数，保留 OID 和独立恢复验收记录，关闭恢复会话。仅验证目录或备份可列出不够。附包不连接恢复库，验收文件真实性和审批签名由操作人与复核人核实。下文演练的内存快照不能替代这份持久备份。

## 固定目标命令，仅在独立批准的停机窗口中逐段执行

### 1. 队列与六步迁移预览

沿用上述变量。将 `$from` 设为经核准、已停写时的 UTC 切点，它也用于稍后的归档截止。审批和备份摘要须为小写 64 位十六进制，取自已复核的记录。审核人独立验证文件，入口检查参数、目标与时钟，并把这些值纳入确认摘要。命令参数顺序固定，缺少必要参数即拒绝，省略动作时仍只读。

```powershell
$from = Read-Host '停写切点 YYYY-MM-DDTHH:mm:ss.sssZ'
$expires = Read-Host '批准截止 YYYY-MM-DDTHH:mm:ss.sssZ'
$ticket = Read-Host '批准记录 SHA256'
$backup = Read-Host '已在异库恢复验收的备份 SHA256'
$restoreOid = Read-Host '异库恢复记录 OID'
$target = @('--offline-window','--target=torchling3','--oid=16384')
$scope = $target + @("--from=$from","--expires=$expires","--approval-sha256=$ticket","--backup-sha256=$backup","--restored-oid=$restoreOid")
node "$p/deploy.mjs" @scope --preview
if ($LASTEXITCODE) { throw 'migration preview' }
```

核对 `profile=approved-window`、实际目标、窗口、`bundle`、`queue=1-20`、`policies=4`、`jobs=0`、`pending`、`reviewed`、`before`。初始摘要应为 `b51cf04da1a5476c46e1634aeef04d8b47cf6088ef805129ca359012ed1d3fef`。来源限定为完整的固定 12 条和可选的已登记 R13 合成一条。未知来源、关联任务、身份变化、其他账本或截止点外的待答均拒绝。摘要未获独立确认时保持停写，不要写入。

### 2. 明确确认并整体提交

```powershell
$migration = Read-Host '人工批准的本轮迁移 confirmation'
$proof = @('--confirm-stopped=writers-and-consumers','--confirm-source=tl3-local-synthetic','--confirm-restore=independently-verified')
node "$p/deploy.mjs" @scope "--apply=$migration" @proof
if ($LASTEXITCODE) { throw 'migration stopped' }
node "$p/deploy.mjs" @scope --preview
if ($LASTEXITCODE) { throw 'migration verification' }
```

应为 `steps=6`，`after` 及再预览的 `before` 均为 `3640f0bb4e87250c46f4a6d751574749d2091aaffee5445282e3f3967f9ea6e5`。初始确认随基线改变而失效。若批准要求双跑，再核实这次预览结果，重新输入新批准的迁移确认，重复本段。两轮都在归档前完成。维护窗口过期或任意输入、来源与时钟不符时停止，不续用旧批准。

### 3. 交接主包，逐行确认后归档

迁移摘要与归档摘要用途不同。进入下列步骤后，仍须人工逐段确认在批准时间内。原 [window.mjs](../wave1/maintenance/window.mjs) 校验截止点，不替操作者判断部署窗口有效期。

```powershell
$archive = $target + @("--until=$from")
node "$w/maintenance/window.mjs" @archive --preview
if ($LASTEXITCODE) { throw 'archive preview' }
```

按[主包维护手册](../wave1/maintenance/README.md)逐项核验 `seq`、UTC、来源、资格及关联。必须每行合格、退出码 0，且 `count` 和 `reviewed` 分别与迁移预览的 `pending` 和 `reviewed` 一致。不同则停止，禁止自动把预览输出当确认。只使用本次归档确认。

```powershell
$count = Read-Host '逐项核准的 count'
$review = Read-Host '逐项核准的 reviewed'
$batch = Read-Host '本批独立批准的归档 confirmation'
$approved = @('--confirm-stopped=writers-and-consumers',"--count=$count","--reviewed=$review")
node "$w/maintenance/window.mjs" @archive "--apply=$batch" @approved
if ($LASTEXITCODE) { throw 'archive stopped' }
node "$w/maintenance/window.mjs" @archive --preview
if ($LASTEXITCODE) { throw 'archive verification' }
```

应全部 `failed`、`eligible=true`、`linked=false`。按主包手册单独确认 pending、jobs、locked 全为零，检查后关闭计数会话。原 `acl/cutover.mjs`、`02-archive.sql` 和 `seeds/seed.mjs` 仍只用于克隆，不得与这里的流程混用。

### 4. 按独立批准安装 Router 0.1 与企业指南

```powershell
node "$w/maintenance/window.mjs" @archive "--seed=$batch" @approved
if ($LASTEXITCODE) { throw 'seed stopped' }
```

沿用原归档授权参数，仅在有效归档、停写停消费者和种子许可齐备时执行。既有表内同事务写入 Router 和指南，冲突回滚该次种子。按主包手册核对两个内容摘要和原业务配置。再执行时两项插入数均应为零。放行前再次独立确认无历史待消费项、外发目标、跨波冲突或权限漂移。**任何服务启动均需另行授权。**

## 失败与回退

- 任何步骤异常立即停止后续操作，保持隔离、保留脱敏回执。六步在同一事务内，提交前报错或断连即回滚。提交回执丢失时不得猜测结果，先独立复核当前目录与账本。归档前可重新只读预览，核对初态或完成态。存在维护账本时迁移入口拒绝再次执行。
- 仅退归档时，先获恢复授权，在仍独占的有效窗口内复核原归档后状态、原截止点和批次，再单独执行以下命令。恢复后 `pending` 可被直接轮询，保持消费者关闭。重复恢复应为零变化。它不撤销已提交的迁移和种子。

```powershell
node "$w/maintenance/window.mjs" @archive "--restore=$batch" @approved
if ($LASTEXITCODE) { throw 'archive restore' }
node "$w/maintenance/window.mjs" @archive --preview
if ($LASTEXITCODE) { throw 'restore verification' }
```

- 迁移已提交且需整批退回时，保全当前库和异常证据。按已批准的独立灾备方案在新异名库恢复开窗前备份，核对目录、ACL、成员数据、队列、历史记录和兼容的旧应用制品，再单独决策切换。切换目标 OID 变化后此入口不再适用。不得直接覆盖原库、重授整表、删除账本或绕开守卫。已开放写入时须另审增量保全。

## 验证范围

[回执](verification.json)保留输入、两个独立 PG15.19 快照克隆和双跑结果。以下复验需要既有只读快照授权。它从 `torchling3` 非干扰只读快照新建两个独占目标，只向克隆执行测试 SQL，最终按库名、OID、属主核实销毁，不生成固定目标许可。

```powershell
node "$p/verify.mjs" --snapshot
if ($LASTEXITCODE) { throw 'snapshot verification' }
```

对照库 1450600 原样执行主包 Graphile 队列与六份原始 SQL 两轮。附包库 1457226 使用相同业务载荷验证整笔回滚，再执行两轮，目录摘要分别与对照的 2766 项初态、2832 项终态匹配。摘要涵盖治理和队列的表、列、函数、ACL、触发器、约束、索引和策略，不是全库数据备份。覆盖 16 个拒绝条件。主包归档、重跑、恢复、重跑的变更数依次 12、0、12、0，Router 和指南先各插入 1，复跑各 0。两个最终库及两个早期单项试验库均已销毁。本次未执行固定目标入口、真实窗口备份切换、Worker、API、Web 或其他波次验收。

## 最终门禁

在 dev 目录执行，在独立且从未使用过的 D 盘临时索引中覆盖全部有效工作区文件。下列 Git 指令仅可在新建独立 PowerShell 进程中按顺序执行。只用 HEAD 构建临时索引，禁止指向共享索引。启用长路径并关闭该进程的文件系统监视。未调整规则、根配置或忽略清单。

```powershell
$ErrorActionPreference = 'Stop'
$p = 'yansheng/governance/wave1-deploy'
$env:GIT_INDEX_FILE = Join-Path 'D:\Codex\Temp\Torchling-3.0\Wave1-C' ("checks-"+[guid]::NewGuid().ToString('N')+".index")
if (Test-Path -LiteralPath $env:GIT_INDEX_FILE) { throw 'index collision' }
$env:GIT_OPTIONAL_LOCKS = '0'
$env:GIT_CONFIG_COUNT = '2'
$env:GIT_CONFIG_KEY_0 = 'core.longpaths'
$env:GIT_CONFIG_VALUE_0 = 'true'
$env:GIT_CONFIG_KEY_1 = 'core.fsmonitor'
$env:GIT_CONFIG_VALUE_1 = 'false'
$env:COREPACK_ENABLE_NETWORK = '0'
$env:npm_config_offline = 'true'
$env:RAKAZO_ENV_FILE = 'none'
$env:RAKAZO_LIVE_MODEL_CATALOG = 'off'
$env:DATABASE_URL = $null
$env:DATABASE_MIGRATION_URL = $null
$env:VERIFY_DATABASE = $null
$env:COPY_TEST_DATABASE = $null
git read-tree HEAD
if ($LASTEXITCODE) { throw 'index' }
git add --intent-to-add -- .
if ($LASTEXITCODE) { throw 'untracked inputs' }
pnpm exec biome check --error-on-warnings --reporter=summary $p
if ($LASTEXITCODE) { throw 'biome' }
pnpm exec biome lint --only=suspicious/noUndeclaredEnvVars --error-on-warnings --reporter=summary $p
if ($LASTEXITCODE) { throw 'environment' }
pnpm checks
if ($LASTEXITCODE) { throw 'checks' }
```

实测独立索引 8502 项，其中源码 6490 项。主包目录 124 项、附包 20 项全部入索引，无遗漏、缺失或未忽略未跟踪项。全仓 `pnpm checks` 含 import-boundaries、folder-size 在内 223/223，失败与跳过均 0。附包 Biome 联合检查和环境变量专项各 10 文件，无错误、警告或提示，均退出 0。SQL 不在 Biome 支持范围内，由独立字节比对与实际 PostgreSQL 验证覆盖。
