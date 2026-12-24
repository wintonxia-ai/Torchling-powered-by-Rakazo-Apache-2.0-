# Torchling V1.13.0 双轨协作值守手册

适用大庆 16 核、64 GiB、无交换区的隔离验证环境。负责人先记录版本、PG 实例、宿主资源清单、网络边界和恢复点。任一核验失败均保持对应引擎关闭。仅投放文件不会启用协作。

## 1　数据库先行

1. 备份并演练还原数据库、对象和未发布恢复卷。用既有安装流程核实冻结的 Stage-A 35 项。保留编号 46、47 的归属。追加脚本独立于安装器、Prisma 和冻结清单。
2. 先执行 `node scripts/stage-a/v1130/verify-collab-sql.mjs` 检查摘要。核准变更窗口后用 PG15 的 tlowner 同名非超级登录执行 `psql -X -v ON_ERROR_STOP=1 -f yansheng/governance/prod-install/48-collab-yjs-and-onlyoffice.sql`，凭据交给受保护的连接配置。锁超时 4 秒，语句超时 60 秒。遇到部分安装、owner、引用键或目录指纹不符应回滚排查，禁止改摘要硬过。再次执行应只校验现状。
3. 核实 torchling_governance 的 a_doc_collab_rooms、a_doc_collab_members、a_doc_office_receipts 三张表均 ENABLE 和 FORCE RLS。登录 rakazo_doc_engine 必须为非 owner 且无 BYPASSRLS。每个事务设置 app.org_id 与 app.rls_bypass=off。PUBLIC 和 rakazo_app 没有访问权限。侧车不持有数据库凭据。
4. 仅在隔离回环实例的临时 doc48 开头库设置 DATABASE_MIGRATION_URL 与 DOC_TEST_ADMIN_URL。执行 `node scripts/stage-a/v1130/verify-collab-sql.mjs --apply-local` 和 `node scripts/stage-a/v1130/collab-rls.test.mjs`。首个命令包含两次执行和可回滚漂移注入。第二个命令用临时数据验证跨租户、无租户、旧票、提权、引用与删除顺序。不得用于业务库。

## 2　装配与隔离

