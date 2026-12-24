# Torchling CAD 预览的独立转换服务

默认不启用。代码交付不含引擎二进制、部署许可、镜像或生产凭据。需要单一 Linux cgroup v2 执行主机、systemd、预置 Docker Engine 和 Node 24，保留完整只读发布树、工作区链接和生产依赖。监督器直接加载可擦除类型的 TS。API、Web、转换容器均不加入 docker 组，不挂载 Docker socket、缓存、原件目录或应用配置。仅监督器的服务账号具有本机容器管理权限，应按高权限账号隔离。只给受信 API 账号加入 torchling-cad-api 组。

## 发布前置条件

1. 备份与审阅通过后，在已安装冻结基线和 48 的 PG15 使用原受限 tlowner 登录，单独事务运行 `yansheng/governance/prod-install/49-cad-derivative-cache.sql`。禁止改冻结清单。普通 `node scripts/stage-a/v1135/verify-cad-sql.mjs` 仅验静态摘要。参数 `--apply-local` 和独立 `node --test scripts/stage-a/v1135/cad-rls.test.mjs` 只对 127.0.0.1 专用空白 doc49* 测试库使用，分别通过 DATABASE_MIGRATION_URL 和 DOC_TEST_ADMIN_URL 注入。先完成原安装器 530 步与 48。测试用事务回滚合成数据。
2. 创建独立的 /srv/torchling/collab-cache 读写挂载，容量最多 53,687,091,200 字节。仅给监督账号创建 cad-v1 私有目录的权限。底层未挂载目录须由 root 所有，禁止监督账号写入。禁止嵌套挂载或符号链接。准备同名服务账号、API 专用组、guard 的只读组和 /etc/torchling-cad。启动已有协作 guard，检查独立内存与 OOM 指标、swap 为 0，确认旧 /run/torchling-collab/cad.lock 不存在。部署两个 systemd 单元并核对实机 CPU、OOM 分值、swap 和祖先组实际限制。
3. 审核独立镜像、签名、SBOM、依赖授权和对应源码后，由发布系统离线预装。只将完整 RepoDigest 写入 root 所有且组和其他人不可写的 /etc/torchling-cad/approved.json。例子里的占位符必须换成获准的实际摘要。未批准某项就省略对应键，IFC 单独审批。撤掉全部 images 可保留无转换的清理通道。严禁后台拉取、远程 Docker 和未核验的镜像标签。

```json
{
  "tenantQuota": 10737418240,
  "images": {
    "dwg": "registry.invalid/cad-dwg@sha256:<64 hex>",
    "step": "registry.invalid/cad-geometry@sha256:<64 hex>",
    "iges": "registry.invalid/cad-geometry@sha256:<64 hex>"
  }
}
```

4. C 轨通过 `const service = createCadRuntime(d, options)`、`mountCad(app,d,service)` 装配。同库租户共用一个工厂和队列，各路由传入本租户 Docs。绑定 `service.bindLeaseClient(prisma)` 后才可准入。串联原清理回调和 `service.purgeDerived(org,id)`，停止时 await service.stop()。保留原 doc-stream 无 Cookie、Bearer 和实时读票据策略。POST 仅收 revisionId、intent，POST/GET 返回 P0 CadJob，错误仅给受限 code。分段只接受单一 bytes=start-end 或可在上限内读完的 bytes=start-，上限 1 MiB。重新连接或 API 重启需要重新授权 POST，活跃订阅按进程保留。同租户访问需粘到同一队列实例，多 API 使用全局租约、数据库活动唯一约束及同一监督器兜底。
5. options 必须提供受管 tenants 全集、独立随机 secret（至少 32 字节）、正整数 version、共享预算 reserve。previousKeys 可含旧版 secret、version、until（UTC 毫秒），过期只保留清理能力，旧对象清空后再销毁密钥。不要复用协议或协作密钥。client 只用于受控测试替身。reserve(bytes,signal,work) 须和协作端共享原子预算，预留 4 GiB，成功后调用 work(otherBytes, budgetSignal)，其中 otherBytes 包含尚未计入实际样本的协作和其他增长上界。整个回调期间保证上界有效，失效立刻 abort，回调完成后释放。缺此能力不得以常数零代替。启用前验证主机实测总量、已用加预留不超过 33.4 GiB，扣除预留仍有 29 GiB，CAD 与协作满载时其余业务最多 24.4 GiB。
6. `node --test scripts/stage-a/v1135/cad-conversion.test.mjs scripts/stage-a/v1135/cad-pressure.test.mjs` 是离线回归。上线前仍要逐格式跑真实镜像、授权撤销、最坏文件、实际 cgroup 峰值、故障恢复和告警验收。模型仅供预览，不能替代签审。

