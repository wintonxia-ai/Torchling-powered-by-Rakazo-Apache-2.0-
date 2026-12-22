# PG15 全新空库安装

适用于独占、无业务的 PostgreSQL 15 新库与同一发布版本的空库重验。不得对已有业务、旧库恢复或其他版本执行。安装完成并复验通过后，才可交给后续上线流程。

## 前提

- 使用审定的只读发布目录，Node 24、冻结依赖、已生成 Prisma 客户端及已构建的 `apps/api/dist/cli/migrate-database.js`。从仓库根目录运行。保护安装器和发布目录的完整性，先在外部核验交付摘要。
- 仅在独立的新集群上，由 DBA 一次性执行 `roles.sql`，为所需登录分别设置独立凭据。在 DBA 会话中从 template0 创建 UTF8、C 排序的目标库，属主为 tlowner。现有角色不得直接覆盖。角色创建与建库不计入可重跑的迁移步骤。
- 通过私密环境注入 `DATABASE_MIGRATION_URL`（tlowner）、`DATABASE_URL`（rakazo_app）及首次 W5 准备需要的 `TORCHLING_W5_DBA_URL`（独立 DBA）。三个直连 PostgreSQL URL 必须使用同一主机、端口和显式库名，采用相应用户的口令，远程连接启用证书和主机名校验。禁止通过事务池执行。安装器不将 DBA URL 传给迁移 CLI。
- 专用 DBA 仅用于清单第 500 步，需能执行原有 W5 授权脚本并在同一事务切换至 tlowner 记账。运行用户不得加入 DBA、属主、迁移或 W5 角色。不要在发布目录放置开发环境文件。

## 执行

先校验完整清单，无需数据库连接。

```sh
node yansheng/governance/prod-install/install.mjs --check
```

将下列示例中的库名替换为已复核的空库名称。首装成功后从环境移除 DBA URL，在接入业务前用同一命令再执行一次。

```sh
node yansheng/governance/prod-install/install.mjs --database empty_release
```

命令遇错退出非零。成功时末条 JSON 事件为 `complete`。首轮应显示 `prisma=377, applied=153, skipped=0, forced=117, governanceForced=311`，复验应显示 `prisma=377, applied=0, skipped=153, forced=117, governanceForced=311`。禁止重放旧诊断清单。已完成 526 步的 RC3 可依次单独执行第 527、528、529 和 530 步。

## 顺序和恢复

1. `prod-sql-manifest.json` 的 SHA-256 固定在安装器中，核对全部文件、Prisma 迁移目录和冻结清单的 35 项顺序。安装器还检查库名、角色、版本、业务为空及数据库级互斥锁。
2. 首次启动在独立模式创建强制 RLS 的 `torchling_install.migrations`。同时准备 Graphile 0.18.0 空元数据表，调用其原生迁移器完成 20 项队列迁移。Prisma 有迁移会在队列模式存在时调用 add_job，因此必须先完成整个队列安装。不得手工填入迁移编号。
3. 每次运行都调用正式迁移 CLI，核对原生账本 377 条 SHA-256。随后按步骤号执行治理部分。两份依赖脚本按顺序各出现两次，各自记账。426–431 使用独立静态空库版本，保留 Wave 1 的业务检查和保护条件，不执行克隆脚本。
4. 原脚本自带事务时，安装器按原始字节分段发送 BEGIN、主体和 COMMIT，在提交前写入同一事务的账本。无显式事务的文件另加事务。已提交的完整前缀按步骤、路径、角色、SQL 摘要和清单摘要逐条核验。遇错回滚当前 SQL；修复环境、核实失败原因后，仅在仍为空库、原生账本无失败记录且发布内容一致时重试。不得清空、伪造或补写账本。若迁移本身需要修改，应重新审定发布包并另建空库。
5. W5 特例只匹配 workspace_lead 的确切签名、不可转授的 EXECUTE 和指定角色关系。Worker 轮询保留带密钥的系统上下文及租户访问约束。最后验证历史延迟外键和 CHECK 约束。源码逆向补丁仅撤销源码和安装文件，不回退数据库。

第 519–521 步依次载入私聊、群聊、富文件 SQL，发布目录须包含清单中的三份 apps/api/src/routes 文件。第 522–526 步建立受限投影和行策略，核验全部 311 张治理表与其中 117 张 a_* 表。仅适用于新空库，旧账本不可改写。新 API、Worker 与清单应配套部署。

第 527 步为独立登录 tl_runtime_binding 补充列权限和租户策略。已开通的 RC3 仅用 tlowner 直连核实过的库，以 `psql -X -v ON_ERROR_STOP=1 -f yansheng/governance/prod-install/16-runtime-binding-grants.sql` 单独执行。先备份，低峰操作，遇锁超时先查明原因。禁止在业务库运行安装器、角色脚本或首开脚本，不改原账本。配套 API 需重建并使用已签名的独立 STAGE_A_RUNTIME_DB_URL。

第 528 步只扩展 a_bot_harness_profiles 的引擎约束。完成第 527 步或等效在线补权后，备份并以 tlowner 直连，在低峰期执行 `psql -X -v ON_ERROR_STOP=1 -f yansheng/governance/prod-install/17-runtime-four-harnesses.sql`。可重复执行，保留原账本。锁超时或约束异常时回滚并核查。先升级数据库和服务端，再升级网页与客户端。

第 529 步增加完全访问档和绑定授权引用。核对 PG15、备份与恢复点、527 权限及 528 约束后，以 tlowner 直连在低峰执行 `psql -X -v ON_ERROR_STOP=1 -f yansheng/governance/prod-install/18-runtime-full-access.sql`。可重复执行，不改存量行及账本。等待锁超过 4 秒或校验失败时回滚并排查。分发安装器时一并包含 scripts/stage-a/prod/runtime-profile.mjs。

先升级数据库和兼容服务端，再更新网页和客户端。完全访问默认关闭。只在 API 签名资源中启用 STAGE_A_RUNTIME_FULL_ACCESS_DISPATCH=1 和精确的 STAGE_A_RUNTIME_FULL_ACCESS_HOSTS，必须使用 TLS、独立绑定库账号和已启用设备。撤权需切换全部实例，停止续许可并核对退出与释放，保留历史数据和解绑路径。

第 530 步为工作日程角色补齐策略依赖。已执行至第 529 步的 PG15 实例，核实备份后以 tlowner 直连，在低峰期执行 `psql -X -v ON_ERROR_STOP=1 -f yansheng/governance/prod-install/19-w5-schedule-role-grants.sql`。可重跑，原账本不变。锁超时或权限校验失败时回滚并排查。已安装实例无需重放第 500 步。
