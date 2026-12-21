# Wave 1 B 历史复验记录 · 2026-12-14

下文保留当日两轮的结果和旧文件摘要。本次结果见 [当前验收](verification.md)。

## 历史记录 · 2026-12-14 23:08 修订版

已修复首次实现按最早导入时间倒排官方版本的问题。下方初版记录仅用于追溯，本节的哈希、结果与限制为修订后的状态。文件路径相对 `dev`。

### 选择规则

种子保留真实导入时间，不修改历史行。API 对已安装的指南表和 `skill_read` 使用同一段查询。先限定企业，再过滤空白正文。只有标题、已登记的官方 SHA-256、正文重算值三者全部相符才算已知官方版本。自定义和无法确认来源的非空记录按原有导入时间与摘要顺序优先，已知旧版不再参与选择。缺少当前版时读取校验过的打包正文。相同内容异摘要或同键异文均拒绝覆盖。

现有仓库只有一份审核过的官方正文。升级演练向独立验证进程的内存清单临时加入合成旧版本摘要，结束即移除。磁盘清单和真实目录快照保持不变。历史表没有来源字段，因此标题、摘要和正文与官方完全相同的人工副本无法单独识别，按相同官方内容处理。后续版本需在 `guide-releases.json` 末尾追加官方摘要，同步更新快照，并先升级两处读取代码。未登记的新摘要会导致种子和内置兜底校验失败。

### 最终克隆复验

从 `dev` 执行 `node --import tsx yansheng/governance/wave1/seeds/verify.mjs --runtime`，退出码 0。源库只做一致性快照，使用 A 的 PG15 本机封装。最终快照 4,488,679 字节，SHA-256 为 `c35aef11f96eb3404ae23c8b90fa201e8dee1886416634c50cbf69668ebd3386`。本轮元数据核对、基础复跑、扩展验证、直接 SQL 摘要核验及最终复验的独占克隆 OID 分别为 336971、356628、399901、442282、462119，均经普通 DROP 和名称、OID 反查确认销毁。未强制断连、修改全局角色、操作共享索引、启动服务或写入线上实例。

- 路由 1 条、指南 1 条。初次各新增 1，复跑各新增 0。两条独立连接并发补种仅插入 1 条。路由编译、安装入口双跑、自定义路由保留、同键异文拒绝、冲突整笔回滚通过。
- 应用验证包含独立 `rakazo_app` 连接、实际 `createDb` 与 `runAsTenant`、进程内 Hono 请求和 `skillReadFromTool`。从 2100 年时间戳的旧官方版升级后，SQL 选中的新正文摘要与官方快照完全一致。最早的自定义行时间设为 2001 年，仍优先于补种的默认内容。5 条测试记录均与各自摘要一致，旧版时间戳保持不变。
- 错用户、错空间、错 Bot、无运行上下文和错组织在缺记录、已入库和已有自定义指南下共拒绝 15 次。停用用户、归档 Bot、禁用 `skill_read`、暂停空间、删除中空间逐项拒绝，逐项恢复后可读。移除空间成员资格、移除企业成员资格均被拒绝。
- 两家企业同时登记时，不指定组织的安装被拒绝。指定第二企业后首轮插入 1、次轮 0，第二企业读到自己的官方指南。双向跨企业读取均被拒绝，第一企业自定义内容保持不变。
- 克隆中应用直接 UPDATE 返回 SQLSTATE 42501。仅撤销克隆内指南表 SELECT 后，工具读取同样返回 42501，API 返回 403，未用兜底绕过权限。模拟尚未建表的旧环境时，API 仍提供原有离线参考资料。工具仍依赖已安装的治理表。

| 实验                           | SQL 选中正文 SHA-256                                               | API 与工具返回正文 SHA-256                                         |
| ------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| 只有空白字符或只有旧官方版     | 旧版查询为 NULL，加载包内正文                                      | `bfa0388a67a443b500fb6532e62cc48f0de3f92fbf1f3aa8661672107893d2c1` |
| 升级至当前版                   | `d1cd64b50408c34346243a8f047ed88bff62f2a24bf21280d300f7f13ad3e000` | `bfa0388a67a443b500fb6532e62cc48f0de3f92fbf1f3aa8661672107893d2c1` |
| 较早的企业自定义正文           | 首尾空白逐字保留                                                   | `bdb8f1628be2f2980247468593ce0bfe51d091ef3c48d79bba03688a5d573a50` |
| 同官方标题、来源不明的本地正文 | `e05062ee20f31e27f5054c9a86df229d4c2f6d7c14164aeedd0d42b13250effb` | `b4871fbb28ba631b10aa56137459e4964066740111f5d86c33d0bbf4676802dc` |

