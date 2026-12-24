# 工程文件只读预览值守手册

## 启用顺序

1. 使用 V1.13.5 P0 锁和 [依赖与离线资产台账](v1135-cad-dependencies.md)。在独立构建目录执行 `pnpm install --offline --frozen-lockfile --ignore-scripts`、`pnpm --filter @rakazo/db generate`。未启用云转换时，CAD 路由返回 503 和 `capability_disabled`。
2. 浏览器构建按固定表寻找 cad2d、cad3d、bim、cadcloud、extra 目录的同名导出。DXF、STEP、IFC、EML、MSG 五个 Worker 分开打包，路径见 `apps/web/server/cad-assets.ts`。生产页只接收 `SandboxTools` 的枚举资源和有界区间。适配器退出时必须终止 Worker、撤销 Blob URL、释放 GPU、销毁字体对象。主窗在关闭、离线、换版、权限失效时中止端口和读请求并移除整个 iframe。旧页只接受 v1。
3. 默认关闭云转换。获准启用前，核验独立增量 SQL 49、PG15 文档 RLS、租约、监督器、独立卷、无网短命容器和许可证。所有 API 由受控环境注入同一份配置。`DOC_CAD_ENABLED=1` 开启工厂，`DOC_CAD_TENANTS` 为逗号分隔的受管租户全集，`DOC_CAD_KEY_HEX` 为独立随机 32 字节密钥的 64 位十六进制编码，`DOC_CAD_KEY_VERSION` 为正整数。禁止复用其他密钥或将其写入前端、仓库和日志。
4. 组合根从启动快照创建工厂，在同一 Docs 上挂载路由和失效回调，HTTP 监听前绑定 Prisma。仅在租约、SQL、监督器和卷就绪后开放。未获批准的 IFC 原版加载器继续关闭。五个自有 Worker 可以独立构建，STEP 的两个 OCCT 资源仍须同时获批。

## 离线资产

构建机在受控只读目录中准备普通文件，拒绝链接、硬链接和额外成员。用 `TORCHLING_CAD_ASSET_DIR` 指定规范化绝对路径，用 `TORCHLING_CAD_APPROVAL_KEY` 提供审批方的 Ed25519 PEM 公钥。两项都未配置时不发布外置文件。只由受信构建环境配置公钥，私钥留在审批方。目录结构如下。

- `approved.json` 可采用 `{"version":1,"redistribution":true,"assets":["occt-js","occt-wasm","font-sc-112"]}`。只有实物、源码、重链材料、版权、许可证与 NOTICE 全部核准才可签署。签名覆盖 JSON 原始字节，`approved.sig` 是 64 字节原始签名。
- 每个键对应 `<键>.bin`。构建器复核 P0 字节数和 SHA-256，OCCT 两个文件必须同时存在。IFC 原版加载器需要联网，保持关闭。离线注入 wasmBinary 的新构建须先重审并更新固定摘要。禁止使用未审代理、CDN、MT 或全局 Node polyfill。
- 留存构建生成的 `cad-assets/manifest.json`、源修订、对应源码、许可证、NOTICE、镜像摘要与 SBOM。运行时信任编译到懒加载宿主的清单。静态目录固定为同源 `/cad-assets/`，文件名按 SHA-256 和 js、wasm、woff2 后缀生成。返回正确 MIME，禁止跳转、鉴权重定向和 SPA 回落。宿主以 omit 取件，逐件验证后经 MessagePort 转移。独立页不接受 Cookie、Authorization 或查询串，保持 `sandbox allow-scripts` 和 `connect-src 'none'`。仅 cad3d、bim 的哈希脚本策略允许 wasm-unsafe-eval。

## 路由和容量

