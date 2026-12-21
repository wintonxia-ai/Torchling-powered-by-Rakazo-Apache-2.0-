# Wave 1 B · 内置路由与技能指南

## C 集成顺序

1. 在已核验来源的本机 PG15 独占快照克隆上完成 A 的队列、权限与隔离步骤。需要已有的 `company_workspaces`、`router_versions` 和 `skill_center_guides`。种子仅写数据，不重放整套 DDL，不改角色、许可或模型配置，不启动服务。
2. 从工作区运行 `node dev/yansheng/governance/wave1/seeds/seed.mjs <克隆库名>`，复用 A 的本机连接与目标核验。集成脚本也可用迁移属主 `tlowner` 的独占连接，在外层事务之外调用以下入口。示例工作目录为 `dev`，`target` 是调用者先前建库时记录的克隆名，不能从当前连接反推。单企业可省略第三个参数，传入组织时必须是已登记的目标组织。

```js
const { seedWave1Builtins } = await import("./yansheng/governance/wave1/seeds/seed.mjs");
const result = await seedWave1Builtins(client, target, org);
console.log(result);
```

3. 在同一克隆上用相同参数复跑。两次均须核验正文和摘要，第二次 `routerInserted`、`guideInserted` 均须为 0。出现同键异文则整笔回滚。先核查冲突，勿删改自定义记录。
4. 另开 `rakazo_app` 连接验证运行时读取。仅在本企业有效私人工作台以本人 Bot 调用 `skill_read`，参数为 `{ name: "torchling/skill-engineering" }`。不要将属主连接交给运行时。验证结束后关闭自己的连接，销毁并复核自己的克隆。

## 内置来源

- 全局路由 1 条，`org=''`、`version='0.1'`，使用 `yansheng/router/torchling-v0.1.mjs` 的 LF 规范化原文。
- 指定企业指南 1 条，使用 `yansheng/skills/catalog.v1.json` 的完整 `guide` 和 `guideDigest`，与 `import-catalog.mjs` 一致。保留企业自定义指南的读取优先级。不导入或激活技能包。

## 官方指南升级

`guide-releases.json` 按发布顺序登记审核通过的官方正文 SHA-256，末项为当前版本。发布新正文时保留历史摘要、追加新摘要，同步更新目录快照。然后从 `dev` 运行下列命令。第一条只在发布时执行，第二条只核验，不写入。

```powershell
node yansheng/governance/wave1/seeds/guide-asset.mjs --write
node yansheng/governance/wave1/seeds/guide-asset.mjs
```

生成的 `packages/adapters/src/tools/torchling-skill-guide.json` 只包含标题、审核摘要序列和完整正文。它随包发布，由 API 和工具共用同一读取函数。仅通过生成脚本更新该资源。种子只使用原规范目录和发布清单，安装无需加载测试包。包内一致性测试、克隆复验和打包检查均校对生成资源与规范来源。接口字段和表结构不变。

API 预览与 `skill_read` 共用同一选取规则。首先按企业过滤并排除空白正文。仅当标题完全匹配、摘要在发布清单中、正文的 UTF-8 摘要与记录吻合时，才认定为已知官方内容。自定义和来源不明的记录保留原顺序，按导入时间降序、摘要升序优先取用。其余情况取当前官方记录。缺少当前记录时从发布包读取已核验的完整正文。旧官方记录不会因时间较新而重新生效。

种子仅插入缺少的记录，保留实际导入时间，既有行不回填、不覆盖、不删除。若同一正文已用其他摘要存放或同键异文，整笔回滚，需由维护者核对来源。防止旧服务按时间选中新增的默认内容，集成时应先确保 API 和 Worker 都已使用本次读取代码，再升级种子。

## 独立复验

在 `dev` 下运行 `node --import tsx yansheng/governance/wave1/seeds/verify.mjs --runtime`。该检查通过 A 的 `withClone` 自建并销毁一次性 PG15 克隆，只接受快照中两张目标表均为空的基线。检查会在克隆中模拟冲突和并发写入，不接收外部库名。省略 `--runtime` 时跳过队列迁移与运行时授权，以迁移属主复核路由。两种模式均以独立应用身份验证指南。

工具先确认有效企业成员、本人空间与可用 Bot。已建表但缺少 SELECT 权限时，工具向上抛出数据库错误，API 拒绝读取。尚未安装指南表的旧环境仅保留 API 原有离线预览。复验使用应用角色、实际 Prisma 租户上下文和进程内 Hono 请求，不启动服务，不发起模型请求。

从 `dev` 运行 `node --import tsx yansheng/governance/wave1/seeds/verify-bundle.mjs`，在内存构建 API 与 Worker，核对两份成品都包含包内指南，且没有测试入口、原始完整目录或外部发布清单。另将同一个读取模块单独打包，运行预览、授权兜底和无权拒绝测试。详细结果见 [复验记录](verification.md) 与 [逐文件 SHA-256](SHA256SUMS)。

验证环境使用 testkit 正式声明的 adapters、db 依赖和 api 开发依赖。验证脚本仅从公开包名或 `./test-torchling` 子路径解析 ESM，保持同一租户上下文。Hono 取自 API 自己声明的依赖。测试子路径只连接包内既有实现，生产入口不引用它们。
