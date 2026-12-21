# 炬灵 Wave 1 A 验证记录

2026-12-14 UTC。本机专用 PG15 一次性快照克隆，源仅作非干扰只读快照。应用登录 `rakazo_app`，安装、核验和归档使用原属主 `tlowner`。未启动服务、调用模型、向外部发送业务数据、变更共享角色或策略。没有线上切换。集成顺序、归档确认、双跑、审计、恢复和重新启用条件见 [操作说明](README.md)。按实库对象和源码调用核对见 [差异矩阵](matrix.md)。

## 2026-12-15 本地时间 · 最终复验

本轮 pgEnv 复用 rehearsal/environment.cjs 的 windowsEnvironment 校验本机 SystemRoot。未修改 PG 登录、身份、权限、目标或归档条件。两轮安装、05 与成员增量向 06 过渡、历史兼容、空队列初始化和缺策略拒绝均实跑。verify.mjs --members 使用 1330708、1337358、1343985、1350571，cli-checks.mjs 使用 1357199，batch-checks.mjs 使用 1363788。全部通过并核销，快照与命令见[实测记录](../freeze/database.json)。整批 CLI 复核预览、确认错误拒绝、应用及恢复与各自幂等复跑。追加一项合成回合的专测验证旧确认拒绝及应用 13、0，恢复 13、0。未在真实新增第十三项的历史快照重测。

路由实现已拆出 turn-routing.ts，私有技能只对输出校验失败执行一次修复。调整后重新运行上述六库。以下为前次独立门禁与测试说明，文件表按本次实际版本更新。原文可从[封存记录](../freeze/README.md)恢复。

## 2026-12-15 本地时间 · 跨包测试入口复验

六个检查脚本的 16 处跨包源码引用已移除。独立索引的 `import-boundaries` 修复前报 16 处 ACL 违规，修复后 30 项通过。此后同一独立索引运行 `pnpm checks`，223 项全部通过，失败、跳过、取消均为 0。索引列出 8450 项，含全部 28 个 ACL 文件，无遗漏或缺失文件。门禁读取当时的并行工作区，结果只对应本次快照。未修改门禁、排除项、共享索引、Web、包配置或业务源码。

`runtime.test-support.mjs` 用 testkit 已声明的依赖，固定解析 `@rakazo/db`、`@rakazo/db/torchling-bot-drafts`、`@rakazo/adapters`、`@rakazo/api/test-torchling` 和 `@rakazo/adapters/test-torchling`。DB 已有根出口及草稿子路径足够。API、适配器的专用测试子路径由 B 提供。直接用 CommonJS 加载适配器会因其依赖仅支持 import 而失败，因此通过 `createRequire` 的 `resolve` 核验每个包的公开入口，再用 Node 的 ESM 导入解析结果，确保 DB 租户上下文一致。没有拼接内部源码路径。实测 18 个导出全部可调用。

下表以各脚本第一个 `export async function` 起至文件末尾为范围，换行统一为 LF、去掉末尾空白，对 UTF-8 字节计算 SHA256。六份测试主体修改前后逐项相同，真实 SQL、正常与拒绝用例均原样保留。

| 脚本                  | 修改前后相同的测试主体 SHA256                                    |
| --------------------- | ---------------------------------------------------------------- |
| dispatch-checks.mjs   | c064e56f5a7dd48dd178576531fa43207402829920b395ad6040438cffa5a7b5 |
| draft-checks.mjs      | dff9153a0d39d6c1ff5209c328e07e2363b25e63a33130974d07c56b8bf8de19 |
| model-checks.mjs      | a52f739a8772f5bf3fd9596111d7dab822de817225111f5a3ed29d140e5d0a9b |
| publishing-checks.mjs | 78f2abeddd438f507b131ce218919fb355e8c6c63ff9890fb462577cbce8f208 |
| runtime-checks.mjs    | af70a80013aa781b16c0d8cff12f7e73c9bf3d85ca1109ad330525de97fb3fcf |
| workflow-checks.mjs   | 5b2f9e107f93feb91555c87d0919a226bb468e8018eb7be31348bd4f7aafd56e |

