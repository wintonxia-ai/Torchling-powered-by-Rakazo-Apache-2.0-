# Wave 1 B 本机验证记录

## 包边界修订与同版复验 · 2026-12-15

本轮结果以本节、[种子文件清单](SHA256SUMS)、[R13 文件清单](../round13/SHA256SUMS) 和 [303 项验收证据](../round13/final.json) 为准。[2026-12-14 两轮复验](verification-history-20261214.md) 单独保留此前的正文、构建体积和文件摘要。清单路径相对工作区，命令从 `dev` 运行。

本次重新验证运行时与原权限种子、内存打包、R13 和双跑。复核入口与克隆核销见[本轮记录](../freeze/database.json)。历史记录仅调整排版，摘要标注属于当时的原件，[原始文件可恢复](../freeze/README.md)。

### 导入与构建

上轮独立索引复现 `import-boundaries` 29/30，30 处跨包相对导入分布在读取模块 2、种子验证 9、ACL 16、预演 3。后两组分别由 A 和 C 修订。本工位在独占临时目录设置 `GIT_INDEX_FILE`、`GIT_OBJECT_DIRECTORY`，原对象库仅作备用读取，停用可选锁。用 `git read-tree HEAD` 建立私有索引，仅从该索引排除工作树中已经缺失的路径，再执行 `git -c core.longpaths=true add --intent-to-add -- .`。以 NUL 分隔的 `git ls-files --cached`、`--deleted` 和 `--others --exclude-standard` 核对覆盖。首次通过时 7,658 个 HEAD 路径减 18 个缺失路径，加 810 个未跟踪文件，共 8,450 项，遗漏和无效项均为 0。边界测试 30/30。未改根配置、白名单或共享索引。完整 `pnpm checks` 由 C 另行汇总。

生产读取仅静态导入本包生成资源。官方来源仍为 `yansheng/skills/catalog.v1.json` 和 `guide-releases.json`。生成脚本及单元测试逐项比对发布清单、正文与摘要，无需部署整套目录。API 和 adapters 的 `./test-torchling` 只供独立验证，使用 testkit 已声明的 workspace 依赖并按 ESM 加载。挂载 Hono 的测试走真实 API 路由。

两份成品均用项目 `serverBuildOptions` 和 esbuild 在内存构建。API、Worker 的资源输出贡献分别为 18,362 和 18,199 字节。两者均未包含测试入口、外部发布清单和完整目录。另将同一读取实现打成内存模块，验证授权缺记录、预览和拒绝路径。完整原文 9,721 字节，SHA-256 为 `d1cd64b50408c34346243a8f047ed88bff62f2a24bf21280d300f7f13ad3e000`。预览与工具经过统一封装后均为 10,759 字节，SHA-256 为 `bfa0388a67a443b500fb6532e62cc48f0de3f92fbf1f3aa8661672107893d2c1`。没有启动打包后的服务。

### 数据库与接口

| 专属 PG15 克隆 OID | 复验                     | 来源与销毁                                                                                                        |
| ------------------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| 1376897            | 运行时授权与种子         | 一致性快照 4,489,649 字节，SHA-256 `193918d8f0d5c14b70d5857387c6bcbc8af1c5c18c67016675431f79120bb30a`，已反查核销 |
| 1383616            | 原权限及迁移属主路由对照 | 一致性快照 4,489,649 字节，SHA-256 `4d96cd97967163b9c36f02c79648d5e88c0f25123f65e8ca50cac2a9b2db2196`，已反查核销 |
| 1370348            | R13 原授权与双跑修订授权 | 本机只读 PG 15.19，UTC，来源与属主核验通过，API 停止后反查核销                                                    |

三个克隆均验证全局路由 `0.1` 和指定企业指南 `torchling/skill-engineering` 首轮各插入 1、复跑各 0。路由规范化正文 SHA-256 为 `b5d33fcb7a11607a747302505d77f43317ca39448a3570e48bce020ec9cd9be8`。两次种子专项复验分别覆盖双连接并发仅插入 1、冲突回滚、自定义保留、合成旧版升级、空白正文、多企业和资格失效。两次均确认指南读写拒绝 SQLSTATE 42501、预览拒绝 403。自定义和同名未知来源的封装结果摘要分别为 `bdb8f1628be2f2980247468593ce0bfe51d091ef3c48d79bba03688a5d573a50` 和 `b4871fbb28ba631b10aa56137459e4964066740111f5d86c33d0bbf4676802dc`。共用同一已安装表的读取规则，缺表时仍保留 API 原有离线预览，工具仍需治理表。

R13 核对 57 个输入，包含 C 的 access、clone、environment、offline、quarantine、services 及 D 的组织新版本。独立回环 API 实际以 rakazo_app 登录合成账号 8 次。原授权 114 项、修订授权 189 项，修订组无异常。[逐行矩阵](../round13/MATRIX.md) 保留全部 41 行和历史差异。未运行消费者、Web 或模型，无外发。未登录任何历史会话。

### 复跑命令和门禁

