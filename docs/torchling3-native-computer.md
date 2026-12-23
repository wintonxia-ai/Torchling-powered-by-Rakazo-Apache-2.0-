# Torchling 3 原生云电脑上线手册

适用于大庆 16 核、64 GiB Linux 宿主。以下命令只供获批的变更窗口使用。先关闭企业云电脑入口，保留现有服务、镜像、配置、home 快照和恢复记录。四项未全部通过时，API 与 Worker 均维持 `SANDBOX_PROVIDER=none`。旧 `/opt/rakazo` 保持原状。

## 1　控制面与 Docker Socket

- [ ] 准备独立发行目录 `/opt/torchling3/current`，含仓库对应的 Node 24、tsx、生产依赖和 Web 服务端源码。核对 `/usr/bin/node`、Docker systemd cgroup 驱动、v2、镜像摘要和控制协议。镜像应预先导入，验证入口、架构、桌面操控和文件读写。禁止依据旧镜像标签直接放行。
- [ ] 新建专用无交互用户 `tl3sandbox`、`tl3screen` 和共享 home 组 `tl3homes`。仅 supervisor 单元授予 docker 附加组，视同宿主高权限。API、Worker、代理均无 Socket 权限。禁止 Docker TCP、容器透传 Socket、Privileged、host 网络和额外绑定。旧 supervisor 已挂 Socket，需先停发旧电脑并由运维确认其无并行开机、自动重启或回收行为。无法约束时暂停上线。
- [ ] 在 `/etc/torchling3` 用密钥管理系统分别下发 root:root 0600 文件。不要将密钥写入命令行、仓库或日志。下表只列允许的内容，禁止用环境文件覆盖单元的其他参数。

| 文件或应用 | 必要内容 |
|---|---|
| computer-supervisor.env | 单独生成的 SANDBOX_SUPERVISOR_TOKEN 和 RAKAZO_COMPUTER_IMAGE（受信仓库名加 @sha256 摘要） |
| computer-screen.env | 独立 SCREEN_PROXY_SECRET |
| 3.0 API 与 Worker | 仅在灰度开启时配置 SANDBOX_PROVIDER=docker、SANDBOX_SUPERVISOR_URL=http://127.0.0.1:7091、同一新 supervisor token |
| 3.0 API | 与代理一致的 SCREEN_PROXY_SECRET，与 supervisor 和登录密钥互异。Worker 不接收此密钥 |

两个模板位于 `infra/sandboxes/supervisor/`。复制到 `/etc/systemd/system/` 并去掉 `.example`。先完成第 4 项的 slice 及数据目录，再加载单元。用 `ss -ltnp` 确认 7091 和 7092 仅在 127.0.0.1。只允许无凭据读取 supervisor 的 `/health`，其他路径应返回 401。健康检查成功不代表出站探测通过。

## 2　网络与出站

- [ ] 先通过独立管理通道留存双栈规则和恢复办法。核查 `iptables -S INPUT`、`ip6tables -S INPUT`、双栈 `FORWARD` 与 `DOCKER-USER`，确认使用支持这些链的 Docker 后端。大庆 IPv4 INPUT 首条按端口 ACCEPT 且没有 `-i`，位于 `rakazo-c+` DROP 之前。运维先确认该端口所需的来源和入接口，将放行限定到可信接口与来源并置于受管规则之后。不要直接按序号盲删。双栈 INPUT 前两条对 `-i rakazo-c+` 应先允许 ESTABLISHED,RELATED，再 DROP 该前缀的其余入站。
- [ ] 对照 `bash infra/compose/restrict-computer-egress.sh --print` 复核持久配置和重启后顺序。DOCKER-USER 的同前缀 RETURN 不能单独证明跨桥隔离。确认私网、链路本地、元数据、其他电脑及宿主均不可达，公共 DNS 和允许的公网可用，无 IPv6 出口。单独验证桥接过滤和 Docker 跨桥隔离，不能凭模块列表或探测一次成功推断全部通过。
- [ ] 保持 `SANDBOX_COMPUTER_EGRESS=restricted`、`SANDBOX_SCREEN_NETWORK=published`。生产未设置出站参数时仍强制 restricted，拒绝 open、auto 和共享网络。启动会触发 `egress-probe`。通过受控服务环境运行 `node --import tsx src/egress-report.ts`，只接受明确显示已验证 restricted 的结果。探测失败、未知或等待中均不开放。防火墙变化后重启新 supervisor 重新验证，避免复用进程内缓存。

探测使用独立 `torchling3-probe-<namespace hash>` 网络和 `rakazo-cp…` 网桥。电脑独立网桥为 `rakazo-ct…`。同名、归属不明、残留探测网络均应排查，禁止批量清理。只在核实 owner、ID 和占用状态后由运维处理本安装资源。

## 3　屏幕代理与票据