本轮以 `verify.mjs --members` 验证，未重生成已交付矩阵。对比 317 个表和视图、12 条序列、189 个非扩展函数、225 条策略，51 个关系的变更与上轮一致。两轮权限清单相同，任命两表裸读均拒绝。原生租约、跨连接独占行锁、错误纪元、解锁重放、私人技能登记、模型与用量、草稿生产消费、锁超时重试、规格及提案、工作流、四身份任命和跨租户拒绝全部通过。两组私聊检查分别为 407 和 460 毫秒。成员 SQL 使用 D 更新的版本 `6bee721b…`，完整摘要在文末。源库仅用于非干扰只读快照，未启动服务或写入线上数据。沿用 12 条真实快照，未改归档工具、未重做上一轮单独的 13 条合成批次演练。

| 本轮专属 PG15 验证                                 | 克隆 OID | 内存快照 SHA256                                                  |
| -------------------------------------------------- | -------- | ---------------------------------------------------------------- |
| 增量双跑、运行时、动态归档、四身份任命             | 1103635  | 80221b0666b50362a362f4df0ef1bdae6b7767df715a47c59014bf43e5bcfed5 |
| 05 与新成员版追加 06、全量复跑、受限目录和越界账号 | 1110361  | da32fc14b1858737631279e5ed65e2e06008bcf99e8cc8c30087d70e5bef12a1 |
| 固定 12 条、第二组真实运行时                       | 1123632  | a84e86d2000597c956b91f03730ec892cb50a9076f7b0cb1c6af5f14547a8aca |
| Graphile 全新安装两次、缺少原策略时拒绝            | 1130233  | 881e02fd92249d611a15ad99d752c46006f8dcd65ca765832b75da2193c2a5f5 |

逐库普通 DROP 和复核成功。对本轮四个 OID 再次查询得到 `verified 4 remaining 0`。下列复验命令从工作区根目录的独立 PowerShell 启动。Node 24.24.0，pnpm 12.18.0，HEAD `73c81a261c2aa5ada3ef547df6228c4723982249`。索引从 HEAD 新建，18 个工作区缺失路径只从个人临时索引剔除，再纳入未忽略的现有文件。Git 对原 round9 的一个历史临时路径有目录告警，不影响文件完整性检查。

```powershell
Set-Location -LiteralPath dev
$ErrorActionPreference = "Stop"
$env:COREPACK_ENABLE_NETWORK='0'
$env:npm_config_offline='true'
$env:RAKAZO_ENV_FILE='none'
$env:RAKAZO_LIVE_MODEL_CATALOG='off'
$env:DATABASE_URL=$null
$env:DATABASE_MIGRATION_URL=$null
$env:VERIFY_DATABASE=$null
$env:COPY_TEST_DATABASE=$null
$env:TSX_DISABLE_CACHE='1'
$env:TEMP=Join-Path 'D:\Codex\Temp\Torchling-3.0' ('Wave1-A-'+[guid]::NewGuid().ToString('N'))
$env:TMP=$env:TEMP
$env:GIT_INDEX_FILE=[System.IO.Path]::Combine($env:TEMP,'checks.index')
$env:GIT_OPTIONAL_LOCKS='0'
$env:CI=$null
$env:GIT_CONFIG_COUNT='2'
$env:GIT_CONFIG_KEY_0='core.longpaths'
$env:GIT_CONFIG_VALUE_0='true'
$env:GIT_CONFIG_KEY_1='core.fsmonitor'
$env:GIT_CONFIG_VALUE_1='false'
$env:GIT_ALTERNATE_OBJECT_DIRECTORIES=git rev-parse --git-path objects
if ($LASTEXITCODE -or -not $env:GIT_ALTERNATE_OBJECT_DIRECTORIES) { throw 'objects unavailable' }
$env:GIT_OBJECT_DIRECTORY=Join-Path $env:TEMP 'objects'
if (Test-Path -LiteralPath $env:TEMP) { throw 'temporary directory collision' }
New-Item -Path $env:GIT_OBJECT_DIRECTORY -ItemType Directory | Out-Null
git read-tree HEAD
if ($LASTEXITCODE) { throw 'temporary index unavailable' }
@'
import {execFileSync} from "node:child_process";
const gone=execFileSync("git",["ls-files","--deleted","-z"]);
if(gone.length) execFileSync("git",["update-index","--remove","-z","--stdin"],{input:gone});
'@ | node --input-type=module -
if ($LASTEXITCODE) { throw 'temporary index preparation failed' }
git -c core.longpaths=true add --intent-to-add -- .
if ($LASTEXITCODE) { throw 'intent listing failed' }
git ls-files --others --exclude-standard | Measure-Object
git ls-files --deleted | Measure-Object
git ls-files -- yansheng/governance/wave1/acl | Measure-Object
node --test scripts/checks/import-boundaries.test.mjs
pnpm checks
pnpm exec biome check --diagnostic-level=error yansheng/governance/wave1/acl
node --import tsx yansheng/governance/wave1/acl/verify.mjs --members
@'
import {session,fail} from "./yansheng/governance/wave1/acl/local.mjs";
const owned=[1103635,1110361,1123632,1130233];
await session("postgres",false,async c=>{
 const r=await c.query("SELECT count(*)::int AS remaining FROM pg_database WHERE oid=ANY($1::oid[])",[owned]);
 console.log("verified",owned.length,"remaining",r.rows[0].remaining);
 if (r.rows[0].remaining) process.exitCode=1;
}).catch(fail);
'@ | node --input-type=module -
```

