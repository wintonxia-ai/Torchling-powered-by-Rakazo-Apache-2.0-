# 炬灵 3.0 生产维护窗口操作手册

本版适用 PostgreSQL 15、Stage-A 34 项、91 张 a_ 表、单活原生网关。执行人逐步记录 UTC 时间、变更单、结果摘要、工件哈希和签收人。每条命令单独执行，非零退出、结果缺失或值不符即停，保持维护状态。禁止终端回显、命令跟踪、明文连接串和把原始配置写入工单。

## 准备控制面

以下命令采用 Bash，在获准的独立发布机从冻结源码根执行。使用 Node 24.24.0、pnpm 12.18.0、OpenSSL 3、PG15 客户端、与生产镜像同版的 Caddy、支持 raw env_file 的 Compose。先在隔离站完成全部步骤。下列大写变量由变更单和受信启动器提供。变量缺失即停。

- TL_TARGET 为环境 ID，TL_CONTROL_DIR 为该环境独占的规范绝对路径。只有控制器有写权限。current 保存本次窗口已登记的活动版本 ID。releases/ID 下只有不可变 bundle/、manifest.json 和原始 64 字节 manifest.sig。release.pub 和 change.pub 为独立投放、用途分离的 Ed25519 SPKI PEM 公钥。tickets/、state/、application-switch.mjs 与发行物隔离。全程只允许一名变更执行者，部署和回切共用同一控制面锁。
- RELEASE、PREVIOUS、TICKET 及配置版本仅用英数字、下划线和短横线，首位英数字，最长 80 位。RELEASE_DIR 指向新版本目录，BUNDLE 指向其中空白 bundle，ARCHIVE 为批准的历史静态目录。EVIDENCE 为本次受限空目录。使用真实构建 ID、镜像仓库核实的 digest 和审核过的 Git 修订，移除所有未冻结工作区依赖。
- PGSERVICE、PGSERVICEFILE、PGPASSFILE 分账户受限注入，分别设定 AUDIT_SERVICE、OWNER_SERVICE、MIGRATION_SERVICE、BACKUP_SERVICE。DR_DATA 为**仅监听随机 IPv4 回环端口的隔离 PG15** 数据目录，DR_SOURCE 为其静止副本库，DR_USER 为该隔离实例可建库、能读取全表并恢复所有权的身份。不得指定生产实例。PG_BIN 为绝对路径。DR_VOLUME 是受限加密卷。禁止联网外发、接正式队列、使用生产凭据。
- 先由部署平台提供后文的适配器和控制面，批准发布策略、角色及功能开关。缺任一适配器、兼容证据、正式签名或密钥版本则取消窗口。演练中的合成签名和回环探针只证明工具行为。

```bash
set -euo pipefail
umask 077
P=scripts/stage-a/prod
A=yansheng/governance/stage-a
test "$BUNDLE" = "$RELEASE_DIR/bundle"
test "$RELEASE_DIR" = "$TL_CONTROL_DIR/releases/$RELEASE"
test -d "$EVIDENCE"
```

## T−1 天 · 发布负责人、DBA、运维

核 DNS、主机时钟、证书链/SAN、轮换、备份卷、WAL、锁等待监控、镜像签名、SBOM 与许可。用独立干净目录构建，保留锁文件和冻结源码哈希，重新核对构建产生的变更。服务端映射只留受限诊断区。

```bash
pnpm install --offline --frozen-lockfile --ignore-scripts --store-dir "$PNPM_STORE"
pnpm --filter @rakazo/db generate
node "$A/00-manifest/verify-manifest.mjs"
pnpm --filter @rakazo/core exec tsc --noEmit
pnpm --filter @rakazo/web exec tsc --noEmit
pnpm exec vitest run --no-cache packages/core/src/node/stage-a-preflight/preflight.test.ts apps/web/server/vite-sourcemap.test.ts
node --test scripts/stage-a/runtime/package.test.mjs "$P/prod-scripts.test.mjs"
pnpm --filter @rakazo/api build
pnpm --filter @rakazo/worker build
VITE_TORCHLING_V3=1 pnpm --filter @rakazo/web build
node "$P/web-gate.mjs" --dist apps/web/dist --archive "$ARCHIVE" > "$EVIDENCE/assets.json"
```