- [ ] 代理复用 `attachNovncProxy` 的授权、HTTP 与 WebSocket 复验逻辑。默认 API 为 `http://127.0.0.1:3100`，按实际回环端口调整。仅允许 GET 与 Upgrade 进入 `/novnc/session/`。可信代理向 API 内部发起带独立凭据的 POST，公网不得直达 `/api/internal/screen-target` 或 API 监听端口。
- [ ] 网关保留一般 API 规则之前单独拒绝内部路径。以下片段放入对外 server，保证更外层代理、WAF、错误页、访问日志、追踪与审计均不记录能力路径、查询参数或 Referer。先离线验配置，配置归属方批准后再加载。上海侧须验完整 GET、Upgrade 和长连接链路。

```nginx
location ^~ /api/internal/ { return 404; }
location ^~ /novnc/session/ {
    access_log off;
    error_log /dev/null emerg;
    if ($request_method != GET) { return 405; }
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $screen_connection;
    proxy_read_timeout 3600s;
    proxy_buffering off;
    proxy_pass http://127.0.0.1:7092;
}
location ^~ /novnc/ { access_log off; error_log /dev/null emerg; return 404; }
```

在 http 块定义 `map $http_upgrade $screen_connection { default upgrade; '' close; }`。验证有效会话的页面和 WebSocket，以及失效、超时、串租户、旧代际、租约撤销和只读操控均被拒绝。用无权限的合成票据验证各层无路径泄露。

## 4　安装归属、数据与配额

- [ ] 新 supervisor 的 `DATA_DIR` 默认 `/var/lib/torchling3/computer`。使用 3.0 实际 home 根目录的相同绝对路径，禁止随意改动业务数据目录。API 与 Worker 必须能按现有规则预建 `homes/<botId>`，与 supervisor 的主组共享所需权限，验证目录和文件可读写、无路径链接、无其他宿主挂载。对齐新容器 UID/GID 和现有 home 的所有权。上级目录禁止电脑写入。安装命名空间和 DATA_DIR 一经确定保持稳定。
- [ ] 只管理名称、安装哈希、botId、spaceId、受管标签和唯一 home 挂载全匹配的容器。旧栈即使 botId 相同也只能影响总量。网络 owner 必须匹配，按 ID 清理。用同 botId 的异安装样本验证拒绝查控、停止、删除和接管。
- [ ] 为 supervisor 和 Docker scopes 创建统一父组 `/etc/systemd/system/torchling3computers.slice`。以下为四台配置，单元启动前检查父组硬顶和禁用交换。确认控制器生效，并在压测时验证每个容器的 `/proc/<pid>/cgroup` 确实位于该 slice。单元自身的 MemoryMax 仅约束 supervisor。

```ini
[Unit]
Description=Torchling 3 computer fleet

[Slice]
MemoryAccounting=yes
MemoryHigh=9G
MemoryMax=11G
MemorySwapMax=0
CPUQuota=800%
TasksMax=9216
```

| 验收项 | 通过条件 |
|---|---|
| 单机 inspect | Memory 与 MemorySwap 均 2147483648，NanoCpus 2000000000，PidsLimit 2048，Privileged=false，CapDrop=ALL，no-new-privileges，CgroupParent=torchling3computers.slice |
| 日志与磁盘 | json-file、max-size=10m、max-file=3。单设 home、缓存、镜像、空闲回收策略和磁盘告警 |
| 端口与网络 | 随机端口只发布到 127.0.0.1，独立受管桥且无额外网络。禁止导出完整 inspect，其中含控制凭据 |
| 全机名额 | `RAKAZO_HOST_MAX_COMPUTERS` 默认 4，接受 1–12。按所有空间统计 botId 或受管容器，计入 created、暂停、重启和未落地的创建、恢复，排除已退出、死亡容器。429 为 HOST_COMPUTER_LIMIT |
| 可用内存 | `RAKAZO_HOST_MIN_AVAILABLE_MIB` 默认 20480。MemAvailable 扣除每个在途请求及本次各 2560 MiB 后不得低于阈值。503 为 HOST_MEMORY_LOW 或 HOST_CAPACITY_UNAVAILABLE，后者含无法核验清单、配置、锁和内存 |
| 高压处理 | 低于 20 GiB 停发、回收空闲实例。接近 16 GiB 前暂停新工作，保存后受控停机，触发值须计入停止时延和增长速度 |

Linux 抽象 Socket 互斥仅覆盖同宿主网络命名空间中使用此协议的进程。旧服务与手工 Docker 启动不会自动遵守它。给 API、Worker、Gateway、PG、ASR、BGE、旧 STT 的实际服务组配置核心内存保护，由运维按实测峰值分配至少 16 GiB，复核祖先组和其他服务的上限。持续监控 memory.events、PSI、OOM、磁盘、排队与核心服务延迟。不能仅凭并发阈值承诺永久余量。超过 4 前需重新验证核心余量和 CPU，重新核定 slice、单元启动检查和告警，不可只调大环境变量。

