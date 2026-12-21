# 炬灵 Wave 1 C 独立后端预演

在指定工作区的 `dev` 目录执行。以 `REPORT.md` 和同目录分版本 JSON 为实跑记录。只启动本次克隆的进程，不可用这些脚本接管现有服务。

## 复现

```powershell
Set-Location -LiteralPath 'D:\Codex\Projects\Torchling-3.0\2026-12-13\dev'
$rehearsal = 'yansheng/governance/wave1/rehearsal'
node --test "$rehearsal/model.test.mjs"
node --test "$rehearsal/environment.test.mjs"
node "$rehearsal/run.mjs" integrated-current
node "$rehearsal/run.mjs" usage-current
```

本机使用 Node 24.24.0、pnpm 12.18.0、已安装的工作区依赖和 PG15 客户端。入口只接受以下固定模式，默认 `all`。标准输出为脱敏单行 JSON。退出码 0 且 `passed`、`clone.dropped`、`processesStopped` 均为 true 才算通过。首次存证可追加 `--record`，以独占方式创建同名 JSON，已有文件时请省略此参数。

| 模式                 | 覆盖                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------ |
| `integrated-current` | 冻结版五级，A 至 06、D 私人团队、B 包内指南，另跑普通成员自管团队及真实回传                      |
| `usage-current`      | 冻结版用量、任命与新版本来源复验                                                                 |
| `all`                | A 的 01 至 05、D、队列、Router 安装、B 种子，五级链路、主备、私聊、端点限制和公司访问矩阵        |
| `access`             | 相同的模型设置和独立数据库授权矩阵，用于快速定位                                                 |
| `r13`                | 模型与路由保存、两处智能路由重选、岗位加载、草稿问题与版本，未启动 Worker                        |
| `dispatch`           | `all` 加 R13                                                                                     |
| `integrated`         | 在 `dispatch` 基础上覆盖两节点合法工作流、成员专用确认、移除前后两次委派和公共私聊用量           |
| `usage`              | 仅启动 API，在独立克隆内验证本人逐空间与企业用量、撤权及跨企业拒绝                               |
| `usage-before`       | 仅对修复前代码验证 R13 的 403，保留该轮记录，修复后执行应因返回 200 而停止                       |
| `integrated-06`      | 06 版基础五级。基于 integrated，在 A 的 05 后、D 的成员迁移前增加 06，另测任命访问与直接读取拒绝 |
| `usage-06`           | 用量专项加入 A 的 06，检查任命读取收口与用量统计，新版本同样安装 D 的成员 SQL                    |

`--record-final` 仅供两个 current 模式首次独占生成 integrated-final.json 和 usage-final.json，已有文件请省略。早期报告保存在 previous-06。中途用量记录的[查阅副本](previous-06/usage-current.json)仅调整排版，原始字节与旧摘要见[归档恢复说明](previous-06/RECOVERY.md)。新版所有模式均安装 D 的成员 SQL，以支持登录后读取最新组织投影。

每次从零创建 `torchling_wave1_c_` 加 20 位随机十六进制后缀的 PG15 数据库。无现有库名、角色、SQL、服务地址、端口或模型地址参数。只在内存使用工作区既有 `.local.json`、`.fixture.json` 和随机合成凭据。要求源为本机 `torchling3`，系统标识、数据目录、PG 版本、所有者、OID、合成成员、数据库 UTC、既有队列和权限基线匹配。源只接受只读会话，`pg_dump` 获取非排他快照，锁等待上限 1500 ms。新库从 template0 创建，核验归属，单独设置 UTC 以匹配源库。维护库时区不一定是 UTC，直接沿用会让工作流确认时间比较偏移。禁止更改服务器和角色默认值。

控制连接在消费者启动前锁表复核历史差集，详见 [历史记录](history.md)。每轮按 A 的 queue、01、03 至 05、按后缀选择 06、成员 SQL、原 02 预览与显式应用、Router 安装、B 的种子顺序执行，共两轮。不使用整批 cutover。确认无历史可消费任务、活跃租约、直接轮询待答、外发模型与凭据。仅在克隆禁用定时任务并清空原连接，导入一份校验文件摘要的原始官方草稿作 `run_case` 输入。主体业务走登录、授权、HTTP 和真实消费。补充访问矩阵在所有业务进程停止后才写入新增合成身份，不更动业务结果。最后只退出自己启动的进程，按新库名、OID 和属主复核后 DROP 并查无该库，不断开外部连接。

用量专项要求克隆内用量表初始为空，两个合成账号均有私人工作台、公共空间、两个项目和一个 AI 组织。以 10 行固定可区分的账单记录作为统计输入，另加 2 行不可见和异企对照。记录均由克隆的原触发器分配归属。普通成员和管理员实际登录，调用与设置页一致的 `usage.breakdown`，并交叉核验企业报表和成员报表。仅在用量专项克隆中暂停一项合成项目、撤下一项合成项目的普通成员资格，使用已登录会话重新请求。主联测另外从 Worker 实际私聊生成账单核对，共享 Bot 的资源空间不授予查询者成员身份。两轮都禁止真实模型出站。

## Worker 启动