## 2026-12-14 UTC · 上一轮权限与归档记录

上一轮成员脚本 SHA256 为 `96d6eb44996653102611d1887fbb46390c2355050ce38e6e9e865f9610992702`。下方历史快照与命令保留作独立对照，文末的逐文件摘要对应本轮测试所用版本。

执行顺序为 queue → 01 → 03 → 04 → 05 → 06 → D 的成员增量（联合测试时）→ 任选一种隔离流程。原 01、fixture、local、queue 保持原摘要。确认来源登记已分离，正式工具不提供来源覆盖参数。成员增量仅在专属对照克隆加载，不计入 A 的矩阵。

- `thread-target.ts` 第 550 行在创建原生任务后、建立运行前调用 `bindProjectDispatch`。这条路径实际可达。原先直接关联 principals 和 rakazo_organization_binding 的代码改用 03 的 `pi_bind_project_dispatch`，核对当前租户、操作者、Bot、有效授权和已审计的未消费调度，限定新消息、任务、会话与 nonce。只返回布尔结果。敏感表仍无应用直权。
- 04 仅开放本人合成 Bot 与新项目提案写入、可管理公开 Bot 的规格发布和修订。实测创建、规格版本 1→2 成功。跨租户、失配申请人、无权受众、自行决定、伪改发布状态和重复旧版本被拒绝或零行命中。机构成员确认沿用 D 的专用业务接口。`routes/organization/ai-organizations.ts:77` 挂载 `ai-team-members.ts:174–231`，读取实际决策回执。`threads/thread-send.ts:40` 在第 44 行 modelSetup 及第 64 行发送前拒绝保留命令。该路径无需改动路由或创建模型运行。
- 05 在独立管理员本人空间展示其有权限处理的原 shared 任命，返回 pending、详情、processed。批准、驳回、申请人原空间撤回、重放审计、目标与版本核验通过。自审、受益人、冒用空间、成员越权、撤回他人申请、管理员降权、停用申请人、外组织会话、缺失治理域绑定及摘要漂移均拒绝。仅有一个合法治理域，用失配绑定覆盖拒绝条件。每次调用后核对会话空间恢复。
- 原目录样本中，第二管理员的企业、shared 和个人空间成员资格为真，原申请人和目标映射有效，岗位受众校验为假。两个空间的详情和待审均隐藏，批准、驳回各返回 404 并记拒绝审计，状态保持待审。`governance-access.test.ts:615–626` 对同样场景明确要求隐藏，依据和合法处理方式见 README。B 独立验证原样本可独立审批的管理员中满足受众者为零，另建仅邀请第二人的合成岗位后，05 允许在其本人空间批准或驳回。未改变原岗位受众。
- 06 只撤销两项历史整表 SELECT。原始及装完 05+D 时，两表的整表读、任意列读均为真，直接 EXISTS 可执行。无 RLS、无策略、无独立列授权。依赖检查未发现视图、策略或默认重授。运行时仅通过 reader 的受限函数读写。追加 06 两轮及按完整顺序重跑后，两项 SELECT 均为假，两表 EXISTS 各报 42501。原 reader 读写和业务审计正常。C 独立复核管理员 pending、processed 均为 200，成员 pending 为 403。B 在独立克隆 1070411 按 01、03、04、05、06、D 双跑后复核 303 项，申请人和无关成员直读合成记录均 42501。原受限项仍 404，有权岗位队列 2 项，自审 403，批准和驳回各 200，权限与审计核对通过。
- `accountUsage` 使用真实查询及仅返回合成模型计数的外层投影，验证本人一笔、异组织和异用户筛选零笔。原有 usage_records、usage_record_org、model_cny_rate 读取足够，没有新增读取。四空间 HTTP 归 C 验证。
- API 和适配器类型检查均通过。API 初次报成员测试夹具缺少 email，D 修订后复核通过。三个测试文件共 29 项通过。Biome 错误级检查通过。

