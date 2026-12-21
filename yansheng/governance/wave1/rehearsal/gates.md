# Wave 1 C 本机门禁 · 冻结版

## 配置读取和导入边界

原 12 条 noUndeclaredEnvVars 全在本波新增脚本，按新增警告计 12，存量源文件遗留 0。9 个变量名中 SystemRoot 是已有操作系统变量，API_PORT、DATABASE_MIGRATION_URL、AGENT_RUNTIME、MCP_ALLOW_PRIVATE_ENDPOINT 属已有项目约定，这 5 个名称产生 6 处警告。新增 WAVE_PROCESS、WAVE_STUB_PORT、WAVE_PG_PORT、WAVE_ROOT 4 个名称原有 6 处引用。

| 旧位置                             | 原警告 | 处理                                                                |
| ---------------------------------- | -----: | ------------------------------------------------------------------- |
| access.mjs 8                       |      1 | WAVE_PROCESS 经统一入口验证，仍要求 IPC 和有效克隆                  |
| clone.mjs 62、services.mjs 41      |      2 | Windows 子进程构造校验本机 SystemRoot，只转交必需值                 |
| offline.cjs 10、12–14、38、171–172 |      7 | 进程类型、API、桩、PG 端口，禁止迁移环境、要求 pi、验证私有端点开关 |
| offline.cjs 122、128               |      2 | 移除 WAVE_ROOT 注入，按脚本所在工作区解析固定依赖                   |

遵循 `runRuntimeEnvFromProcess(source)` 入口模式。`environment.cjs` 校验进程来源、范围、唯一端口、test、pi、克隆库名与角色、回环地址和无迁移配置，向调用点只暴露冻结后的非敏感配置。新增三项独立回归验证拒绝错误输入。没有环境空声明、规则忽略、白名单或根配置修改。C 的三处跨包源码导入改为使用 Worker 正式依赖及公开包出口，按 ESM 加载并共享 AsyncLocalStorage。

## 实跑范围

初次独立索引 8443 项，wave1 89 项全部覆盖。完整 pnpm checks 222/223，唯一失败为包内相对导入规则，命中 A 与 B 的检查脚本和原指南引入。协调改造后的中间检查覆盖 8451 项、6478 个导入边界来源、wave1 全部 94 项，223/223。最终冻结时数量见上一级总索引。下列命令在 dev 目录的独立 PowerShell 进程执行。已安装的依赖来自本机。没有外部服务或共享索引操作。

```powershell
Set-Location -LiteralPath 'D:\Codex\Projects\Torchling-3.0\2026-12-13\dev'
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
$env:GIT_INDEX_FILE=[System.IO.Path]::Combine($env:TEMP,'checks-'+[guid]::NewGuid().ToString('N')+'.index')
$env:GIT_OPTIONAL_LOCKS='0'
$env:CI=$null
$env:GIT_CONFIG_COUNT='2'
$env:GIT_CONFIG_KEY_0='core.longpaths'
$env:GIT_CONFIG_VALUE_0='true'
$env:GIT_CONFIG_KEY_1='core.fsmonitor'
$env:GIT_CONFIG_VALUE_1='false'
if (Test-Path -LiteralPath $env:GIT_INDEX_FILE) { throw 'temporary index collision' }
git read-tree HEAD
if ($LASTEXITCODE) { throw 'read-tree' }
git add --intent-to-add -- .
if ($LASTEXITCODE) { throw 'intent' }
git ls-files --others --exclude-standard
pnpm checks
if ($LASTEXITCODE) { throw 'checks' }
node --test scripts/checks/folder-size.test.mjs scripts/checks/ratchets.test.mjs
foreach ($p in @('api','worker','db','adapters')) {
  pnpm --filter "@rakazo/$p" check
  if ($LASTEXITCODE) { throw $p }
}
pnpm exec vitest run --no-cache apps/worker/src/worker-cancellation.test.ts apps/worker/src/workflow-table.test.ts apps/api/src/account/ai-consent.test.ts apps/api/src/routes/company-chat-model.test.ts apps/api/src/routes/company-workspace-policy.test.ts apps/api/src/routes/router-account-models.test.ts packages/db/src/torchling/bot-drafts.test.ts packages/adapters/src/models/ai-consent.test.ts packages/adapters/src/models/model-roles.test.ts packages/adapters/src/models/endpoints/openai-compatible-url.test.ts packages/adapters/src/models/torchling-router/ packages/adapters/src/runs/turn/run-model-start.test.ts packages/adapters/src/tools/torchling-skill-read.test.ts apps/api/src/billing/usage-breakdown.test.ts packages/adapters/src/runs/assembly/run-runtime.test.ts apps/api/src/routes/organization/ai-team-members.test.ts packages/db/src/database/company-home-acl.test.ts
node --test yansheng/governance/wave1/rehearsal/model.test.mjs yansheng/governance/wave1/rehearsal/environment.test.mjs
pnpm exec biome check --reporter=summary apps/api/src/routes/engineering/execution-router.ts apps/worker/src/index.ts apps/worker/src/company-private-chat.ts apps/worker/src/skill-case-runner.ts apps/worker/src/workflow-runner.ts apps/worker/src/worker-cancellation.test.ts packages/db/src/database/scope.ts packages/db/src/spaces/private-ai-organizations.ts packages/db/src/torchling/bot-drafts.ts packages/db/src/torchling/bot-drafts.test.ts packages/adapters/src/models/model-roles.ts apps/api/src/routes/company-workspace-policy.ts apps/api/src/billing/usage-breakdown.ts apps/api/src/billing/usage-breakdown.test.ts yansheng/governance/wave1/rehearsal
$files = Get-ChildItem -LiteralPath 'yansheng/governance/wave1/rehearsal' -File | ForEach-Object { $_.FullName }
pnpm exec biome check --reporter=summary apps/api/src/routes/engineering/execution-router.ts apps/worker/src/index.ts apps/worker/src/company-private-chat.ts apps/worker/src/skill-case-runner.ts apps/worker/src/workflow-runner.ts apps/worker/src/worker-cancellation.test.ts packages/db/src/database/scope.ts packages/db/src/spaces/private-ai-organizations.ts packages/db/src/torchling/bot-drafts.ts packages/db/src/torchling/bot-drafts.test.ts packages/adapters/src/models/model-roles.ts apps/api/src/routes/company-workspace-policy.ts apps/api/src/billing/usage-breakdown.ts apps/api/src/billing/usage-breakdown.test.ts $files
pnpm exec biome lint --only=suspicious/noUndeclaredEnvVars yansheng/governance/wave1/rehearsal
pnpm exec biome check --reporter=summary yansheng/governance/wave1
```