应用包构建后入口为 `pnpm --filter @rakazo/worker start`，实际为 `node --enable-source-maps dist/index.js`。本次预演不执行该命令，不读取在线配置。由 `services.mjs` 从 dev 目录启动独立源码进程，使用 IPC、专属工作目录和以下参数，API 同理替换入口为 `apps/api/src/index.ts`。复现应运行上方脚本，以确保专属克隆和端口已核验。

```powershell
node --permission --allow-fs-read=* "--allow-fs-write=$runDir" --allow-worker --allow-child-process --allow-addons --require "$rehearsal/offline.cjs" --import tsx apps/worker/src/index.ts
```

| 环境变量                                                                                                 | 条件                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                                           | Worker 必填。脚本只传已核验的非超级、非 BYPASSRLS 的 rakazo_app 克隆登录。控制端另用本地 `DATABASE_MIGRATION_URL`，不传给服务。                                                                            |
| `DB_POOL_MAX`、`REALTIME_DATABASE_URL`、`WAKEUP_DRIVER`                                                  | Graphile 池最小 6，默认 8，本次默认。实时连接默认复用同一个数据库。没有启用内存队列。                                                                                                                      |
| `AGENT_RUNTIME`、`TORCHLING_COMPANY_WORKSPACE_ORG`                                                       | 本场景要求 pi 和受信任部署的公司 ID。                                                                                                                                                                      |
| `NODE_ENV`、`TORCHLING_ISOLATED_DRAFTS`                                                                  | 本次分别为 test 和 1，启用隔离公司策略、草稿工具与轮询。生产公司策略另要求 production、`TORCHLING_PRODUCTION_GOVERNANCE=1`、有效公司 ID、HTTPS 的 `WEB_ORIGIN` 和 pi。不能据此推断生产隔离草稿开关已打开。 |
| `ENCRYPTION_KEY`、`BETTER_AUTH_SECRET`                                                                   | 线上需合规密钥，服务端加密密钥应一致。测试也显式提供，前者由本地机制注入，后者是本轮内存随机值。                                                                                                           |
| `WEB_ORIGIN`、`API_HOST`、`API_PORT`、`API_URL`、`BETTER_AUTH_URL`、`RAKAZO_ADMIN_EMAILS`                | API 登录与同源写入、本轮回环端口、已有合成管理员。普通成员另行真实登录。                                                                                                                                   |
| `MCP_ALLOW_PRIVATE_ENDPOINT`                                                                             | 默认拒绝。只有进程字符串 true 能启用既有私有兼容模型端点支持。测试用指定回环桩时 API 和正向 Worker 均开启。未设置及 false 的两个负向 Worker 分开启动。                                                     |
| `DATA_DIR`、`TEMP`、`TMP`、`TMPDIR`、`HOME`、`USERPROFILE`、`APPDATA`、`LOCALAPPDATA`、`XDG_CACHE_HOME`  | 本轮专属 D 盘临时目录，健康文件按进程隔离。                                                                                                                                                                |
| `RAKAZO_ENV_FILE`、`TSX_DISABLE_CACHE`、`RAKAZO_LIVE_MODEL_CATALOG`、`RAKAZO_OPENAI_COMPAT_ALLOW_PUBLIC` | 脚本禁用根环境自动加载、tsx 缓存、在线目录和公开兼容端点。禁用注册、外部密码泄露查询和用户设备。                                                                                                           |
| `WAVE_STUB_PORT`、`WAVE_PG_PORT`、`WAVE_PROCESS`                                                         | 仅本地预加载器的受信配置，由父进程分配。                                                                                                                                                                   |

`environment.cjs` 从进程配置解析并验证端口、运行身份、模型开关、克隆角色和只读权限矩阵所需环境。Windows 子进程仅继承经验证的 `SystemRoot` 与显式允许的运行路径，工作区位置由预加载脚本自身确定。

API 和桩在 127.0.0.1 的 44000–48998 范围内尝试独占绑定。Worker 无对外监听。预加载器拒绝其他 TCP、TLS、UDP、外部 DNS、非允许子进程和 tsx 本地管道。部署默认模型验证使用固定目录的 OpenAI 路径，预加载器只把 API 的模型列表及 Chat/Responses 校验请求转交同一个回环桩，保留正常模型协议与响应校验。账号和企业模型用真实保存的回环地址。每次 HTTP 访问通过 TCP 对端端口和子进程 IPC 关联调用方。隔离针对本次 Node 应用路径，不是系统级防火墙。

原生单轮和负责人委派使用已接收的 HTTP 请求触发本轮 API 优雅退出，随后提交最后一字节，让正常停机交接把运行交给真实 Worker。确认原生租约、attempt、流式进度或委派回执和完成结果后重启本轮 API 读取会话。应用在最终写回后清理临时进度事件，核验采用运行中的 streaming 事件峰值及授权读取的最终答复。私人技能编写与负责人确认可以由 API 原生内联执行，两个练习、工作流执行和公共私聊均要求 Worker 的实际 HTTP 调用。内置工具通过真实执行器调用，另用 Node HTTP 测试覆盖两种工具调用流。只验证技术链路和合成结果，未评估真实模型质量。