- API 缺省关闭。三天现场样本和五道保护验收完成前保持 DOC_COLLAB_ENABLED 未设置。显式设为 1 才创建两轨工厂，任一必需配置缺失则拒绝启动。start 第三个参数保留显式工厂注入。短票和活动连接按实例保管，数据库中的成员、快照和回执为最终依据。隔离验证使用单 API 实例。多实例开通前须落实同实例路由、跨实例撤权及容量计费。
- API 的 DOC_NATIVE_RPC_URL 指向固定的原生侧车源。侧车以 DOC_COLLAB_PUBLIC_ORIGIN 校验主站来源，用 DOC_COLLAB_API_ORIGIN 访问私网 API。DOC_COLLAB_API_KEY 对应 API 的 DOC_NATIVE_RPC_KEY，反向冻结另配 DOC_COLLAB_CONTROL_KEY。私有数据接口只接受 authenticate、verify、load、cas 四种方法，AI 直接写未注入时关闭。
- Office 在 API 配置独立的 DOC_OFFICE_KEY_SECRET、私有回调源 DOC_OFFICE_PRIVATE_ORIGIN、Docs 服务源 DOC_OFFICE_SERVER_ORIGIN。三个方向的服务凭据独立保管。由受控配置把 Docs 的 JWT 设定同步给 API 的 DOCUMENT_OFFICE_JWT_SECRET 或相应分向配置。私网桥需显式配置 COLLAB_PRIVATE_SUBNET。
- 独立文档域提供 Docs 客户端资源。文档域中继只允许 GET /office-host 取同名私网宿主页、同源 POST /office-host/session 兑换至私网 /internal/collab/office。中继验证实际来源，剥离浏览器身份和 Origin 后由服务端加 Office RPC 认证。仅允许固定路径，禁止记录请求体、签名配置或响应。宿主页按父窗口来源领取一次性短票，主站只接收审阅候选 ID。可信生成服务经私网 /internal/doc-collab/office/candidate 提交与已确认快照匹配的候选和差异，须由人核对并在关房后确认。
- 设置 DOC_COLLAB_PRIVATE_PORT、DOC_COLLAB_GATE 以及对应的 DOC_NATIVE_RPC_KEY、DOC_OFFICE_RPC_KEY。两个密钥须不同且独立随机产生，至少 32 字节，与 Docs JWT 和下载凭据隔离。受控密钥注入，禁写入仓库、浏览器、监控标签和日志。私网监听仅绑定 API 所在网络命名空间的 127.0.0.1。私网 Caddy 应可达这个回环地址。
- 使用 infra/compose/docker-compose.collab.yml 单独编排。固定经审定的 COLLAB_NATIVE_IMAGE、DOCS_CE_TAG 和两个 SHA256，原版 Docs CE 9.4 以上先完成许可和字体验证。设定 DOC_NATIVE_RPC_URL 及独立 DOCS_CE_JWT_SECRET。内部桥无公开端口。按实际桥地址确定 COLLAB_BRIDGE_IP、COLLAB_PRIVATE_HOST、DOCS_PRIVATE_IP 和 NATIVE_PRIVATE_IP，设置固定源地址及防火墙，仅允许指定侧车访问对应私网路径。地址漂移时阻断。保持元数据与任意私网访问关闭。若 Docs 无法连接受控私网源，须先完成精确目的地代理、解析及证书信任验证，不得全局打开内网访问。
- 分别用 `caddy adapt --adapter caddyfile --config infra/compose/Caddyfile.prod` 与私网 collab-private.caddy 校验，部署节点补做证书和上游的 validate。私网规则不得导入公网。上海 Web 和文档域参考 shanghai-web-deny.conf.example，核验 `nginx -t`。两个公网入口对 /callback、/DownloadFile/、/documents/wopi/callback、/command 和内部 RPC 均返回 403。设置 RAKAZO_DOCUMENT_ORIGIN 为唯一、独立、无路径的 HTTPS 文档源。frame-src 禁止通配。只允许隔离宿主接触 Docs 签名配置。
- Vite 开发与预览服务器默认关闭原生转发，在服务进程环境显式设置 TORCHLING_COLLAB_YJS=1 后重启。独立 Web 服务器与公网 Caddy 由 API 侧的注入开关控制。原生数据通道只允许同源有效登录的 GET Upgrade，精确路径 /api/v1/torchling/documents/collab/yjs，禁止查询串、协议令牌和转发浏览器 Cookie。首帧使用短期凭据。原控制通道 /api/v1/torchling/documents/ws 维持 2048 B 限制。私网 /internal/doc-collab/yjs/* 和 /internal/collab/office 只接受对应服务认证，无 Cookie、Origin 或查询串。凭据解析必须绑定当前代及会话。用户端不得拼接角色、对象地址、密钥或回调地址。

## 3　授权、发布与恢复

1. 先验证票据、类型、权限、版本和大小。历史只读。XLSX 超过 20,971,520 B 或熔断走只读。只读分片上限为每次 1 MiB，本机预览组装上限为 32 MiB，超过仅提示并按原授权开放下载。原生首期只接受受检的原生格式。缺少转换器、订阅确认或权限通道即拒绝协作编辑。
2. 先收到 subscribed，再以当前登录、Origin 和票据向同源文档 collab/session POST。公开描述符只供选路。一次鉴权响应在描述符外传递短票，不允许写入地址、日志或持久化状态。房间成员有效期最多 4 分钟且早于原票。提前换票，收到 acl.revoked 的 refresh 先冻写再按原意图取新票。降权按新权限打开，撤读立即销毁并清屏。提交后以空载荷通知逐实例复核，监听重连和 30 秒巡检补查。失联或续签失败即停写，未确认内容不得自动重放。
3. active 和 draining 期间禁止传统 save、restore、WOPI、range PATCH 和 AI apply 写主头。Y 状态按序号 CAS，更新最多 8 MiB，向量 256 KiB。发布在文档锁下重查现行票、身份、来源权限、代、双 epoch、基准版本与 etag。Office 强存命令回执仅代表接收，验签回调落库后才确认。事件摘要排除易变 URL，候选引用同房快照。接受候选与 commitRevision 同事务。重复 final 不得发布第二版，旧代仅保留恢复线索。
4. 故障恢复先冻结房间、核对不可变版本和最后持久化序号，授权后从受信快照换代。旧客户端缓存不得覆盖服务器状态。GC 保留回执对象和房间引用。法定到期在授权清除流程中依次处理候选、父快照与其他回执、参与者、房间，再清除版本引用。不得按缓存 TTL 清除主版本、未决审阅或唯一恢复数据。

## 4　五道资源保护

| 措施 | 操作与验收 |
|---|---|
| 主库与进程 | 只在确认真实 PG15 postmaster unit 后使用 postgresql-15.service.d/50-torchling-oom.conf。维护窗口内重载并按计划重启，分别核实 /proc 下主进程 oom_score_adj 为 −900、查询子进程为 0。[PG15 内核资源说明](https://www.postgresql.org/docs/15/kernel-resources.html) 解释了子进程复位机制。CAD +800、云电脑 +600 由各自服务落实，Docs +500，原生 +400。 |
| 总量与分项 | cgroup v2、Docker systemd 驱动。torchling-collab.slice 的 memory.max 为 5368709120，memory.swap.max 为 0，CPUQuota 为 450%。核对两个容器的实际父组、memory.max 和 cpu.max。原生 512 MiB / 0.5 核，Docs 4608 MiB / 4 核。其余系统与业务峰值 ≤28.4 GiB，总峰 ≤33.4 GiB。 |
| 水位 | 用 Node 24.24 或已验证支持 import.meta.main 的版本运行 torchling-collab-guard.service。每 5 秒采集 MemAvailable、PSI、swap、配额和 OOM。API 读取 /run/torchling-collab/guard.json，超过 15 秒或无效则封写。低于 29 GiB 关新会话、停转换转预览，低于 28 卸空闲房并判本轮失败，低于 24 排空、停 CAD、退出低优先云电脑，低于 20 封写告警、保留恢复卷并释放非主库实例。高于 29 且压力恢复至少 60 秒后分批开放。 |
| 单槽与准入 | 所有 CAD 启动器共享同一主机目录的 withCadSlot，残锁需核实进程结束后人工处置。协作准入使用 roomFits 和实测单房峰值，缺样本拒绝。Phase 2 不启用 Phase 3 常驻转码。 |
| 独立缓存 | /srv/torchling/collab-cache 使用实际容量不超过 50 GiB 的独立文件系统，挂载失败关闭准入。cacheKey 由租户、文档、版本、摘要与专用密钥派生。evictionPlan 仅选可再生、非活跃、未固定衍生物，按 LRU 与 30 天 TTL。清除前重新验证引用。回执、恢复卷及未决候选单列配额并监控。 |

守护进程输出 actions 供现场调度器消费。需验证 CAD、云电脑、转换、告警、空闲房回收和缓存执行端的确认信号，缺少执行端时保持关停。文件配置本身不会停止外部服务。systemd 的 RuntimeDirectory 必须对 API 用户组只读可见，守护进程有写权限。使用 `systemd-analyze verify`、`systemctl show` 与容器 inspect 在目标 Linux 实机复核。

仅从清单锁定的 [思源黑体 2.005R](https://github.com/adobe-fonts/source-han-sans/releases/tag/2.005R) 和 [思源宋体 2.003R](https://github.com/adobe-fonts/source-han-serif/releases/tag/2.003R) 获取简体中文常规体及各自的 SIL OFL 1.1 授权文本。逐个对照 collab-fonts.manifest.json SHA-256，连同许可放入 /srv/torchling/ofl，只读挂载。核对字体发现、替代、中文换行和 PDF 输出。

## 5　验收、告警与回退

- 离线运行 `node scripts/stage-a/v1130/dual-collab.test.mjs` 和 `node scripts/stage-a/v1130/collab-pressure.mjs`。内置轨迹特意穿过封写水位，预期 accepted=false。另传 JSON 数组文件可回放实测轨迹，时间 at 递增，available、peak、quota、swap 以字节计，另含 psi、oomKills。低水位、峰值或完整性未过则返回非零。离线模拟不给出生产并发承诺。
- 第一天用授权脱敏样本验证三类 Office、中文字体、20 MiB 前后 1 字节、历史、桌面和移动降级。第二天验证多人、人机、断连、恢复、跨实例撤权、旧票重放、乱序和重复回调、AI 过期、租户隔离与公网 403。第三天隔离环境分级施压，记录延迟 p95、确认序号、磁盘、峰值、最低余量与回退耗时。
- 旧代写入、跨租户读、重复最终版、确认后丢失、OOM kill 任一非零均停止。稳定 MemAvailable ≥29 GiB，最低 ≥28 GiB。压力与业务指标同时合格才允许放量。
- 回退先关对应轨准入，排空并核对最后确认的版本或快照。阻断旧代、撤销凭据并关闭私网监听，停用注入后恢复原预览。保留 SQL 48 三表、对象、未发布快照及恢复记录，核实写栅栏已放行后再恢复旧写入。禁止直接删除三表、恢复卷或强行覆盖主头。