四包类型检查退出 0，Vitest 21 文件 178 项通过，Node 两项 HTTP 工具流及三项进程配置用例共 5 项通过。Biome 对 C 的 14 个后端及测试文件和预演当前直接文件退出 0。环境变量专项递归全目录退出 0，警告归零。上轮 C 范围完整递归检查退出 1，唯一差异是 previous-06/usage-current.json 排版。原 SHA-256 为 `4b86a5ebf1641f1b38d2f2827e36db29b832dada9cd18871720c82517aa5de84`，原始字节及摘要已[归档并验证恢复](previous-06/RECOVERY.md)。现有查阅副本只调整空白。复查沿用 14 个后端及测试文件加整个 rehearsal 目录，递归含历史文件共 51 个，退出 0，错误 0、警告 0、useTemplate 信息 106 条。没有调整规则、忽略项或缩小范围。脚本使用独立索引的 HEAD 基线 `73c81a261c2aa5ada3ef547df6228c4723982249`，每次检查前在该索引重新执行意向添加，包含未忽略的新源码和证据文件。import-boundaries 使用 git ls-files，ratchets 同时读取未跟踪文件，均未跳过 wave1。目录及 34 条机械规则单跑 111 项。仓库已有部分路径提示，未导致漏扫。

上一轮 C 单项复核使用独立索引，8469 项含 wave1 全部 112 项，导入边界来源 6478 项含 wave1 的 52 项，缺失、遗漏与未忽略的剩余未跟踪文件均为 0。`pnpm checks` 223/223，退出 0，无跳过。另对整个 wave1 增查递归 Biome，96 个文件，退出 1。C 以外 round13 有 11 份文档和 JSON、seeds 有 3 份文档、web-candidate 有 3 份文档和 JSON 需排版，另有 acl/local.mjs 第 134 行 1 条 noUndeclaredEnvVars 警告。按本次仅处理 C 指定历史 JSON 的范围保留各组原件。该增查与 `pnpm checks` 分开计数。

本轮统一复核把后端、测试、安装器和包配置的 38 个变更文件与整个 wave1 目录一起检查。保留上述单项复核的历史结论，当前命令与结果见[统一门禁](../freeze/README.md)。四包类型检查、21 文件 180 项 Vitest 和 5 项 Node 测试已在本轮版本重新通过。当前完整范围 Biome 退出 0，无错误、无警告。

governance 直接文件 44，去掉两个测试和两个 JSON 后 40。API routes 直接文件 51，去掉 11 个测试后 40。按全部普通文件上限 40 仍各超 4、11。未移动或改名以改变口径。目录规则详见 [上版门禁](previous-06/gates.md)。以上不含全仓 Vitest、生产部署或浏览器实机测试。