无历史归档时省略 --archive 及下方 archive 复制。任何 map、预压缩映射、内联引用或禁入依赖命中即停，撤下公开缓存并按保留策略单独保管诊断原件。清退后重测已知新旧 URL 的 GET 和 HEAD。若本窗口包含终端，先对原始未签包补齐 Node 许可，签发新目录的清单，禁止沿用旧签名或让安装程序绕过宿主平台校验。

```bash
node scripts/stage-a/runtime/verify-package.mjs --dir "$RAW_PACKAGE" --platform "$OS" --arch "$ARCH" --sha256 "$TRUSTED_BUILD_DIGEST" --prepare-sbom "$PACKAGE_OUT"
node scripts/stage-a/runtime/verify-package.mjs --dir "$PACKAGE_OUT" --platform "$OS" --arch "$ARCH" --public-key "$RUNTIME_PUB" --signature "$RUNTIME_SIG" --require-mit
```

按下列固定结构封装。app 内入口用于核对镜像中相应文件字节，仍由镜像提供工作目录与依赖。API_PLAN、WORKER_PLAN 均指向各自已签、只含引用和资源摘要的生产计划。METADATA 指向受信发布系统按 infra/compose/torchling-release.schema.json 提供的六字段 JSON，含 releaseId、target、gitSha、configVersion、images、previous。images 逐个列出 api、worker、web、edge 的 sha256 前缀镜像摘要，previous 仅含 releaseId 和上版清单原始字节 sha256。不把当前清单、分离签名、公钥或凭据放入 bundle。计划、清单及资源摘要均按受限配置保管。

```bash
mkdir "$BUNDLE/app"
cp -R apps/web/dist "$BUNDLE/web"
cp -R "$ARCHIVE" "$BUNDLE/archive"
cp -R "$A" "$BUNDLE/stage-a"
cp apps/api/dist/index.js "$BUNDLE/app/api.js"
cp apps/worker/dist/index.js "$BUNDLE/app/worker.js"
cp apps/worker/dist/health-check.js "$BUNDLE/app/health-check.js"
cp infra/compose/Caddyfile.prod infra/compose/docker-compose.prod.yml "$BUNDLE/app/"
cp "$API_PLAN" "$BUNDLE/app/api.json"
cp "$WORKER_PLAN" "$BUNDLE/app/worker.json"
cp "$METADATA" "$BUNDLE/metadata.json"
node "$P/inventory.mjs" --root "$BUNDLE" --out "$RELEASE_DIR/manifest.json"
```

外部签名系统签原始清单字节，返回 manifest.sig。摘要通道必须独立受信。两种命令分别使用，各自独立失败即停。再次比对分发后的文件和镜像 digest，旧版本也要保留签名和完整目录。

```bash
node "$P/verify-release.mjs" --root "$BUNDLE" --manifest "$RELEASE_DIR/manifest.json" --sha256 "$TRUSTED_MANIFEST_SHA256"
node "$P/verify-release.mjs" --root "$BUNDLE" --manifest "$RELEASE_DIR/manifest.json" --public-key "$TL_CONTROL_DIR/release.pub" --signature "$RELEASE_DIR/manifest.sig"
node "$P/edge-smoke.mjs" --loopback
```

先按末节将历史备份恢复到隔离站。若历史 FK 尚未验证，只在该**隔离副本**先执行后文 D2 预检与验证，再执行下列严格实还原门禁。需要完整角色、成员关系、扩展及 ACL。不得用生产库执行演练。确保加密临时目录空间足够。

```bash
TMPDIR="$DR_VOLUME" node "$P/restore-drill.mjs" --pg-bin "$PG_BIN" --data-dir "$DR_DATA" --user "$DR_USER" --source "$DR_SOURCE" --passfile "$DR_PASSFILE" --expected-tables 91 --out "$EVIDENCE/restore.json"
```