## 复验命令

从工作区根目录进入 `dev` 后运行。各验证命令退出码 0。`--matrix` 输出再用仓库 Biome 排版。CLI 测试读取 README 中的安装代码，用独立进程执行 `queue.mjs` 和 `cutover.mjs`，截止点 `2026-12-14T14:50:00.000Z`。恢复后未启动消费端。

```powershell
Set-Location dev
$env:TSX_DISABLE_CACHE = "1"
node --import tsx yansheng/governance/wave1/acl/verify.mjs --matrix --members
node yansheng/governance/wave1/acl/cli-checks.mjs
node yansheng/governance/wave1/acl/batch-checks.mjs
& ./node_modules/.bin/tsrs.cmd --noEmit -p apps/api/tsconfig.json
& ./node_modules/.bin/tsrs.cmd --noEmit -p packages/adapters/tsconfig.json
& ./node_modules/.bin/vitest.cmd run --no-cache apps/api/src/threads/thread-dispatch-error.test.ts packages/adapters/src/models/torchling-router/author-skill.test.ts packages/adapters/src/models/torchling-router/router.test.ts
& ./node_modules/.bin/biome.cmd format --write yansheng/governance/wave1/acl/README.md yansheng/governance/wave1/acl/matrix.md
& ./node_modules/.bin/biome.cmd check yansheng/governance/wave1/acl apps/api/src/threads/project-draft-dispatch.ts packages/adapters/src/models/torchling-router/route-plan.ts --diagnostic-level=error
```

## 运行时与历史队列实证

