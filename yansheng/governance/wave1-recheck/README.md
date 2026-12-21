# Wave 1 独立交叉审查第 1 节复验

2026-12-15，上海时间。对应 [验收 29 第 1 节](../../../../acceptance/29-Wave1智能运行时ACL种子与AI组织工作流独立交叉审查.md)。本目录只补验收证据，没有更改业务、RLS、原 SQL、旧报告或上线入口。

| 审查项       | 复验结果                                                                                  | 二审边界                                                                                                      |
| ------------ | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 1.1 直接访问 | 完整安装后的七表四操作 28/28 均命中目标表并得到 `42501`。受控入口有正反例                 | 七表原生 RLS、强制 RLS 均关闭，策略总数 0。若要求原生 RLS，仍未满足。由项目方决定是否接受零直权及受限业务入口 |
| 1.2 上文     | 同一公共 Bot 私聊随机事实 → 只问口令 → 取回。新建空会话同问及同一请求去历史均答“不知道。” | 使用无状态回环桩。验证真实上下文传递和落库，未测外部模型能力                                                  |
| 1.3 私人技能 | 同一技能同样例，v1 实测不满足预期 → 套用实测反馈修订 → v2 复测符合预期 → 绑定岗位         | 私人 `practice` 与目录 `run_case` 分开验收。没有将私人技能映射到目录或宣称它通过目录审批                      |

[verification.json](verification.json) 为本批唯一实跑回执。行 511 起为受控对照，559 起为顺序和版本，729 起为隔离，790 起为权限，1147 起为模型请求，1458 起为进程，1531 起为对话，1594 起为技能，1700 起为目录。行号适用于本次排版。业务标识为 SHA256 前 16 位，内容用完整 UTF-8 SHA256，表中仅显示摘要前缀。未保留实际口令、授权头、账号、正文历史或连接参数。完整回执 SHA256 为 `04e5f842a2b22ea22c805ff9838b582d8d2d6a430fd55544817f6a1a316cb939`。Biome 排版后重新解析，与原脱敏输出逐值一致。

## 实跑条件与隔离

- 时间为 02:06:44 至 02:07:27。复用主包 `rehearsal/clone.mjs` 和 `prepare.mjs`，只在本机 PG 15.19 从 `torchling3` 只读身份核验及只读 `pg_dump` 快照。源库 OID 16384，回环 55434。一次性独占克隆 OID 1503761，维护连接用 `tlowner`，克隆与来源均核验 UTC。应用全程 `rakazo_app`。直接探测前、服务启动前、服务退出后其他客户端数均 0。
- 每轮顺序为 `acl/queue.mjs` → `acl/01-runtime.sql` → `acl/03-dispatch.sql` → `acl/04-publishing.sql` → `acl/05-appointments.sql` → `acl/06-appointment-reads.sql` → `organization/01-members.sql` → `acl/02-archive.sql` 预览、应用 → `yansheng/router/install.mjs` → `seeds/seed.mjs`。完整双跑。历史清单匹配 12 条，无差集，首轮 pending 12 → 0，次轮 0 → 0，jobs 均 0。服务前后 12 条均隔离，重放 0。首轮新装指南 1，次轮路由和指南新增均 0。未调用部署附包或固定库窗口。
- 主包先拒绝历史作业、运行中任务及预存模型和外发凭证。克隆中停用活动例行任务 0、移除外发连接 2。仅导入一个未改写的目录草稿作为输入。所有应用操作走合成登录、真实授权和业务接口，观察连接只核对本批数据。`services.mjs` 基于主包同名启动器，复用原 `offline.cjs` 和受限进程环境，`NODE_ENV=test`、`AGENT_RUNTIME=pi`。子进程仅可写本次临时目录，模型只可访问指定回环桩。未占用 53134 或 54134。
- 实际 API 端口 44224，桩端口 47962。API PID 60200 在新会话请求时受控优雅排空，交给独立 Worker PID 121480，然后本批 API PID 91728 重启读回。应用连接分别观察到 1、8、4 条。通过进程回报的本地套接字端口关联桩请求。14 个模型 POST 均为流式，路由使用 Responses，三个问答、两次私人练习与一个目录用例均由同一个 Worker 发出 Chat Completions。两次创作由真实 API 内联执行。合法业务 `42501`、阻断外发、进程 SQL 错误均 0，三个进程退出码均 0，已按本次名称和 OID 核验并销毁克隆。
- 调试批次另计。1463973、1470620 没有找到符合条件的新公共会话，1477317、1483866 仅在克隆核对合成账号可用性，1490415 因桩尚不识别原生时间后缀而停止，1497062 首次联通。均已核销。上述数据未并入定稿回执。