核对 91/91 ENABLE 与 FORCE、所有外键已验证、全部索引有效就绪、角色与表主检查为真、目录及逐表行数摘要一致、临时库已销毁。RTO 从建空库至验完，totalMs 另含导出与列表。目标恢复 ≤60 分钟，应用回切 ≤15 分钟，停写窗口已提交数据 RPO=0。另验旧密文、附件、序列、对象版本和业务水位，逻辑备份无法单独证明持续 PITR。

## T−30 分钟 · 双人复核

Compose 只挂载各自只读计划、Web 清单、内部 CA；API 专有 PEM 内容和文档密钥经受控注入。内部 CA 必须覆盖 api，外部域名与 BETTER_AUTH_URL、WEB_ORIGIN 相同。Worker 开启投递时只用 tl_torchlink_delivery 专池，按服务单独注入断言私钥、kid、HTTPS BFF、TTL，禁共享密钥。未启用则撤下整组变量和可选集成文件。空值或 false 仍算存在。签名资源以容器最终环境的精确字节计算，含 Compose 默认值。生产切换要重建并验证对应镜像，禁止用浮动标签确认版本。

```bash
docker compose -f infra/compose/docker-compose.prod.yml config --quiet
caddy validate --config infra/compose/Caddyfile.prod --adapter caddyfile
```

在带内部 CA 的隔离镜像上验证 Caddy，拒绝明文、错主机名、未知 CA、过期证书和关闭 TLS 校验。按服务启动器分别执行下一条预检，两个独立进程各自只注入对应生产环境。预检机含冻结源码与 tsx。STAGE_A_BOOT_PLAN、STAGE_A_WEB_INVENTORY 指向挂载文件，STAGE_A_PLAN_SIGNATURE 为原始 Ed25519 签名 base64，STAGE_A_PLAN_PUBLIC_KEY 为受信 DER SPKI base64。禁止从计划读取信任根。服务端禁止 VITE_*、测试桥、开发密钥开关和 TLS 绕过变量。资源缺项、摘要错、签名错或私钥串用即停。

```bash
node "$P/preflight.mjs" --root "$BUNDLE" --service api
node "$P/preflight.mjs" --root "$BUNDLE" --service worker
node "$P/rollback.mjs" --release "$PREVIOUS" --dry-run
```

回切预演在隔离控制目录中令 current 指向候选版，禁止提前改变现场登记。现场 current 仅在切换成功后登记。锁定新旧 schema、角色、协议和可用加密密钥版本。核对当前镜像、活跃任务、待审批、设备撤销、待发消息、租约和队列水位。绿端隔离，不抢队列，不执行外发。验签或健康失败必须证明零切流。

## T0 · 停写与一致性备份

运维开启维护页，关新写、配对、派发、投递及上传，保留受控回执直到在途结束。旧 Worker 停领排空，API 排空，查清所有 writer 和锁。以下使用受限连接服务和加密卷，禁止带密码 URL。保留故障现场、全球对象及角色成员、表主、默认 ACL、扩展版本、附件与对象存储版本、DATA_DIR、作业与业务水位。每库分别确认同一冻结点。

```bash
PGSERVICE="$BACKUP_SERVICE" pg_dump -w -Fc -f "$DR_VOLUME/window.dump"
PGSERVICE="$BACKUP_SERVICE" pg_dumpall -w --globals-only --no-role-passwords -f "$DR_VOLUME/globals.sql"
pg_restore --list "$DR_VOLUME/window.dump" > "$DR_VOLUME/window.toc"
pg_restore -f /dev/null "$DR_VOLUME/window.dump"
sha256sum "$DR_VOLUME/window.dump" "$DR_VOLUME/globals.sql" > "$DR_VOLUME/files.sha256"
bash infra/compose/backup-prod.sh
```

仅在已配置独立备份服务的主机运行最后一步，确保 age 和异地复核均已启用，独立保存同一截点含 ACL 的备份。单独校验离线副本和密钥可用性。任一脱漏、未结束事务、外写不明或异地不可读即停止迁移。

## T+迁移 · DBA

