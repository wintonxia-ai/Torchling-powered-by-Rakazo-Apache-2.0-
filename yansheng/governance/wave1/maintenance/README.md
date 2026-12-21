# 炬灵 Wave 1 · 本机合成测试空间离线维护手册

**本文件不授权执行。** 本次只在 PG15 一次性克隆运行验证逻辑。没有对 `torchling3` 执行维护入口、预览、写入、停连、启动服务或应用 Web 补丁。其他波次合并时先复核 [冻结清单](../SHA256SUMS)、[验收范围](../ACCEPTANCE.md) 和各波次的依赖及回退方案。下列命令均从工作区 `dev` 执行，PowerShell、Node 24、仓库锁定依赖。分段人工执行，禁止串联预览和变更。

## 一、交接和前置检查

1. 先取得指定本机合成空间、时间窗、停写停消费者、备份恢复及本批变更的明确授权。确认 API、Worker、直轮询、定时器、外发、连接池和自动重启机制均已从维护目标隔离，阻止新连接，保持可验证的停写状态。独立核验备份与可恢复性。工具检查数据库会话和预备事务，无法判断暂时断开的进程是否会重连。不能维持独占即停止，不强制断连。
2. 核对指定工作区、回环地址、本机实例标识与数据目录、PG15 非恢复态、库名 `torchling3`、OID `16384`、UTF8/C、实际登录和属主 `tlowner`、唯一企业 `tl3-local`。控制端只用项目原有本机 `DATABASE_MIGRATION_URL` 配置，不回显。库重建导致 OID 或实例变更时须另行评审。没有任意库参数、放宽开关或外部地址。克隆永远不能使用该部署入口。
3. 现有治理、公司工作台、岗位、任命与 pi 基线须已验收。Graphile Worker 迁移须为 1–20，四张私有表原有 `rakazo_app_queue` 策略齐全。核对 Router、指南表、目录视图、负责人权限和业务输入版本。缺项、混入其他企业、真实用户、其他批次账本或无法证明来源时停止。
4. **迁移前提须单独确认。** [队列和 SQL](../acl/README.md) 及 [成员增量](../organization/01-members.sql) 都锁定克隆。它们没有对该固定测试库的部署授权；若目标缺少相应迁移，须先取得经独立审核的等价部署方案和验收记录。禁止改正则、替换 OID、伪装库名、解除保护或向目标回放克隆脚本。下述维护工具只负责归档、恢复与既有表的数据种子，不会代为安装权限或基线。

### 在专属克隆复核依赖顺序

使用 `tlowner`，每轮先 `acl/queue.mjs`，再依次 `acl/01-runtime.sql` → `acl/03-dispatch.sql` → `acl/04-publishing.sql` → `acl/05-appointments.sql` → `acl/06-appointment-reads.sql` → `organization/01-members.sql`。完整做两轮。同一 SQL 连接预置 `wave1.target_db` 为事先核验的克隆名，各文件自行管理事务。`02-archive.sql` 是独立固定批次路径，不能插入上述顺序。

以下两个命令分别创建合成空白克隆、从已授权的只读快照还原新克隆并在后者完整执行上述两轮。均由验证程序自行清理，不需要传入库名。第二条需要独立的只读快照授权，禁止接入其他环境。两项都不启动消费者。

```powershell
$w = 'yansheng/governance/wave1'
node "$w/maintenance/verify.mjs" --synthetic
if ($LASTEXITCODE) { throw 'synthetic verification' }
node "$w/maintenance/verify.mjs" --snapshot
if ($LASTEXITCODE) { throw 'snapshot verification' }
```

需要逐步复演旧版克隆路径时，命令为 `node "$w/acl/queue.mjs" $db`，再按[验收索引中的 SQL 命令、独立批准的克隆批次及安装步骤](../ACCEPTANCE.md)执行。`$db` 只取本人建库记录。`acl/cutover.mjs`、`acl/02-archive.sql`、`seeds/seed.mjs` 仍然仅限克隆。三种归档方式不得在同库混用，恢复后也不得切换。克隆的 Router 全安装命令如下，仅限已完成旧版归档、独占、停写的另一份克隆。维护入口验证程序无需也不会调用此段。

```powershell
@'
import {session,fail,checkName} from "./yansheng/governance/wave1/acl/local.mjs";
import {installTorchlingRouter} from "./yansheng/router/install.mjs";
checkName(process.argv[2]);
await session(process.argv[2],false,c=>installTorchlingRouter(c)).catch(fail);
'@ | node --input-type=module - $db
if ($LASTEXITCODE) { throw 'clone router installation' }
node "$w/seeds/seed.mjs" $db
if ($LASTEXITCODE) { throw 'clone seed' }
```

## 二、未来获准窗口逐条只读预览