[Docker 内存和交换限制](https://docs.docker.com/engine/containers/resource_constraints/)说明 MemorySwap 为内存与交换的合计，设为 0 会被忽略。[json-file 日志轮转](https://docs.docker.com/engine/logging/drivers/json-file/)在创建时配置。已有容器需核对实际参数。

### 云端 GUI 账本

- [ ] 先在隔离库验收 Track C 的 `torchling_governance.cloud_gui_task_usage` 七列、`(org_id,root_task_id)` 唯一键、rakazo_app 的最小 SELECT/INSERT/UPDATE 权限和租户 RLS。授权失败、表不可用或任务父链缺失时拒绝操作。实际部署需验证两个 Worker 同时首扣、超额回滚、断线和恢复。应用不创建表。
- [ ] 业务计数行使用真实根任务 ID。因七列没有执行 ID，预留 `@gui-exec:` 加 64 位十六进制摘要作为同表零用量回执，需允许这种文本键。报表排除回执，生命周期与根任务一致，禁止先行清除。一个事务内用唯一回执和条件 [ON CONFLICT](https://www.postgresql.org/docs/current/sql-insert.html) 预扣。只有首个成功事务能执行，整批超限回滚，结果不明时保留扣费次数以免重放。
- [ ] 默认每根任务 30 次观察、60 个展开动作。Worker 环境 `RAKAZO_CLOUD_GUI_MAX_SCREENSHOTS`、`RAKAZO_CLOUD_GUI_MAX_ACTIONS` 可下调，封顶 30/60。双击计两次，桌面默认观察再计一次。浏览器快照、可能带快照的导航和动作均预扣一次观察。打开路径和启动应用也会自动观察。超额要求用户接管，恢复、子任务、重试和换模型沿用根账。本机工具及 CLI 四引擎不参与。

## 灰度、验收与一键回退

1. 业务仍关闭时，在 supervisor 的 drop-in 中以 `[Service]` 下的 `Environment=RAKAZO_HOST_MAX_COMPUTERS=1` 起步。以管理员运行以下命令，先核对目录、账号、slice 文件、配置权限和镜像。仅在授权窗口运行探测。

```sh
systemd-analyze verify /etc/systemd/system/torchling3computers.slice /etc/systemd/system/torchling3-supervisor.service /etc/systemd/system/torchling3-screen-proxy.service
systemctl daemon-reload
systemctl start torchling3-supervisor.service torchling3-screen-proxy.service
curl --fail --silent http://127.0.0.1:7091/health
ss -ltnp
```

2. 通过四项检查后，仅开一个测试组织。完成启动、浏览、截图、输入、人工接管、文件保存、停止和恢复，另一空间并发应得到 429。验证预算第 31 次观察、第 61 个动作和超额批次均未下发。用隔离环境提高内存线模拟 503。复核错误和路径均已脱敏。
3. 观察峰值达标后将 drop-in 依次改为 2、4。每次排空、daemon-reload 并重启新 supervisor，复验探测与现有实例归属。4 台时跨空间并发 6 路，必须只成功 4 路，检查在途恢复、失败释放、退出补位和核心负载。CLI 3.0.7 的 codex、xiaomi、cursor、dsh 分别核验原授权和撤销行为。
4. 上线前备好无云电脑的应用与网关配置。为实际的两个业务单元分别追加最后加载的可选 `EnvironmentFile=-/etc/torchling3/computer-off.env`，预置 root:root 0600 的 `/etc/torchling3/computer-off.ready`，内容为 `SANDBOX_PROVIDER=none`、`SANDBOX_SUPERVISOR_TOKEN=`、`SANDBOX_SUPERVISOR_URL=` 各一行。核实生产启动器不会重写这些值。将下列脚本按实际单元名核对后安装为 root 独占的 `/usr/local/sbin/torchling3-computer-off` 并演练。紧急时执行一次 `sudo /usr/local/sbin/torchling3-computer-off`，立即断开会话和控制面，再滚动恢复业务。正常回退前先通知用户保存并通过原生停止流程关机。

```sh
#!/bin/sh
set -eu
install -m 0600 /etc/torchling3/computer-off.ready /etc/torchling3/computer-off.env
systemctl disable --now torchling3-screen-proxy.service torchling3-supervisor.service
systemctl restart torchling3-api.service
systemctl restart torchling3-worker.service
systemctl is-active torchling3-api.service torchling3-worker.service
```

停 supervisor 不会自动停止 Docker scopes。紧急断开后立即核对本安装完整 ID、归属标签和 home，按应急预案保存并逐台受控停止遗留电脑。恢复原网关配置，验 7091/7092 已关闭、会话拒绝、文本和本机工具正常、七个核心服务稳定。严禁按共用前缀清理、操作旧栈、撤销共享防火墙或删除 home 和账本。若需退代码，在对应发布副本中校验反补丁后重建，维持开关关闭。