对照签名 SQL、目标执行账本、Prisma、队列和治理基座。只执行审批明确缺失且向后兼容的增量，单项指定 APPROVED_SQL，逐项核对并登记，禁止整套重放或把下列专项 SQL 加入 order.json。回收临时 CREATE 和 REFERENCES 后复核角色、表主及 FORCE RLS。P4 撤权单独审批。

```bash
PGSERVICE="$MIGRATION_SERVICE" psql -X -w -v ON_ERROR_STOP=1 -f "$APPROVED_SQL"
PGSERVICE="$AUDIT_SERVICE" psql -X -w -v ON_ERROR_STOP=1 -f "$P/fk-precheck.sql"
PGSERVICE="$OWNER_SERVICE" psql -X -w -v ON_ERROR_STOP=1 -f "$P/fk-validate.sql"
PGSERVICE="$AUDIT_SERVICE" psql -X -w -v ON_ERROR_STOP=1 -f "$P/fk-precheck.sql"
PGSERVICE="$AUDIT_SERVICE" psql -X -w -v ON_ERROR_STOP=1 -f "$P/index-precheck.sql"
PGSERVICE="$OWNER_SERVICE" psql -X -w -v ON_ERROR_STOP=1 -f "$P/hot-indexes.sql"
PGSERVICE="$AUDIT_SERVICE" psql -X -w -v ON_ERROR_STOP=1 -f "$P/index-precheck.sql"
```

- D2 要求审计身份完整可见。定义不符、孤儿非零、其他未验证项或行过滤均交 DBA，禁止删数据、放宽约束或提权继续。复核唯一目标 convalidated 为真。应用回切保留已验证约束。
- D1a 先核空间、重复前缀、同名定义与无效残留。禁止 -1 或外层事务。同表串行，保留创建前后清单。发生 3 秒锁超时立即停，核 indisvalid、indisready，单独批准后仅并发撤销本次创建项。D1b/c 仅在隔离多租户样本下读块或 P95 改善 ≥20%、写 P95 退化 ≤10%、无乱序、重发或死锁后另行审批。

## T+灰度与稳定 · 运维、QA、业务

按批准控制器一次部署相同版本的 API、Worker、Web、网关和签名计划。连接私网验证 /ready 连续三次 200，再开放测试租户，逐批启动 Worker。不得通过公网访问 /ready 或 /internal/health。

```bash
for i in 1 2 3; do test "$(curl --silent --show-error --cacert "$CA" -o /dev/null -w '%{http_code}' https://api:3100/ready)" = 200 || exit 1; done
docker compose -f infra/compose/docker-compose.prod.yml exec -T worker node dist/health-check.js
node "$P/edge-smoke.mjs" --origin "$PUBLIC_ORIGIN" > "$EVIDENCE/edge.json"
```

公网源为 HTTPS 且无尾斜线。抓取已知静态资产比对字节，检查 CSP、HSTS、Cookie 的 Secure、HttpOnly、SameSite、Path 和退出清除。完成授权登录、原生兑换、WSS 101 和四路匿名拒绝、撤权、文档提升、W5、TorchLink 测试回执。记录 HTTP 切换失败数和 WS 断连时间。试点、10%、全量各观察至少 15 分钟。核 5xx、P95、构建 ID、WS 401/429、排队与重复执行、死信、PG 等待和副本延迟。越权、明文、重复副作用、公开映射、泄密或撤权失效即关新写。5xx 超 1% 连续 5 分钟、P95 超基线两倍 10 分钟或积压增长 15 分钟触发回切评审。

## 应用一键回切

先停新增派发及外发。以审批平台签发 tickets/TICKET.json 和同名前缀 .sig，工单 JSON 严格包含 ticket、target、from、release、currentSha256、releaseSha256、adapterSha256、expiresAt（UTC ISO 时间）和 compatible（布尔真）。change.pub 仅校验审批，release.pub 校验新旧发行物。拒绝把候选包内程序当作控制器。