先逐项完成第一节并确认停写。以下只适用于明确批准的固定目标。运行 [window.mjs](window.mjs) 时参数位置固定，缺少窗口、目标、OID 或截止点直接拒绝。省略动作与 `--preview` 相同，连接和事务均限制为只读，不建账本。使用批准的独占窗口截止时间，不得照抄演练历史时间或批次号。

```powershell
$w = 'yansheng/governance/wave1'
$until = Read-Host '审核批准的 UTC 截止点 YYYY-MM-DDTHH:mm:ss.sssZ'
$common = @('--offline-window','--target=torchling3','--oid=16384',"--until=$until")
node "$w/maintenance/window.mjs" @common --preview
if ($LASTEXITCODE) { throw 'preview refused' }
```

逐行复核 `seq`、UTC、`source`、`basis`、`state=pending`、`synthetic`、`scope`、`versionKnown`、`inWindow`、`unclaimed`、`linked=false`、`eligible=true`。与人工独立来源登记对应。自 2026-12-14 00:00:00 UTC 起，严格早于截止点，截止点不得晚于数据库时钟。固定十二条序号为 1–4、7–14，必须符合原完整指纹。仅另接受[已有登记](../acl/reviewed-sources.mjs)的 CodeBuddy R13 一条。任何其他 pending、来源不明、身份变化、时间越界、已有回答、指定模型、工程、委派、计划、原生运行或作业关联都要停下；队列总数也必须为零。不得删除作业来满足检查。

输出末行须为退出码 0 的成功结果。比对 `target`、`count`、`reviewed` 和 `confirmation`。前一个摘要绑定逐项来源及依据，后一个绑定目标、截止点、完整集合、身份及回合版本和内容摘要。原文不回显。预览行可能在全局校验失败前输出，失败时不得使用。必须人工逐项批准，不能把输出自动送入下一步。

## 三、归档与安装

仅在操作者重新确认停写、停消费者、来源全集、行数和本批摘要后执行。每项单独审批。操作中锁定对象并复验，锁冲突、其他连接、预备事务、批次漂移等均拒绝。若提交结果不明，先只读预览再核对账本。

```powershell
$count = Read-Host '逐行复核的总数'
$reviewed = Read-Host '逐项来源均获批准的 reviewed'
$confirmation = Read-Host '本目标本截止点批准的 confirmation'
$approve = @('--confirm-stopped=writers-and-consumers',"--count=$count","--reviewed=$reviewed")
node "$w/maintenance/window.mjs" @common "--apply=$confirmation" @approve
if ($LASTEXITCODE) { throw 'archive refused' }
node "$w/maintenance/window.mjs" @common --preview
if ($LASTEXITCODE) { throw 'archive verification' }
```

首轮应变更全部批准行，原位从 `pending` 转为 `failed`。相同操作复跑 `changed=0`。在 `torchling_governance.wave1_maintenance` 以属主权限追加原批次、时间、操作者、来源和前后摘要，不复制正文。复查每行 `failed`、`linked=false`、`eligible=true`、数量与摘要匹配，确认无可消费的历史任务。通过现有独占维护流程单独核对以下只读计数，全部须为 0。检查完关闭该会话再执行下一步。

```sql
SELECT count(*) FILTER (WHERE state='pending') AS pending,
       (SELECT count(*) FROM graphile_worker._private_jobs) AS jobs,
       (SELECT count(*) FROM graphile_worker._private_jobs WHERE locked_at IS NOT NULL) AS locked
FROM torchling_governance.bot_dm_turn;
```

同一归档仍有效、同组参数、重新核对停写与种子批准后，在已有 schema 上执行 Router 0.1 和企业技能指南的数据安装。该命令直接调用 `seedTorchlingRouter` 后安装指南。不得通过自由指定数据库的 Router CLI 安装。

```powershell
node "$w/maintenance/window.mjs" @common "--seed=$confirmation" @approve
if ($LASTEXITCODE) { throw 'seed refused' }
```

核对 `seeds.routerDigest` 为 `b5d33fcb7a11607a747302505d77f43317ca39448a3570e48bce020ec9cd9be8`，`seeds.guideDigest` 为 `d1cd64b50408c34346243a8f047ed88bff62f2a24bf21280d300f7f13ad3e000`。仅在原文与摘要均一致时复用。两项在同一事务，冲突整笔回滚，既往归档保留。再次获准按原命令复跑，检查 `routerInserted`、`guideInserted` 均为 0。不会变更自定义指南、模型连接、授权或已激活的路由设置。

## 四、候选集成与服务放行

仅在后端与数据库已复核的独立集成副本，核对 [D 的 13 个基线](../web-candidate/verification.json)，再按 01、02 顺序预检两份完整补丁。以下只列预检。实际应用、构建和浏览器验收另行授权，遵循[候选说明](../web-candidate/README.md)。不使用共享索引。