### 构建和检查

以下命令均在 `dev` 运行并通过。

```powershell
node --import tsx yansheng/governance/wave1/seeds/verify-bundle.mjs
node_modules/.bin/tsrs.cmd --noEmit -p packages/adapters/tsconfig.json
node_modules/.bin/tsrs.cmd --noEmit -p apps/api/tsconfig.json
node --input-type=module -e "import {startVitest} from 'vitest/node'; const v=await startVitest('test',['packages/adapters/src/tools/torchling-skill-read.test.ts','packages/adapters/src/tools/skill-tools.test.ts','packages/adapters/src/models/torchling-router/router.test.ts'],{run:true,watch:false,config:false,cache:false,maxWorkers:2},{envDir:false}); await v.close()"
node_modules/.bin/biome.cmd check yansheng/governance/wave1/seeds/guide-checks.mjs yansheng/governance/wave1/seeds/guide-releases.json yansheng/governance/wave1/seeds/seed.mjs yansheng/governance/wave1/seeds/verify.mjs yansheng/governance/wave1/seeds/verify-bundle.mjs packages/adapters/src/tools/torchling-skill-read.ts
node_modules/.bin/biome.cmd lint packages/adapters/src/tools/skill-tools.ts apps/api/src/routes/skills/skill-center.ts
```

- 使用仓库 `serverBuildOptions` 在内存打包 API、Worker 两个真实入口，关闭 sourcemap 写入，未执行服务入口。esbuild 记录两份产物均包含完整目录快照，各占 299,575 字节，发布清单分别为 328、186 字节。单独运行打包后的读取模块，缺记录时返回 10,759 字节，与上表官方正文结果一致。未启动完整成品服务、执行部署或请求模型。
- 两个项目类型检查通过，3 个定向测试文件 46 项全部通过。Biome 检查退出码 0，API 非本次修改段落保留 3 条模板字符串提示。治理顶层 `folderCounts` 仍为 40，原有普通文件 44 个。A 的队列迁移仍有连接池错误处理器不完整的警告，结构核验至 20 通过。
- 已向 C 通知修订候选版本及读取代码依赖的新增清单。未修改 C 的演练脚本。

### 历史文件 SHA-256 · 2026-12-14 23:08

前 9 项为本轮修订文件，后 2 项沿用初版。记录文件自身的摘要通过编排回报单独发送。

| 文件                                                       | SHA-256                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| `yansheng/governance/wave1/seeds/guide-releases.json`      | `e5e6573de142051140c77aee5b82cd4607d2cdbc44cb7875eb2f90e8d19ae716` |
| `yansheng/governance/wave1/seeds/seed.mjs`                 | `6dc152c61138136832830af91224b1222317a7bc0e879b233d9fb6a7cdebd258` |
| `packages/adapters/src/tools/torchling-skill-read.ts`      | `168ae826d99ae9681739dab3ce8d5a82ff91ecc14759fd7a6ff159420f6dfed6` |
| `packages/adapters/src/tools/skill-tools.ts`               | `3360b5f52bd3f95aa5034930af0518c5965fcc69b7ab2a3c6e69483e8c19f8de` |
| `apps/api/src/routes/skills/skill-center.ts`               | `34a10c496fd8974af9f1661485be94ffc312b97f11bbc0c9b134a63d730e0e8a` |
| `yansheng/governance/wave1/seeds/guide-checks.mjs`         | `ede8a44c955ca89bef253c961fa5045e2431096c081723db4b0eb85ea945bef9` |
| `yansheng/governance/wave1/seeds/verify.mjs`               | `4363580d3b98ee89f89aac6703580d78d62a4ed25da1b2845aac45af529969ad` |
| `yansheng/governance/wave1/seeds/verify-bundle.mjs`        | `e61773ebc4602b256d5644ce113fce2e3ef0b7f66afec8918dfdd4ec0cfa7676` |
| `yansheng/governance/wave1/seeds/README.md`                | `c7dfc47ff021a659699ae2eb2854b167e5b6fa5979c3733eaf50c2f61357fd02` |
| `yansheng/router/install.mjs`                              | `8ab0ccce67d419e04d7a0ed1a9761003138513b00e9d156beacce95448b78988` |
| `packages/adapters/src/tools/torchling-skill-read.test.ts` | `7405ab0f5c87eb0e200fc0245f253414cff476fbc07f677727a28b93d51529d8` |