- 快照及队列身份校验、目标不符拒绝、Graphile 既有迁移 1–20 和授权安装各两次。比较 317 个表及视图，51 个关系有权限变化，含两项收回，12 条序列无变化，安装后 189 个非扩展函数。225 条策略及相关表的 RLS 开关不变，两轮清单一致。另作不含 Graphile 的快照，全新安装和复跑到 20，未配置获准队列策略时运行 ACL 拒绝。应用角色在具备原策略的克隆成功投递和移除测试作业。
- 应用直接访问四个受保护关系、计划表或单读 plan 以及调用受限检查函数均被拒绝。原 `check_governance_access`、`check_home_role`、`check_workspace_reader` 通过。调试角色、函数属主、search_path、执行权限、无会话结果为空及禁止直写调试授权均通过。未重新安装旧调试 DDL。
- 原生租约合法保存、幂等首写、当前租户转入受限函数、技能登记、关联、紧邻读取和撤销通过。无上下文、错误组织、成员、空间、线程、任务、消息、运行、租约持有人、fence、过期租约及伪造技能被拒绝。私聊由两个不同连接各持一个真实待答行锁，另用运行连接核验。合法回合通过，缺少事务号、冒用其他活跃事务、错误成员或 Bot、相同低位但不同纪元、溢出、解锁后重用被拒。两轮整组私聊验证耗时 584 和 1418 毫秒，未自阻塞。
- 正常写入 usage 触发组织归属。Prisma 配置及账户模型、主备顺序反转、手选备选、撤销、租户不可见、数据许可用户/空间/接收方/版本过滤通过。只用合成测试值，不解析真实密钥。目录行锁成功，目录实际更新及工作流锁列更新被拒。角色固定、委派与回写、实例、节点、事件、产物和触发器 outbox 通过。
- 原 `consumeDraft` 开启实际消费开关。空队列成功，普通租户领取被拒且行未变化。合法、任务越界、耗尽重试三个合成作业分别得到 WRITTEN、TASK_OUT_OF_SCOPE、WRITE_RETRY_EXHAUSTED。只落一条草稿及三条写入审计。
- 原 12 条真实快照上，新旧路径分别预览、归档、重复归档、恢复、重复恢复。独立 CLI 默认及显式预览一致，错误确认退出 1。写入变化依次为 12、0、12、0，pending 依次为 0、0、12、12，完整行摘要复原，异批记录和无关作业保留，动态审计仅各一条。负例含错误截止点、额外合成行、12 减至 11、数量恢复但版本漂移、应用持锁 55P03、相关 Graphile 作业、账本互斥、恢复后复用旧确认、tester14 合成越界账号。未用真实用户数据模拟反例。

- 草稿实跑 prepareChatDispatch → bindProjectDispatch → chatDraftService → consumeDraft，另跑 enqueueDraft 直入队。校验错误身份、不同摘要、错误租约、重复调用、重复回执和无人领取。第二连接实际锁住 project_grants，首次消费记 LOCK_TIMEOUT 且无半成品。释放锁后仅在夹具里将重试可用时间提前，第二次消费 WRITTEN，作业 attempts=2，正文已清空，只有一条成品，队列随后为空。未等待真实退避周期。
- 03 核验私聊完整 xid8 与活动状态，关联当前库应用进程、目标行 xmax、关系锁和 NOWAIT 冲突。新任务、消息、作业的 xmin 与当前事务低位比较，并校验同事务业务记录。动态隔离第 2 版用快照的完整事务号换算 xmin，拒绝半轮以上的歧义。未人为推进集群事务号跨纪元。
- 最终真实快照为 12 条。批次专项只在专属克隆补 1 条合成记录。原正式工具先拒绝该来源，再用独立模块实例仅替换合成来源目录。预览 13 后减至仍合法的 12 条，旧确认拒绝，行版本摘要前后均为 `dc9ba521404ebebe5c31218950b147b4`。恢复数量后旧确认仍拒绝。重新预览后 apply 两次、restore 两次的变更分别为 13、0、13、0，完整行摘要复原。再次确认归档后追加一条新 pending，预览、复用 apply 和 restore 都拒绝，新记录保留，pending=1，审计=3，前后行版本摘要 `b719ac00e66cb5c49cccc2b053685b3b`。行版本摘要为 SQL 内按 seq 排序后对 seq、状态、xmin 的 MD5，仅作相等性核对。
- 早期真实 13 条记录的历史取证单列保留。旧路径固定 12 条校验拒绝额外 seq 15，底层作业数 0，直轮询仍能消费。旧脚本拒绝前后版本摘要均为 `fe45008431e47bca89cd6b0ee0d4f3c9`。早期动态工具在另一份真实 13 条快照归档并恢复。项目经理确认第十三条来源。上述历史记录不能替代当前版本在真实 13 条快照的重验。

## 脱敏快照依据