```bash
node "$P/rollback.mjs" --release "$PREVIOUS" --dry-run
node "$P/rollback.mjs" --apply --change-ticket "$TICKET" --target "$TL_TARGET" --release "$PREVIOUS"
```

现场需预装受信、摘要锁定的 application-switch.mjs。入口由 Node 直接调用，参数顺序为 step、target、from、release、ticket、上版清单摘要。凭据来自控制面受限挂载，标准输出只允许一个 JSON 对象，含 ok 为真、step、target、ticket、sha256。非零、超时或回执不符即停。按工单与步骤幂等，须在隔离站实测所有步骤。

| step | 放行条件 |
| --- | --- |
| check-live-schema-roles-protocol-key-versions | 实际目标、变更代次、版本和水位一致；新 schema 下旧版兼容，密钥未撤销 |
| freeze-writes-pairing-dispatch-delivery | 关闭新写、配对、派发、外发 |
| drain-inflight | 所有在途有回执或中断证据，无未决锁 |
| capture-watermarks | 保存故障版本、回执和最新提交水位 |
| switch-application-group | 同组原子切换 API、Worker、Web、静态清单、网关和受信计划 |
| probe-ready-heartbeat-login-wss-receipts | 验 /ready、独立心跳、登录、目录、WSS、业务回执、无重复投递 |
| resume-in-stages | 按灰度恢复，核对迁移后新增数据和撤权记录 |

适配器不得有恢复数据库或授予权限的能力。禁止恢复已撤销凭据、旧租约和过期任务。中断后先对账实际状态、锁所有者、state/ 工单日志与 .next 文件，再用同一工单续跑，禁止盲删锁。current 在本次事务内保持故障版登记，成功后由控制器按回执提交上版登记。没有已验适配器时只允许预演。终端回退另停派发、核队列格式和回执，切至已签、仍受支持的上版。

## 灾备实还原与签收

不兼容时保持维护，优先前向修复。需恢复时按独立灾备工单，在禁外发新实例上恢复已审批的无口令角色、成员和扩展，先核对 globals.sql 与现有角色的冲突。DR_ADMIN 与 DR_RECOVERY 必须绑定隔离站，后者为新建空库。严禁 --clean 或生产原地恢复。

```bash
sha256sum -c "$DR_VOLUME/files.sha256"
PGSERVICE="$DR_ADMIN" psql -X -w -v ON_ERROR_STOP=1 -f "$REVIEWED_GLOBALS"
PGSERVICE="$DR_ADMIN" createdb -w -T template0 "$RECOVERY_DB"
PGSERVICE="$DR_RECOVERY" pg_restore -w --exit-on-error -d "$RECOVERY_DB" "$DR_VOLUME/window.dump"
PGSERVICE="$DR_RECOVERY" psql -X -w -v ON_ERROR_STOP=1 -f "$P/fk-precheck.sql"
```

恢复后运行 T−1 的严格门禁。重放到批准截点，复原文件版本，核对上线后新增写入、撤销记录和外部投递事件 ID。用隔离身份验证 Worker 中断、旧 WS、附件、工单与回执。DBA 和业务双签后重新签发连接资源并切换指针，保留故障库。无连续 WAL、文件版本或补偿流水不得承诺任意时间恢复。

| 签收人 | 必留证据 | 必停条件 |
| --- | --- | --- |
| 发布负责人 | 版本、签名、全量哈希、许可和回切锚点 | 漏件、额外文件、未签名 |
| 平台与安全 | API/Worker 预检、证书轮换、真实边缘与会话探针 | 明文回退、签名异常、密钥串用 |
| DBA | 迁移位、权限、索引计划、FK、异地副本、实还原 RTO/RPO | 孤儿、过滤、权限扩大、备份不可用 |
| 客户端与 QA | 各受支持平台、配对、在线更新与撤销、旧版兼容 | 只有回环夹具或无撤权证据 |
| 值班与执行平台 | 失败不切流、灰度失败回切、新写保留、无重复外发 | 无法停止新写或复核副作用 |
| 业务负责人 | 已批准功能及未开放功能清单、测试租户回执 | 核心业务或跨空间授权不符 |