---

## 初版历史记录

2026-12-14。路由与指南各 1 条，种子复跑均新增 0 条。独立应用角色在缺记录、已安装两种情况下拿到完全相同的技能开发方法。以下路径相对 `dev`。

## 内置名单与 SHA-256

| 对象                                            | 来源与实测                                                                                          | UTF-8 字节数 | SHA-256                                                            |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- | -----------: | ------------------------------------------------------------------ |
| 全局 Torchling 0.1                              | `yansheng/router/torchling-v0.1.mjs` 规范化 LF 后与库中源码、摘要和编译结果一致                     |          648 | `b5d33fcb7a11607a747302505d77f43317ca39448a3570e48bce020ec9cd9be8` |
| Skill Engineering · 技能工程方法                | `yansheng/skills/catalog.v1.json` 的 `guide` 全文与 `guideDigest`、库中摘要及 PostgreSQL 重算值一致 |        9,721 | `d1cd64b50408c34346243a8f047ed88bff62f2a24bf21280d300f7f13ad3e000` |
| `skill_read` 请求 `torchling/skill-engineering` | `skillEngineeringGuide(guide)` 含通用说明及原文，缺记录和已入库均逐字比对                           |       10,759 | `bfa0388a67a443b500fb6532e62cc48f0de3f92fbf1f3aa8661672107893d2c1` |

最后一行是读取结果。没有额外种子、安装、准用或激活技能包。目录快照文件自身 SHA-256 为 `cd2b624337ff572d75fe91c35eb8719d3c286081ef13b87c58ac31286896ff35`。

## 执行与复跑

使用 A 的 `acl/fixture.mjs` 与 `acl/local.mjs`。先核对本机 PG15、实例、源库元数据及工具版本，使用 `pg_dump -w -Fc --lock-wait-timeout=2s` 只读快照，在内存传输。每次从 template0 新建独占随机库，核对目标名、OID、属主及编码，使用 `pg_restore -w --single-transaction --exit-on-error -d <克隆库名>`。测试仅在确认的克隆中进行。每个克隆均经无活动连接、名称与 OID 匹配检查后普通 DROP，再反查无残留。未中断连接、修改全局角色或启动服务。

| 克隆 OID | 检查                                                                                                                               | 结果                                                                                |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 87406    | 基线盘点                                                                                                                           | 两表均空，应用原先可读指南、无路由表读取权，已销毁                                  |
| 126708   | `node --import tsx yansheng/governance/wave1/seeds/verify.mjs`                                                                     | 应用读指南、属主编译路由、双跑与冲突回滚通过，已销毁                                |
| 166110   | 同上加 `--runtime`                                                                                                                 | A 队列结构迁移至 20 并执行 `01-runtime.sql`，应用路由读取通过，已销毁               |
| 185861   | `node --import tsx yansheng/governance/wave1/seeds/verify.mjs --runtime`                                                           | 增补错企业、目标名不符和双连接并发验证，全部通过，已销毁                            |
| 212098   | 克隆内两次调用 `installTorchlingRouter(client)`，再从工作区两次运行 `node dev/yansheng/governance/wave1/seeds/seed.mjs <克隆库名>` | 旧安装入口路由新增 1、0，CLI 路由新增 0、0，指南新增 1、0，CLI 退出码均为 0，已销毁 |

最终集成复验的内存快照为 4,496,491 字节，SHA-256 为 `2a9c76c4d97d8392eeec53bd4daca85fe5622a0c5fe511f94c3b57e574c8683f`。