| 场景                                        | 克隆 OID | 内存快照 SHA256                                                  |
| ------------------------------------------- | -------- | ---------------------------------------------------------------- |
| 权限双跑、原生与私聊、草稿、任命            | 1017324  | 78f5cf61155ffba68d668a1a5cabf0578de79fee370c6ed5b39623e7426b8268 |
| 05+D 追加 06 与全量复跑、受限岗位、越界账号 | 1030712  | 296999c9d00d21e1e7e0cc569608a45f5190e809de491939d90f4ba938ec1e1e |
| 旧 12 条与第二组运行时                      | 1043939  | e2eec78d0c61da45d9235b693aad3f8091cc3f5b4b0b3b5087860cf029e60a04 |
| 仅队列新装与复跑                            | 1057178  | 50d1c17da2e839fd03f086a729fb51f7fc8bd89b277bcdbc604667f33622f9c6 |
| 最终安装示例、CLI 与调试门禁                | 1063815  | 2ad2a503b6bb8b3be57663b71f3176a935f1c63f479fc577e7d47d5ddbef22df |
| 真实 12 加合成 1 的专项，独立于授权安装     | 911403   | 795358e97725222121678d3b802d6df6e755eb68b0914fc01bc502bfa3efd312 |
| 原快照直接读取与依赖元数据                  | 1004149  | 707a2a48e297ae23585efeca4477433ba079a40f6059d2c4cfe08bca1a3064b9 |
| 05+D 后追加 06 两轮及正向审批               | 1010698  | 9721563d2e535918ff305f1c73feb41cce6128485f09e3302922ecfd4ffed90c |
| 历史 13 条旧脚本拒绝                        | 218653   | 44692ba23d4ddf809c4dd4a4c6cb582fde1a2681fd466a49a8d127f104f0bfc5 |
| 历史 13 条动态工具                          | 264628   | 254549997b55a4350452ae9a60a88a8a6bd14b1bca42b28dd2cab3c5098b7f51 |

每个测试库以 `pg_dump -w -Fc --lock-wait-timeout=2s` 读取快照。仅队列全新安装场景排除 graphile_worker。PG15 的 `pg_restore -w --single-transaction --exit-on-error` 完成后核对对象。销毁前校验名称、OID 和属主，普通 DROP 后核验不存在，未强制断连。下面的补充只读核对在工作区根目录运行，结果为 `verified 32 remaining 0`。

```powershell
Set-Location dev
@'
import {session,fail} from "./yansheng/governance/wave1/acl/local.mjs";
const owned=[620283,633413,639986,659804,676545,686264,706083,739097,770028,785530,798804,805383,818532,825238,884904,891604,898182,904769,911403,921834,931209,937820,944398,964221,984295,1004149,1010698,1017324,1030712,1043939,1057178,1063815];
await session("postgres",false,async c=>{
 const result=await c.query("SELECT count(*)::int AS remaining FROM pg_database WHERE oid=ANY($1::oid[])",[owned]);
 console.log("verified",owned.length,"remaining",result.rows[0].remaining);
 if(result.rows[0].remaining!==0) process.exitCode=1;
}).catch(fail);
'@ | node --input-type=module -
```

## 风险与未验范围

- 仅验证本地 PG15 快照和合成夹具。未启动在线服务或实发模型请求，未在全新空库从头安装所有业务迁移，未覆盖真实 13 条在最终版本的恢复和真实纪元回卷。C 的服务验收及 B 的 API 交叉验证单独标注。
- `ai_data_consents` 原无 RLS，`public_roster`、既有草稿队列及其他历史表读取边界仍依赖原业务过滤，未扩大或重写。任命两表的收口依赖 06 在基线之后生效。恢复旧快照或重放旧治理函数后须重装增量并重新验收。只在获得授权、停写停消费、确认来源和零残留后按 README 开展后续演练。
- 原有系统上下文、可信 worker、租约和角色管理仍是前置条件。静态扫描无法穷尽动态 SQL 和外部插件。governance 顶层未增加文件，原物理文件 44 个，扣除两项原测试与两项配置为 40，未移动已有文件。

## 文件 SHA256

路径相对工作区。包含本轮实际使用的跨包入口、清单、指南及 D 的成员 SQL，供版本核对。本文档摘要单独通报。

