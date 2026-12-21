# Wave 1 C 本地门禁

在 `dev` 目录使用 Node 24 和本机已安装工具。检查均采用离线环境，未提交、推送、修改门禁或共享 Git 索引。以下命令在独立 PowerShell 进程执行。临时索引由已核验的 HEAD 生成，实际基线为 `73c81a261c2aa5ada3ef547df6228c4723982249`。目录与机械检查同时读取工作区现有文件和未忽略的新文件。它们能看到并行工位的修改，不代表只检查本工位的补丁。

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
git -c core.fsmonitor=false read-tree HEAD
if ($LASTEXITCODE) { throw 'temporary index unavailable' }
foreach ($p in @('api','worker','db','adapters')) {
  pnpm --filter "@rakazo/$p" check
  if ($LASTEXITCODE) { throw $p }
}
pnpm exec vitest run --no-cache apps/worker/src/worker-cancellation.test.ts apps/worker/src/workflow-table.test.ts apps/api/src/account/ai-consent.test.ts apps/api/src/routes/company-chat-model.test.ts apps/api/src/routes/company-workspace-policy.test.ts apps/api/src/routes/router-account-models.test.ts packages/db/src/torchling/bot-drafts.test.ts packages/adapters/src/models/ai-consent.test.ts packages/adapters/src/models/model-roles.test.ts packages/adapters/src/models/endpoints/openai-compatible-url.test.ts packages/adapters/src/models/torchling-router/ packages/adapters/src/runs/turn/run-model-start.test.ts packages/adapters/src/tools/torchling-skill-read.test.ts apps/api/src/billing/usage-breakdown.test.ts packages/adapters/src/runs/assembly/run-runtime.test.ts
node --test yansheng/governance/wave1/rehearsal/model.test.mjs
pnpm exec biome check --reporter=summary apps/api/src/routes/engineering/execution-router.ts apps/worker/src/index.ts apps/worker/src/company-private-chat.ts apps/worker/src/skill-case-runner.ts apps/worker/src/workflow-runner.ts apps/worker/src/worker-cancellation.test.ts packages/db/src/database/scope.ts packages/db/src/spaces/private-ai-organizations.ts packages/db/src/torchling/bot-drafts.ts packages/db/src/torchling/bot-drafts.test.ts packages/adapters/src/models/model-roles.ts apps/api/src/routes/company-workspace-policy.ts apps/api/src/billing/usage-breakdown.ts apps/api/src/billing/usage-breakdown.test.ts yansheng/governance/wave1/rehearsal
node --input-type=module -e "import {loadRules} from './scripts/checks/ratchets.mjs'; console.log((await loadRules()).length)"
node --test scripts/checks/folder-size.test.mjs scripts/checks/ratchets.test.mjs
```

- 四包类型检查退出 0。Vitest 19 文件 164 项通过。回环 HTTP 工具流两项通过。临时索引实际用于读取项目目录及机械门禁，普通离线检查未读写共享索引。
- `loadRules()` 返回 34。目录及机械规则测试合计 111 项通过，无失败、跳过或取消。仓内其他历史临时路径有 Git 路径告警，两个目标目录直接文件均由清单覆盖。
- `folder-size.mjs` 只计直接代码文件，代码后缀涵盖 TS、JS、Astro、Python、Shell、Swift、Kotlin、C、Objective-C、SQL、Prisma。忽略生成物、迁移和指定 UI 供应商目录，另排除测试、评测、非代码文件。
- `yansheng/governance` 直接普通文件 44，计入门禁 40。排除 `inspect-upgrade.test.mjs`、`project-grant.test.mjs`、`openhands-engineer.v1.json`、`role-templates.v1.json`。
- `apps/api/src/routes` 直接普通文件 51，计入门禁 40。排除 11 个直接 `.test.ts`。若按所有普通文件上限 40 考核，两个目录分别超 4 与 11。原有测试依赖相对路径和测试发现，JSON 有代码与文档引用。没有为数量迁移现有文件。C 的用量测试在 billing，预演在 wave1 下。
- 限本次指定门禁、关联 Vitest、HTTP 与数据库克隆。未运行全仓所有测试、全量构建、CI 或在线服务。用量数据来自真实登录后的统计 API，另有人工构造的克隆内账单输入。API 和 Worker 的五级联测没有写入伪造完成状态。