## 1.1 最终成员增量后直接实测

[access.mjs](access.mjs) 使用 `session(name,true,...)` 直接登录，`current_user=session_user=rakazo_app`，非超管，无 BYPASSRLS、CREATEROLE 或其他角色成员资格。模式有 USAGE、无 CREATE，连接可写。会话参数 `row_security=on` 与关系本身的 RLS 开关是两件事。七表属主均 `tlowner`。各表的四类表级权限、三类任意列读写权限、REFERENCES、TRIGGER 和 TRUNCATE 均为 false。

| torchling_governance 表     | 探测普通列      | SELECT | INSERT | UPDATE | DELETE | RLS / FORCE / 策略数 |
| --------------------------- | --------------- | ------ | ------ | ------ | ------ | -------------------- |
| appointment_audit           | trace_id        | 42501  | 42501  | 42501  | 42501  | 关 / 关 / 0          |
| appointments                | id              | 42501  | 42501  | 42501  | 42501  | 关 / 关 / 0          |
| dm_review_scope             | org             | 42501  | 42501  | 42501  | 42501  | 关 / 关 / 0          |
| principals                  | principal_id    | 42501  | 42501  | 42501  | 42501  | 关 / 关 / 0          |
| project_sources             | project_id      | 42501  | 42501  | 42501  | 42501  | 关 / 关 / 0          |
| rakazo_organization_binding | organization_id | 42501  | 42501  | 42501  | 42501  | 关 / 关 / 0          |
| router_plans                | org             | 42501  | 42501  | 42501  | 42501  | 关 / 关 / 0          |

每格独立 `BEGIN READ WRITE`、执行单表 SQL、无条件 `ROLLBACK`。用 `WHERE false` 限制为零行，写操作只用常量，不借用目标列读取或其他表。只计 PostgreSQL `aclcheck_error` 且错误中命中准确表名的 `42501`。`access.tables[].results` 保存 SQL、SQLSTATE、例程、目标命中和回滚。主包内置任命两表只读拒绝另列 `expectedDirectDenials`，未重复计入。初始这两表整表可读，每轮 06 和成员增量后整表、任意列均不可读。

同一克隆正例见 `stages[0]` 和 `http`。`apps/api/src/routes/organization/public-appointments.ts:38–45,109–123` 通过 `gov_identity`、`gov_positions`、`gov_subjects`、`gov_requests`。管理员和成员各读到 1 个岗位，管理员待处理、已处理队列均 200，普通成员待处理队列 403。另有普通成员设置企业模型和激活路由两个预期 403。原生路由和公共私聊成功写入受控计划，应用仍无 `router_plans` 任意列读权。没有以 HTTP 拒绝替代 SQL 拒绝，也没有据此推定所有行级业务授权均已穷举。

## 1.2 请求级上下文对照

[conversation.mjs](conversation.mjs) 用密码学随机数产生 128 位一次性合成事实，首轮只回复“已记下本次约定。”。第二轮请求正文仅为“刚才约定的口令是什么？”。两次私聊 POST 均 202。按组织、用户、Bot、会话、nonce、回合、计划核对，两个 `done` 的数据库输入和回答摘要与业务 GET 读回一致。`apps/worker/src/company-private-chat.ts:70–81,146–162,214–218` 只重放前 24 个已完成回合并回写。

| 请求   | 会话             | 用户消息         | 路由运行         | 输入摘要     | 回答摘要     |
| ------ | ---------------- | ---------------- | ---------------- | ------------ | ------------ |
| 首轮   | 35dee5bec0286fdd | b17ef6d19c7a5b1e | bb90867313ea0a25 | 5ce2af1661e3 | e672d7556031 |
| 追问   | 35dee5bec0286fdd | 4523540f1504cd17 | cb158d20b12ed47b | fcaaa2173343 | 802b4a79c4d8 |
| 空会话 | d556363e5d814949 | 932cac1548c47898 | cb1c6cc4b96aeb69 | fcaaa2173343 | 16a375a9d5a4 |

[history.mjs](history.mjs) 的 `respond(messages)` 没有会话状态或预期口令参数。只从本次请求中排除当前输入后的唯一一条符合模板的 user 消息提取值。`httpStub[].proof` 按顺序列角色及文本摘要。追问请求为 system、首轮 user、首轮 assistant、当前 user，前两条业务历史逐一与落库摘要吻合，口令在请求内只出现一次。对同一份追问分别移除全部前文、只移除前轮用户消息保留 system 和 assistant，均得到“不知道。”（摘要 `16a375a9d5a4…`）。