```powershell
$dir = 'yansheng/governance/wave1/web-candidate'
git apply --check --whitespace=error-all "$dir/01-workflows.patch" "$dir/02-ai-organizations.patch"
if ($LASTEXITCODE) { throw 'candidate drift' }
```

- `01-workflows.patch` SHA-256 `1405d1b673f782bfcf3642812c5473838d0cc242cb79f7d91dda482aa2dd34a9`。
- `02-ai-organizations.patch` SHA-256 `83e9595bb1d77238602b3f653763c39e31ef3ddb1e6938424cbc5416da572211`。

**本工具不自动启动任何服务。** 最后复核队列、直轮询、外发配置、定时任务、历史重入队风险和应用角色权限。其他波次上线条件仍需各自满足。另行取得放行授权后才可使用已构建包。先独立观察 Worker，再开放 API 和写入。出现历史消费、陌生目标、权限错误或身份不符立即停止开放入口。

- `dev` 下标准 Worker 启动命令 `pnpm --filter @rakazo/worker start`，对应 `apps/worker` 下 `node --enable-source-maps dist/index.js`。API 为 `pnpm --filter @rakazo/api start`。
- 服务 `DATABASE_URL` 必填，独立以非超管、无 BYPASSRLS 的 `rakazo_app` 登录。严禁将 `DATABASE_MIGRATION_URL` 传入服务。`DB_POOL_MAX` 至少 6，默认 8。核对 `REALTIME_DATABASE_URL` 和 `WAKEUP_DRIVER`，保持同目标的实际队列。
- 本场景 `AGENT_RUNTIME=pi`、可信 `TORCHLING_COMPANY_WORKSPACE_ORG=tl3-local`。生产公司策略要求 `NODE_ENV=production`、`TORCHLING_PRODUCTION_GOVERNANCE=1`、有效企业和 HTTPS `WEB_ORIGIN`。`NODE_ENV=test`、`TORCHLING_ISOLATED_DRAFTS=1` 仅用于此前隔离验证。不要继承测试端点开关，`MCP_ALLOW_PRIVATE_ENDPOINT` 默认关闭。
- `ENCRYPTION_KEY`、`BETTER_AUTH_SECRET` 仅由合规机制注入，保证跨服务加密配置一致。复核 `API_HOST`、`API_PORT`、`API_URL`、`BETTER_AUTH_URL`、`WEB_ORIGIN`、`RAKAZO_ADMIN_EMAILS`。详细差异见[环境表](../rehearsal/README.md)。

## 回退边界

保持停写、停消费者和独占。仅当已批准恢复、按原截止点再次预览且确认全部归档后状态、身份及数量未变，才可带原归档批准参数执行。不可在服务运行中直接恢复。

```powershell
node "$w/maintenance/window.mjs" @common "--restore=$confirmation" @approve
if ($LASTEXITCODE) { throw 'restore refused' }
node "$w/maintenance/window.mjs" @common --preview
if ($LASTEXITCODE) { throw 'restore verification' }
```

仅恢复该批的 `failed → pending`，重复恢复变化为 0。恢复后这些回合可被立即消费，**严禁启动消费者**。再次归档须重新审核新预览，旧批准失效。恢复不撤销已经提交的种子、权限、成员、应用或前端变更。超出原批次、内容漂移或要求整体恢复时，保持停写，按独立获准且验证过的备份与版本恢复方案处理。不能改账本、扩大权限或删记录。

## 验证与原件

[验证回执](verification.json) 记录 20 个输入。两条测试路径分离，均用同一参数解析、资格、批次、归档、种子和恢复逻辑，测试入口只接收各自随机名称及已创建的独立 OID。没有把固定库和克隆互相冒充。合成库 1423887 以 12 条起步，加入已登记的合成第 13 条，覆盖 23 种拒绝和 10 组无效参数。快照库 1424007 来源为指定 `torchling3` 的非干扰只读快照，原有 12 条，队列与六个 SQL 双跑。两库归档、重跑、恢复、重跑分别为 13/0/13/0、12/0/12/0，种子均为 1+1 后 0+0。两库已销毁。早期快照 1417261 发现目录视图不提供 xmin，已核销。最终版按原审查的六张实体表核对版本，另校验目录投影。合成测试同时覆盖归档后多出 pending、回合被改写、关联作业及指南冲突。没有实跑目标入口，结果仅适用于上述克隆。

增补前的三个顶层文件保存在 [previous.zip](previous.zip)，先验 CRC 和原字节。旧 SHA256SUMS 的 SHA-256 为 `77bee54e749b705694ee9737734b104daffcc79231048827362100b444a6e021`。可在独立空目录解压，以归档中 ACCEPTANCE.md 和 FILE-AUDIT.json 两项，加上仍在原位置的其他 153 项复算前版清单。勿覆盖现行文件。