## 独立离线配方

分别以 dwg 和 geometry 子目录为构建上下文。构建网络关闭，BUILD_IMAGE 和 RUNTIME_IMAGE 均使用审核过的离线 image@sha256 参数。构建机与最终镜像分开。生产命令仅接收固定格式和服务端修订 UUID。主管通过 stdin 输送源字节，stdout 只接受 CAD1、固定 kind、十进制长度、SHA-256 和 LF 后的精确载荷。stderr 上限 64 KiB，仅翻译诊断码。DWG 限 90 秒，几何限 120 秒。输入限 200 MiB，输出合计限 64 MiB。

- DWG 在隔离的构建上下文额外提供依赖台账的 GNU libredwg-0.15.tar.xz，先核验签名和摘要。SDK 需 POSIX 工具、C 编译器、make、xz 和配置依赖，运行时需匹配的 C 库、POSIX sh、cat、wc、sha256sum。独立分发 dwg2dxf CLI 镜像，遵循 GPL-3.0-or-later，随交付保留许可证、版权和变更声明，按相应条款提供完整对应源码、补丁、构建安装脚本和必要安装信息。应用不得链接该库。
- geometry 使用 Linux 小端、C++20、CMake、OCCT 7.8 XDE/STEP/IGES、OpenSSL、zlib、nlohmann_json 和匹配的 CPython 3.11 开发环境。运行镜像使用同 ABI 的动态库。只有明确批准 IFC 时加入只读 IfcOpenShell 0.8 系列 OpenCASCADE 后端与系统 Python 包，禁用未审核的 GPL 模块、Bonsai 和 CGAL 路径。参考 [OCCT 装配接口](https://dev.opencascade.org/doc/refman/html/class_x_c_a_f_doc___shape_tool.html) 和 [IfcOpenShell 几何接口](https://docs.ifcopenshell.org/ifcopenshell-python/geometry_processing.html)。核对每个构建产物的实际许可，独立提供 LGPL 许可文本、OCCT 特别例外、适用版权和源码、重新链接或替换库所需材料，保留调试修改所需权利。进程或镜像隔离不能免除 GPL/LGPL 义务。
- 几何仅接收已验真的 STEP、IGES、IFC。按实例输出，未知材质或数量为空，IGES 仅计形体。OCCT 中间长度以 mm 为准转米，IFC 使用 SI 位置。按弦差近似，超三角形预算直接失败。限定自包含非索引三角形 GLB、单层 RGB8 正交 PNG 与 P0 BOM，所有视图使用统一包围盒、比例和轴向。形体不足、输出超限或不完整时关闭完整预览。

## 故障处理

守护进程用 /var/lib/torchling-cad/cad.lock 和 unconfirmed 持久隔离未证实退出的任务。禁止按锁龄抢删。核对真实租约、进程、完整容器 ID、全部 torchling.cad=v1 标签残留、暂存和数据库状态。仅在确认全部退出并完成受控对账后人工解除隔离。LRU 只处理已登记、可复现、无引用且未固定的衍生代。心跳过期还需核对票据，未知目录只计费。写盘前预留 64 MiB 和 8 MiB 余量。卸载、只读、超量、样本过期或异常一律停止新转换。撤权释放对应订阅，客户到期先隐藏所有代并优先清理。告警 cleanup_pending 或 reconciliation_required 必须跟进。回退先关准入，停止展示和转换，保留失效、清理和审计数据，禁止自动删表或重置原件。