公共私聊按 `org,bot,member_id` 唯一建会话，见 `apps/api/src/routes/company-private-chat.ts:263–284`。为避免清空历史，独立实跑对照用同一账号通过正式接口新建私人团队，在其负责人新线程同问，Bot 和通道与公共私聊不同。查库证实起始消息 0，模型只有 system 和当前 user，返回“不知道。”。`packages/adapters/src/runs/assembly/run-assembly-context.ts:439–469` 在问题后附加当前时间等元数据，故原始请求摘要 `21300b55725a…` 单列，去元数据后问题摘要与追问一致。`native.mjs` 将库中源消息、回复 ID 和落库 blocks 摘要关联到授权 `threads.get`，按 ID 只取对应文本，确认用户问题及答复完全相同。另有 3 条纯函数测试验证不同随机值、无历史、歧义、其他角色和当前输入泄题拒绝。

## 1.3 同技能复测与目录边界

本批 `training.create.skill = training.update.skill = v1.native = v2.native = binding.skill = c2e0bc5261a58b4e`。两次均在同一私人主 Bot 会话，创作请求带完整官方指南。v1/v2 表示两个正文 SHA256，对应 `version=digest`，与岗位修订号分开。两个样例输入均为“第一批 66 件，第二批未填。”，摘要 `a8abfdbeb344…`，预期均为“请补充第二批件数。”。

| 处理          | 运行或练习 ID 摘要    | 版本摘要     | 结果                                                                      |
| ------------- | --------------------- | ------------ | ------------------------------------------------------------------------- |
| skill_create  | 03d669675a7d1b09      | 67f989586f12 | 登记用户技能，初始无练习                                                  |
| practice v1   | 87c8ce725b63ca81      | 67f989586f12 | 合计 66 件。输出 4d96d12403e1…，评价 revise                               |
| skill_update  | cb69eda1592ac093      | d4587a43d07d | 原文摘要等于 v1，修改指令包含上步实际返回值。随后携旧摘要练习 409，未入队 |
| practice v2   | 42b46e3cc8e8c187      | d4587a43d07d | 请补充第二批件数。输出 cdb0506b5e5e…，评价 pass                           |
| bind          | 岗位 3b8515c4fc982f49 | d4587a43d07d | revision 0 → 1，API 与数据库一致，两个版本的结果保留                      |
| 独立 run_case | 7ca3d817bb4d4316      | 880f7c3fd70d | SK-001 1.0.0 TC-01，输入 eb271241c85e…，输出 64 字 f6f136586770…          |

[training.mjs](training.mjs) 明确把第一次 GET 实测输出作为用户反馈，并核对创作请求中的反馈摘要，未假设模型自动读回上一轮练习。[cases.mjs](cases.mjs) 核对组织、用户、工作台、Bot、技能、版本和用例。三次 `skill_case_runs` 均观察到 queued → running → ready。桩按本次实际指令和输入决定输出，正文摘要与模型收到的指令前缀一致。模型输出、数据库 sha256、数据库重算和授权读回均相符。两个私人练习的 case_id 由各自请求生成，不用它代表样例相同，比较输入和预期的摘要。

业务契约从 `dev/` 查阅。

- `apps/api/src/routes/skills/personal-skill-training.ts:27–48,84–120` 仅提供 bind、practice、evaluate。`packages/db/src/spaces/personal-skill-training.ts:36–75` 注册私人技能并按当前正文摘要入队，写入 native_skill、practice_input、expected_output。
- `packages/adapters/src/models/torchling-router/author-skill.ts:123–148,184–215,279–295` 调用 skill_read 读取指南及待修订原文，以 action、request、original 生成，再调用 skill_create 或 skill_update。`packages/adapters/src/tools/skill-tools.ts:335–345,401–414,544–581` 分别返回 latestPractice、注册、新正文按 existing.id 写回。
- `apps/api/src/routes/skills/skill-center.ts:31–60,75–88,179–207,219–228,278–297` 需要已存在的 SK 编号、三段版本、目录摘要、revision 和所属用例。测试证明要求 native_skill 为空。安装从目录流向原生技能。`yansheng/skills/import-catalog.mjs:81` 负责从目录导入版本。未找到将该私人技能直接转目录版本、发布或绑定目录用例的业务契约。
- `apps/worker/src/skill-case-runner.ts:31–59,71–94,115–120` 按 native_skill 分支核验正文与输入，目录分支读包内 SKILL.md 和匹配案例。目录草稿来自 `yansheng/skills/catalog.v1.json`，由冻结 `rehearsal/prepare.mjs:179–196` 在克隆原样装载，独立 ID 摘要 `825e86f16a997ec9`。只验证 run_case，未提交 tested、审批或发布。

## 复验手册