- `tlowner` 首轮新增路由 1、指南 1，次轮均为 0。两轮各表总数均为 1。并发补齐同一指南时两连接分别新增 0、1。已有同键异文时拒绝操作，指南冲突时整笔回滚，路由也未留下。
- `rakazo_app` 建立独立只读事务，设置当事人和空间，并关闭 RLS 绕过。用实际 `skillReadFromTool`、`routerVersion`、`compileRouter`，通过 `Prisma.sql` 在同一 PG 连接执行参数化语句。置信度 0.5 返回 CLARIFY，0.8 返回 DIRECT。
- 缺记录、已入库、已有企业自定义指南三种状态下，错用户、错空间、错 Bot、无运行上下文、错企业共 15 次全部拒绝，均未返回正文。企业自定义路由原文和摘要保持不变，较早导入的自定义指南在补种后仍优先，返回正文与预期完全一致。

## 本地检查

以下命令在 `dev` 执行。Vitest 禁用环境文件加载、项目配置和缓存。

```powershell
node --input-type=module -e "import {startVitest} from 'vitest/node'; const v=await startVitest('test',['packages/adapters/src/tools/torchling-skill-read.test.ts','packages/adapters/src/tools/skill-tools.test.ts','packages/adapters/src/models/torchling-router/router.test.ts'],{run:true,watch:false,config:false,cache:false,maxWorkers:2},{envDir:false}); await v.close()"
node_modules/.bin/tsrs.cmd --noEmit -p packages/adapters/tsconfig.json
node_modules/.bin/biome.cmd check yansheng/router/install.mjs yansheng/governance/wave1/seeds/seed.mjs yansheng/governance/wave1/seeds/verify.mjs packages/adapters/src/tools/torchling-skill-read.ts packages/adapters/src/tools/torchling-skill-read.test.ts
node_modules/.bin/biome.cmd lint packages/adapters/src/tools/skill-tools.ts
```

3 个文件共 46 项测试通过，类型检查、上述 Biome 检查通过。`skill-tools.ts` 保留原有无关段落的格式，仅整理导入和修改指南分支，未将整文件格式检查计为通过。仓库 `scripts/checks/folder-size.mjs` 的 `folderCounts` 统计治理目录顶层代码文件为 40，含测试及 JSON 的普通文件为 44，本次顶层新增 0。

## 边界和未验证项

- 运行时路由读取依赖 A 的授权脚本。Graphile 迁移时出现连接池错误处理器不完整的警告，迁移验证通过。本次没有调用队列消费者、API 服务、Web、完整 Prisma 中间件链或真实模型。未验证发布包内动态引用的目录快照，部署需确保该资源随包可用。
- 仅在仓库文档和脚本中核查炬灵 2.0 本地测试版模型接入说明，未找到明确标注该版本的专用说明。现有通用说明位于 `docs/zh-CN/self-host-models.md` 第 45、151 行和 `yansheng/router/README.md` 第 3–5 行。可用 API 与 Worker 均能访问的兼容端点和模型 ID，或在设置中选择已保存的模型连接，由管理员启用企业模型并选择基础路由模型。未核验旧版实际接入。
- 核对本机 PostgreSQL 工具位置时，一次 PowerShell 引号解析使文件匹配超出预定脚本，输出出现非目标路径及变量名。未见密钥或连接串值，随后改为限定路径。数据库连接及克隆沿用项目现有本机封装。

## 本次改动清单

| 文件                                                       | SHA-256                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| `yansheng/router/install.mjs`                              | `8ab0ccce67d419e04d7a0ed1a9761003138513b00e9d156beacce95448b78988` |
| `yansheng/governance/wave1/seeds/README.md`                | `dfb5a5fac580e3efbbe28820859ba772d30ac1f696abd98e3a8ebf6a2c290c61` |
| `yansheng/governance/wave1/seeds/seed.mjs`                 | `d06f5e59fc63628fe0dbf77800303abab714cee1ebdd71d5e60804f9baece4b8` |
| `yansheng/governance/wave1/seeds/verify.mjs`               | `ffa8a5bf9699486e0fc11a0741ae5ea93e8bace6a4c6e7e518dfbf93a3f7a95f` |
| `packages/adapters/src/tools/skill-tools.ts`               | `04f0bf4299cbf949e98994e1ec22a7bbb7117262d79873be831039588efea21f` |
| `packages/adapters/src/tools/torchling-skill-read.ts`      | `dbc919709ce5bbae8f81f79450be8ca6c1e73831f066f606a0f8d8d3e112738c` |
| `packages/adapters/src/tools/torchling-skill-read.test.ts` | `7405ab0f5c87eb0e200fc0245f253414cff476fbc07f677727a28b93d51529d8` |