```powershell
node --test --test-reporter=spec scripts/checks/import-boundaries.test.mjs
node yansheng/governance/wave1/seeds/guide-asset.mjs
node --import tsx yansheng/governance/wave1/seeds/verify.mjs --runtime
node --import tsx yansheng/governance/wave1/seeds/verify.mjs
node --import tsx yansheng/governance/wave1/seeds/verify-bundle.mjs
node yansheng/governance/wave1/round13/run.mjs
node yansheng/governance/wave1/round13/matrix.mjs
node_modules/.bin/tsrs.cmd --noEmit -p packages/adapters/tsconfig.json
node_modules/.bin/tsrs.cmd --noEmit -p apps/api/tsconfig.json
node --input-type=module -e "import {startVitest} from 'vitest/node'; const v=await startVitest('test',['packages/adapters/src/tools/torchling-skill-read.test.ts','apps/api/src/routes/company-workspace-policy.test.ts','packages/adapters/src/tools/skill-tools.test.ts','packages/adapters/src/models/torchling-router/router.test.ts'],{run:true,watch:false,config:false,cache:false,maxWorkers:2},{envDir:false}); await v.close()"
```

上轮两个项目类型检查通过，Vitest 4 文件 55 项通过。对 seeds、round13 的 16 个 mjs 逐个执行 `node --check`。Biome 检查 27 个文件，退出码 0，仅有 company-workspaces.ts 第 125 行原有的 useTemplate 信息。项目 folderCounts 验证 governance 顶层 40、seeds 6、round13 10、API routes 40，相关目录均符合限额。

---

### 本轮使用的文件 SHA-256 · 2026-12-15

下表包括生产文件、两包验证入口、发布资源、权威目录和验证脚本。记录文件自身的摘要见同目录 SHA256SUMS。

| 文件                                                       | SHA-256                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| `apps/api/package.json`                                    | `eef6572aaff3016df31d6b60c044d00562dc3124407bff6183041bb10d96906c` |
| `apps/api/src/torchling/torchling.test-support.ts`         | `bcfee4801c85997ed6c2706ec395e2fc0a1ef0c301da77618a995eec5a057675` |
| `packages/adapters/package.json`                           | `31518f55712e0961f5e54283a1f9c11577054715b755d3feaa7edfe34c131c59` |
| `packages/adapters/src/tools/torchling.test-support.ts`    | `b068066fe432fd98439a44927117c906a8610789ffdc2d47c0ffb9f50b6e2e3a` |
| `packages/adapters/src/tools/torchling-skill-guide.json`   | `b00101adf6160cc2237aa02f44f515d90699ccf1a8fc818b33b4a9eb05ac1cae` |
| `packages/adapters/src/tools/torchling-skill-read.ts`      | `9ddbb3c4e11bac3eec17399811ee9c3476774c84f9e95486b7f0c269b7d060d3` |
| `packages/adapters/src/tools/torchling-skill-read.test.ts` | `4566549e12c23bfb5c5b11dec1f39c98234ba582c97ae5c92251d5ed23db36c3` |
| `apps/api/src/routes/skills/skill-center.ts`               | `34a10c496fd8974af9f1661485be94ffc312b97f11bbc0c9b134a63d730e0e8a` |
| `packages/adapters/src/tools/skill-tools.ts`               | `682eb4067d6eb88fe4d1aff6c14c866a10165598d3239506af6b1a0a32b69703` |
| `packages/testkit/package.json`                            | `2924cd1df1e50c1ff13c352fd06ec00910943292d559c9cef11edf2d26fb4420` |
| `yansheng/skills/catalog.v1.json`                          | `cd2b624337ff572d75fe91c35eb8719d3c286081ef13b87c58ac31286896ff35` |
| `yansheng/router/install.mjs`                              | `8ab0ccce67d419e04d7a0ed1a9761003138513b00e9d156beacce95448b78988` |
| `yansheng/router/torchling-v0.1.mjs`                       | `b5d33fcb7a11607a747302505d77f43317ca39448a3570e48bce020ec9cd9be8` |
| `yansheng/governance/wave1/seeds/guide-asset.mjs`          | `65525753ab909618baacf77b74731a2a90613ea63887aeecf452b6744f52acd6` |
| `yansheng/governance/wave1/seeds/guide-checks.mjs`         | `741873d915e2954b7825d28064d520c03759a723a9b65ec4e28933e79954d6f0` |
| `yansheng/governance/wave1/seeds/guide-releases.json`      | `e5e6573de142051140c77aee5b82cd4607d2cdbc44cb7875eb2f90e8d19ae716` |
| `yansheng/governance/wave1/seeds/test-workspace.mjs`       | `4183bd18072b77757450c0910ae733d7d02f8bd4753e89848ebba9c16da32c75` |
| `yansheng/governance/wave1/seeds/seed.mjs`                 | `6dc152c61138136832830af91224b1222317a7bc0e879b233d9fb6a7cdebd258` |
| `yansheng/governance/wave1/seeds/verify-bundle.mjs`        | `abd32d91fd287ce30eacba9f79a168d49868ec9040fcf9ced17b6a615e31e368` |
| `yansheng/governance/wave1/seeds/verify.mjs`               | `87a056e736a20a8c8758c3183921ce2c0ef0d216432ed0a56c7799f305604511` |
| `yansheng/governance/wave1/seeds/README.md`                | `9813380a81a135599769847a135d1d1c505c0f2cac922a9066ae147bbcc4b5d5` |
| `yansheng/governance/wave1/acl/local.mjs`                  | `6ddbcf6be17f6f753f8c7ae5f9af36216f183887e0fcb96813c793f650369a3d` |
| `yansheng/governance/wave1/rehearsal/environment.cjs`      | `8fbef01a2eb642ca15f4b9edd40541fff8818ef5941d24fdb0994f4b7a590422` |