| 文件                                                                   | SHA256                                                           |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------- |
| dev/apps/api/package.json                                              | eef6572aaff3016df31d6b60c044d00562dc3124407bff6183041bb10d96906c |
| dev/apps/api/src/threads/project-draft-dispatch.ts                     | c628ddfa2a33779ff5bfee0d61f923a5544d0f37e38d148f4fd40c241f7341a3 |
| dev/apps/api/src/torchling/torchling.test-support.ts                   | bcfee4801c85997ed6c2706ec395e2fc0a1ef0c301da77618a995eec5a057675 |
| dev/packages/adapters/package.json                                     | 31518f55712e0961f5e54283a1f9c11577054715b755d3feaa7edfe34c131c59 |
| dev/packages/adapters/src/index.ts                                     | 92e2bbb2ca0c51a5c0ceaf87f6f575a3bf90efc16df9f818d3a1f6727525e27d |
| dev/packages/adapters/src/models/torchling-router/author-skill.test.ts | ec3d2fd7d7d8a14a963ae303a7192abb5b1d44016eb92008f90259766e96b70e |
| dev/packages/adapters/src/models/torchling-router/author-skill.ts      | c33580b05a9ac1ba901a96be992777765184f1aa76449c30c5166015e5de80eb |
| dev/packages/adapters/src/models/torchling-router/route.ts             | 3b26bda1726fcd943d57e6be5a48e7ac4f14830d689669cd179315b9e776c29a |
| dev/packages/adapters/src/models/torchling-router/route-plan.ts        | 61890afcb5e0f44d33525dc00abb3035084dbf2c6825d1bd6d961ae19f10c7df |
| dev/packages/adapters/src/tools/torchling.test-support.ts              | b068066fe432fd98439a44927117c906a8610789ffdc2d47c0ffb9f50b6e2e3a |
| dev/packages/adapters/src/tools/torchling-skill-guide.json             | b00101adf6160cc2237aa02f44f515d90699ccf1a8fc818b33b4a9eb05ac1cae |
| dev/packages/db/package.json                                           | 5ff17cc00d94b932be493f9a131d2d6723c755a1d3a3d0e8161fbf3bb57f13db |
| dev/packages/db/src/index.ts                                           | 80f0949bca9c50339b1a4ae3e3fe288961056dc8a1afbfa0bdb88c0f3b06c364 |
| dev/packages/testkit/package.json                                      | 2924cd1df1e50c1ff13c352fd06ec00910943292d559c9cef11edf2d26fb4420 |
| dev/yansheng/governance/wave1/acl/01-runtime.sql                       | 46d6e35f17f1b205015484e4c1c9cf1a59c438c9f5081940df81c41784ab55d8 |
| dev/yansheng/governance/wave1/acl/02-archive.sql                       | a7c3d9594c68389e6a04b297d8152beed9ed1d3c833dff439a439135c5973b76 |
| dev/yansheng/governance/wave1/acl/03-dispatch.sql                      | 74876cf3269b9c5db41a4fccaf4fd45b1ebbe79b61cce20c96f509fe4c8b7b6c |
| dev/yansheng/governance/wave1/acl/04-publishing.sql                    | 699f54e118962b08164a7ac20dec1712fe3ca8123baf79226be8715e57b1ea71 |
| dev/yansheng/governance/wave1/acl/05-appointments.sql                  | 2c486ccc8a5501723b8c049e669518f1e09305621c8b7e5f5255798be5e08922 |
| dev/yansheng/governance/wave1/acl/06-appointment-reads.sql             | 02a923c64c39187ab49d1cf2449f3a142eba3066a3531d3a06f19f96f243fc50 |
| dev/yansheng/governance/wave1/acl/appointment-checks.mjs               | a4e410ad13454fd3e25238ebbb14774f88311f569dd5d9cf2af2ccd2609e54c8 |
| dev/yansheng/governance/wave1/acl/archive-checks.mjs                   | e8929f16bfab5f4022fba110957be5df169c7008e9fc6c59b779bc723d4ee45c |
| dev/yansheng/governance/wave1/acl/batch-checks.mjs                     | d2abb28428b713bbf5d1d9cfd5827f22109b5051aabb21b05908259d680291e6 |
| dev/yansheng/governance/wave1/acl/catalog-checks.mjs                   | 86be7100097896476b1e0ddb3d7ae89c55fe94c47896adf3073c14c58a146a74 |
| dev/yansheng/governance/wave1/acl/cli-checks.mjs                       | 1da37077d6b35993f683d49a49e3f6a9281810aeb88064bc844cce2aa77de8dc |
| dev/yansheng/governance/wave1/acl/cutover.mjs                          | 0b5044d4feada51bc7dfc788faed564d4734b2f4f4be39ddb1af9b51cb771783 |
| dev/yansheng/governance/wave1/acl/dispatch-checks.mjs                  | 4fe2295bda977af8fd152ed9ce8d34b0d88fb554dd66e1b89d8034923e062bb6 |
| dev/yansheng/governance/wave1/acl/draft-checks.mjs                     | 1878ad2ed8a5b245d2386f44bbe6e6a704ed6a68f11ec8b31373f577b918fe2d |
| dev/yansheng/governance/wave1/acl/fixture.mjs                          | 09f8e13544f55c185a346e31f46427562552eaec3ed90d63077d4fed0b194d68 |
| dev/yansheng/governance/wave1/acl/local.mjs                            | 6ddbcf6be17f6f753f8c7ae5f9af36216f183887e0fcb96813c793f650369a3d |
| dev/yansheng/governance/wave1/acl/matrix.md                            | adc5c402b89f79cead9c085064aa65b94f90763adb48cf004c79989d4d1f9e54 |
| dev/yansheng/governance/wave1/acl/matrix.mjs                           | 272af9c442d0876c4316de8ff786bd0187e42faa98d0cf87e1043d9b28b6bbda |
| dev/yansheng/governance/wave1/acl/model-checks.mjs                     | 06592edbad73e762f5bc0fe0d68022c45cb5993ae0b5f2229eba274afd978320 |
| dev/yansheng/governance/wave1/acl/publishing-checks.mjs                | a7e7c68b614af419c58ea258d34e5834984bebf739648f511fb5c9b18d0fe89b |
| dev/yansheng/governance/wave1/acl/queue.mjs                            | 04e11342f60eefa9336009ca9f46993b61effe5ba3f8c5d1d461adfc01af3346 |
| dev/yansheng/governance/wave1/acl/README.md                            | 06eb3ef6aecfa0f56f85420b949ca9ec9389f704f3c8c9c5ddb99f7b9df260c9 |
| dev/yansheng/governance/wave1/acl/reviewed-sources.mjs                 | 155a83b5286836842ea896fa99c6a3bf61dc228204fa043c34371c3a1c2c4cf6 |
| dev/yansheng/governance/wave1/acl/runtime.test-support.mjs             | 8ddfbcaf35bc45e90595cc5b9be0cf6ef7d67726e6e61bec09586914807d4020 |
| dev/yansheng/governance/wave1/acl/runtime-checks.mjs                   | 993d207c6d699b0d9ac712fdcad5dbc742084e876ae862db14a49bee76f4d8c8 |
| dev/yansheng/governance/wave1/acl/verify.mjs                           | 93f957b067fdb2b91e3c713a5171d6ba43d0243353b2eaebfa33fe941d9fc5a5 |
| dev/yansheng/governance/wave1/acl/workflow-checks.mjs                  | 156ab5981e414a4fb20533ec5a32d38df42dc2ad870c289836b864ed6874d6f4 |
| dev/yansheng/governance/wave1/organization/01-members.sql              | 6bee721bf0e5c4d52305ca317b81bcc1bfc29e95ffe277806b29d3703232a2b7 |
| dev/yansheng/governance/wave1/rehearsal/environment.cjs                | 8fbef01a2eb642ca15f4b9edd40541fff8818ef5941d24fdb0994f4b7a590422 |
| dev/packages/adapters/src/models/torchling-router/turn-routing.ts      | 14d4e9c8e036cc969f6b42b7aaf659989276e4d0240e75894e5290204113c56c |