本机 Windows PowerShell 新进程中从 `dev/` 执行，Node 24.24.0、pnpm 12.18.0、Biome 2.6.6。先用离线校验，`verify.mjs` 不加载登录或连接配置。它复算主包 163 项、部署附包 19 项、本目录全部清单项、19 项脚本和契约摘要、主包准备阶段 52 项输入标记（含独立目录包摘要），并逐格核对三项关联。清单仅排除自身。

```powershell
Set-Location -LiteralPath 'D:\Codex\Projects\Torchling-3.0\2026-12-13\dev'
$p='yansheng/governance/wave1-recheck'
$w='yansheng/governance/wave1'
node "$p/verify.mjs"
node --test "$p/history.test.mjs"
```

实跑只限同一已授权的本机合成环境。需已有离线依赖、原合规本地连接及合成登录机制、PG15 客户端和新建临时数据库权限。不接收指定库名、用户或连接串。未获快照授权时只运行上面的离线校验。实跑输出 `result` 加一行脱敏 JSON，保留原回执，不将新批次覆盖本文件。每次随机事实、ID、端口、时间与数量可变化。失败时检查 `failure` 及 `clone.dropped`，禁止强停无关会话。

```powershell
$env:COREPACK_ENABLE_NETWORK='0'
$env:npm_config_offline='true'
$env:RAKAZO_ENV_FILE='none'
$env:RAKAZO_LIVE_MODEL_CATALOG='off'
$env:DATABASE_URL=$null
$env:DATABASE_MIGRATION_URL=$null
$env:VERIFY_DATABASE=$null
$env:COPY_TEST_DATABASE=$null
$env:TSX_DISABLE_CACHE='1'
$env:TEMP='D:\Codex\Temp\Torchling-3.0\Wave1-C'
$env:TMP=$env:TEMP
$env:GIT_INDEX_FILE=[IO.Path]::Combine($env:TEMP,'checks-'+[guid]::NewGuid().ToString('N')+'.index')
node "$p/integrate.mjs" --snapshot
if ($LASTEXITCODE) { throw 'recheck' }
```

### 全仓门禁

沿用上述离线环境和全新临时索引路径。仅跑门禁时跳过 `node ... --snapshot` 和紧随的退出码检查。不得对共享索引执行这些命令。未修改白名单、忽略项或规则。

```powershell
$env:CI=$null
$env:GIT_OPTIONAL_LOCKS='0'
$env:GIT_CONFIG_COUNT='2'
$env:GIT_CONFIG_KEY_0='core.longpaths'
$env:GIT_CONFIG_VALUE_0='true'
$env:GIT_CONFIG_KEY_1='core.fsmonitor'
$env:GIT_CONFIG_VALUE_1='false'
if (!$env:GIT_INDEX_FILE -or (Test-Path -LiteralPath $env:GIT_INDEX_FILE)) { throw 'index collision' }
git read-tree HEAD
if ($LASTEXITCODE) { throw 'index creation' }
git add --intent-to-add -- .
if ($LASTEXITCODE) { throw 'intent' }
$all=@(git -c core.quotePath=false ls-files)
$mine=@(git ls-files -- "$p/")
$disk=@(Get-ChildItem -LiteralPath $p -File -Force -Recurse)
$diff=@(Compare-Object ($disk | ForEach-Object {"$p/$($_.Name)"}) $mine)
$others=@(git ls-files --others --exclude-standard)
$missing=@(git ls-files --deleted)
$intent=@(git diff --name-only --diff-filter=A --no-ext-diff --)
if ($others.Count -or $missing.Count -or $diff.Count) { throw 'scope mismatch' }
pnpm exec biome check --error-on-warnings "$p" --reporter=summary
if ($LASTEXITCODE) { throw 'biome' }
pnpm exec biome check --error-on-warnings "$p" "$w" "$w-deploy" --reporter=summary
if ($LASTEXITCODE) { throw 'biome combined' }
pnpm checks
if ($LASTEXITCODE) { throw 'checks' }
```

HEAD 短标识 `73c81a261c2a`。独立索引 8517 项，含 877 个新增意向项。本目录 15 个文件（清单 14 项和清单自身）全部纳入，目录对比差异 0，非忽略未列项、已列缺失项均 0。Git 枚举期间对历史 `round9-backend/tmp/finalA` 下一个已不存在的 nested 目录发出警告，未改动该目录或排除任何路径。完整 `pnpm checks` 223/223，失败、跳过、取消均 0。纯函数测试 3/3。新增目录 Biome 14 文件，错误、警告、信息均 0。联合两个冻结包 Biome 检查 128 文件，错误、警告均 0，冻结主包已有 140 条 useTemplate 信息提示。以上命令退出码均 0。