| 情形 | 行为 |
| --- | --- |
| 13 种工程、邮件、容器扩展 | 验真后只签 read，保留原有下载和分享判定。写票复核及版本提交均阻断编辑。验真只说明匹配受支持结构，不代表渲染完整。 |
| 文本 DXF、STEP/STP、IGES/IGS、IFC | DXF 仅支持不超过 15 MiB 的文本。三维本地路径要求桌面、已知内存至少 8 GiB、Worker、WASM、WebGL2、审核资源齐备且文件不超过 15 MiB。20 秒超时或丢失上下文只允许一次云端降级。拒绝、撤权或校验错误直接退出。 |
| DWG 和云端三维 | DWG 只走云端，版本签名不代表保真。POST 仅带 revisionId 与 intent。按 202 及 Retry-After 在宿主轮询，最长 180 秒。200 后核验 P0 CadJob 原始对象、jobId 和完整输出集，再开始独立页 30 秒挂载。单段 1 MiB，必须精确 206、长度、MIME 和 Content-Range。只给沙箱净化摘要和主内容，附属仅允许清单中的 BOM 与六视图。DELETE 只释放当前订阅。 |
| VSDX、EML、MSG、MPP、7z、RAR | VSDX 只接受受限 OPC 子集。EML、MSG、MPP 输入最多 8 MiB。归档仅核有限头，MPP 仅项目元数据。无解压、脚本执行、RTF 展开或附件提取。对不支持的项目版本、目录、外部关系或压缩组合要求提供其他格式。 |
| 邮件附件 | 附件上限 25 MiB。工程子集在用户点开后按 1 MiB 区间完成结构复核，最多同时两项。进程内仅保留绑定人员、邮件和版本的分段摘要，最多 256 项、120 秒有效。分段复核实时授权、If-Match、ETag、长度及内容摘要。多实例需保持同一实例或重新打开。DWG、超限或本地能力缺失时提示授权转存。邮件不使用文档票、云作业或衍生缓存。 |

同机所有 API 使用同一可信的 `DOC_COLLAB_GATE`，默认 `/run/torchling-collab/guard.json`。部署前为守护进程与 API 核实目录授权，保护采样文件不受普通写入者影响。共享账本为同路径加 `.reservations`，独占锁加 `.lock`，原子替换暂存加 `.next`。目录须覆盖守护进程重启。启用 CAD 时所有实例使用相同组合配置，禁止新老准入逻辑混用。

只有 open、采样年龄小于 15 秒、无 PSI、换页或 OOM、容量有效才接受申请。API 在持有全局租约后、提交给监督器前以同一采样时间调用 `reserveCad(sample.at)`。拿不到释放函数即拒单。在转换回调退出时释放。共享账本遇到独占锁碰撞仅短等 175 毫秒，超时保留锁并拒绝准入。CAD 和 Office 不可依据同一份采样抢占，活动 CAD 阻断新房间。旧样本缺少协作实时占用，按协作 5 GiB 全额增长保守计算，CAD 再预留 4 GiB。当前准入要求可用至少 38 GiB、峰值至多 24.4 GiB。持续监督仍须使用真实剩余预留，保持可用至少 29 GiB、总峰值至多 33.4 GiB、独立卷至多 50 GiB。

## 失败与回退

- 401、403、409、过期或撤权立即清空视图和待确认草稿。服务端先撤废票据并通知，再中止相关衍生读取与转换。客户过期先执行派生清理，再删除原件。B 的清理必须先持久化失效和待重试状态，物理清理须幂等。C 的本机补偿队列每 30 秒重试，不能替代持久记录。不得用降级路径绕过 Range 或权限。
- 队满、能力关闭、资源压力或过期不循环重试。低于 29 GiB 暂停新单，低于 28 GiB 退空闲房，低于 24 GiB 停 CAD、排空低优先业务，低于 20 GiB 或无有效采样封写并告警。恢复须高于 29 GiB 且持续健康至少 60 秒。不得按锁龄删文件。先核实所有实例、监督进程、容器、租约、暂存结果及恢复对象，人工对账后再恢复。
- 回退先关新单，取消订阅并等待作业退出，停工厂，重新部署无 CAD 注入和未发布外部资产的构建。保留原件、审计记录和恢复材料。日志不得包含令牌、对象定位、邮件正文或未经净化的转换输出。

## 构建与放行

基线与候选使用相同 Node、pnpm、`VITE_TORCHLING_V3=1`、生产配置和同一无参数 Date 构建时钟，分别运行 `pnpm --filter @rakazo/web build`。在仓根执行以下命令。

```sh
node scripts/stage-a/v1135/cad-startup-budget.mjs <baseline-dist> apps/web/dist
node --test scripts/stage-a/v1135/cad-startup-budget.test.mjs scripts/stage-a/v1135/cad-surfaces.test.mjs
```

主入口、全部初始 JS、首屏 JS 加 CSS 按文件默认 gzip 求和。任一增量大于 0 B 或超过仓内绝对上限均阻断。脚本要求两份 build-id 一致、V3 标志有效。浏览器测试使用 Playwright Chromium 或 Windows Edge，可通过 `CAD_BROWSER_PATH` 指定已安装浏览器，`CAD_REVIEW_SCREENSHOT` 指定复核截图。网络全部由进程内夹具响应。合轨后必须再测真实五页、五个 Worker、已审字库与 WASM、断网、授权变更、同版本竞争、隔离数据库、真实工程样本与资源压测。
