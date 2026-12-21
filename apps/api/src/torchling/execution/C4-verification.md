# 炬灵 3.0 C4 派发前复核与锁路复验

2026-12-14，上海时间。按 [Cursor 独立审查 14](../../../../../../acceptance/14-C4派发前重核与工程执行锁路契约独立审查.md) 复现并复验 A04-5、A07-1，回归 A07-2 和待核占用。夏总 K2 保持关闭。真实任务派发 0 次。

## 修前与修后实测

修前 13 个文件的行数和 SHA-256 与送审版一致。先只向原队列测试加入 30 个用例，原实现 14 项通过、16 项失败。修复后同组 30/30 通过。另补 7 个定向用例和 1 个跨队列回执及澄清用例。以下数量按实际返回的离线任务统计，并与各消费者的 `dispatchedCount` 核对。时间从登记后的 `dequeue` 开始。

| 检查                         | 实测结果                                                                                                                                                               |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 主授权到期 101，宿主到期 300 | 本机、远程各用 100/100/101，出队各从 1 降为 0。100/100/100 各保持 1，100/101 各保持 0                                                                                  |
| 主授权到期 101，宿主到期 120 | 100/100/101 各复跑 10 次，本机从 10/10 降为 0/10，远程从 10/10 降为 0/10                                                                                               |
| 父子分别到期                 | 100/100/100/101/101 子授权到期，100/100/100/100/101 父授权或子授权分别到期。三种场景两条路径均从 1 降为 0                                                              |
| 宿主到期、失活和有效正例     | 宿主到期 101 时交付 0 个。认证中失活、最后取时主授权或子授权或宿主撤销均为 0。三者到期均为 102，交付时刻 101，两路各 1 个                                              |
| 双实例首次争抢               | 本机先、远程先、同路不同请求三组各从 2 降为 1，落败方均为 `ROUTE_OCCUPIED`。同路同请求重放指向同一尝试，两个消费者都完成认证，合计从 2 降为 1                          |
| 隔离与待核                   | 同一工作单号分属原租户、另一组织、另一空间时分别成功，共 3 条不同路径记录。跨租户尝试及同租户换人均被拒绝。跨队列冻结后在途子任务和主任务共交付 0 个，新队列也不能换路 |
| 机械门禁与类型检查           | 13 件，34 条 ratchet 规则中 15 条适用，命中 0。36 处相对引用均在 apps/api 包内。所有文件不超过 1000 行。TypeScript 7.0.2 检查 10 个 TS 入口，退出 0                    |
| Biome 2.6.6                  | 原目录级检查因验证文档两张表格退出 1。排版修正后整个 execution 目录共检查 11 件，含 Markdown，退出 0                                                                   |
| Vitest 5.1.0 第一轮          | 11:40:47 开始，4 文件，138/138 通过，5.68 秒，退出 0                                                                                                                   |
| Vitest 5.1.0 第二轮          | 11:40:53 开始，另起进程，4 文件，138/138 通过，5.40 秒，退出 0                                                                                                         |

## 交付点与实际覆盖

- `ExecutionQueue.dequeue` 在异步宿主认证返回后复核原绑定。在交付点读取一次时钟，用同一个值同步重读当前主授权、适用的子授权，并核对宿主开关和证明。任一授权已撤销、失活、到期或不再匹配即拒绝，等于到期值也拒绝。其间复核验收人和标准摘要，直到共享存储确认尝试未消费并登记交付都没有异步等待。
- 默认队列共享同一模块实例内的内存 `ExecutionStore`。显式注入同一存储也共享状态。组织与空间共同确定租户，工作单号确定唯一占位。创建人单独校验，换操作者或读取器不会多开一路。首派在共享记录上同步查重和插入，出队同步核对路径、尝试、待核状态并登记一次消费。队列本地计数只统计该队列交出的任务。独立模拟环境使用各自的新存储。
- 子分配沿用主路径、代次、fence 与授权范围。待核保留原占位。T27 证据和 T28 问题在同一租户的共享存储内去重。本机只接受 runId、sessionId，远程只接受 gatewayTaskId。回执绑定工作单、尝试和来源，答复另核对问题、分配、回执、原会话访问和运行标识。跨实例重放仍只允许结算一次。
- 仅在 test 且显式隔离时构造离线队列，正例用合成授权与验真结果。真实服务 `recordExecution` 仍只做锁内预检，`orcaLocalHost`、`remoteGatewayHost` 默认关闭，无可信宿主则回滚，未增加直连或申请入口。界面与其他模块未改，未核验既有旧入口的运行时状态。
- **未验证**。独立存储、不同模块副本、工作线程、跨进程与重启之间没有共享保证。未连接数据库或调用真实宿主。治理 SQL、回滚探针均未改、未运行，测试只做文本断言及模拟连接。全新与升级迁移双跑、实际 RLS 和权限、双连接竞争及锁等待撤权仍待授权隔离库验证。持久化出队、真实 T17 子分配、T24 和远程资源授权接线、独立 T27 验真、T28 持久化和 T29 切换未接入，A07-4 依赖未满足。
- 本轮仅改动本目录的 `queue.ts`、`queue.test.ts` 及本报告。未写 G1/G2 冻结文件，未跑全仓门禁，未提交或推送。

## 离线复跑

在工作区根目录的新 PowerShell 进程中执行，使用本地已安装工具。测试只发现 execution 目录，关闭项目配置、环境文件、结果缓存和模块缓存。命令不执行 SQL。

```powershell
Set-Location dev; $p='apps/api/src/torchling/execution'; $env:TEMP=$env:TMP=(Resolve-Path -LiteralPath $p).Path; $env:NODE_DISABLE_COMPILE_CACHE='1'; $env:TSX_DISABLE_CACHE='1'; $env:npm_config_offline='true'; $env:DATABASE_URL=$null; $env:REALTIME_DATABASE_URL=$null;
node --input-type=module -e "import {loadRules,scan} from './scripts/checks/ratchets.mjs'; import {globSync,readFileSync,statSync} from 'node:fs'; import {sep,posix} from 'node:path'; const f=globSync(['$p/**/*','yansheng/governance/torchling-execution*.sql']).filter(x=>statSync(x).isFile()).map(x=>x.split(sep).join('/')); const r=await loadRules(), bad=[...scan(r,f)].filter(([,v])=>v.size); let n=0; for(const x of f){const s=readFileSync(x,'utf8'); if(s.trimEnd().split('\n').length>1000)throw Error(x); if(!x.endsWith('.ts'))continue; for(const m of s.matchAll(/\b(?:from|import|require)\s*(?:\(\s*)?[\x22\x27](\.[^\x22\x27]+)[\x22\x27]/g)){n++;if(!posix.join(posix.dirname(x),m[1]).startsWith('apps/api/'))throw Error(x+' '+m[1])} if(/setTimeout\s*\(|AbortSignal\.timeout\s*\(|\.catch\s*\(/.test(s))throw Error(x)} console.log({files:f.length,rules:r.length,applicable:r.filter(x=>f.some(y=>x.matches(y))).length,relative:n,bad});if(bad.length||!n)process.exitCode=1"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$files=Get-ChildItem -Path "$p/*.ts" -File | ForEach-Object { $_.FullName }; node node_modules/typescript/bin/tsc --ignoreConfig --noEmit --incremental false --pretty false --target ES2023 --lib ES2023 --types node --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop --verbatimModuleSyntax --isolatedModules --noUncheckedIndexedAccess --noImplicitOverride --resolveJsonModule --forceConsistentCasingInFileNames --customConditions development --jsx react-jsx $files
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node node_modules/@biomejs/biome/bin/biome check $p
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
foreach ($round in 1,2) {
  node --input-type=module -e "import {startVitest} from 'vitest/node'; await startVitest('test',[],{root:'$p',config:false,watch:false,run:true,cache:false,fsModuleCache:false,unstubEnvs:true,restoreMocks:true,maxWorkers:2},{configFile:false,envDir:false,cacheDir:'.vite',optimizeDeps:{noDiscovery:true}})"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
$list = Get-ChildItem -File -Path "$p/*","yansheng/governance/torchling-execution*.sql" | Sort-Object FullName; $list | ForEach-Object { [pscustomobject]@{path=("dev/"+$_.FullName.Substring((Get-Location).Path.Length+1).Replace('\','/')); lines=[System.IO.File]::ReadAllLines($_.FullName).Length; hash=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash} } | ConvertTo-Json -Compress
```

如需单独复跑原 30 项或扩展后的 37 项，在上述同一 PowerShell 进程内依次运行以下命令。两条命令均对当前代码执行。

```powershell
node --input-type=module -e "import {startVitest} from 'vitest/node'; await startVitest('test',['queue.test.ts'],{root:'$p',config:false,watch:false,run:true,cache:false,fsModuleCache:false,unstubEnvs:true,restoreMocks:true,maxWorkers:2,testNamePattern:/^(?!.*(shares the default backend|effective exactly)).*(final handoff|shared storage)/},{configFile:false,envDir:false,cacheDir:'.vite',optimizeDeps:{noDiscovery:true}})"
node --input-type=module -e "import {startVitest} from 'vitest/node'; await startVitest('test',['queue.test.ts'],{root:'$p',config:false,watch:false,run:true,cache:false,fsModuleCache:false,unstubEnvs:true,restoreMocks:true,maxWorkers:2,testNamePattern:/final handoff|shared storage/},{configFile:false,envDir:false,cacheDir:'.vite',optimizeDeps:{noDiscovery:true}})"
```

## 本轮文件核对

路径相对工作区根目录。按原始字节计算 SHA-256，用 ReadAllLines 计行。报告自身的行数和摘要见交付消息。

| 路径                                                       | 本轮状态 | 行数 | SHA-256                                                            |
| ---------------------------------------------------------- | -------- | ---: | ------------------------------------------------------------------ |
| `dev/apps/api/src/torchling/execution/dispatch.ts`         | 原样复核 |  173 | `93E7808A46D6E266343E42D34D9B50F4C3D86C19542094BC02423DCF72D231E9` |
| `dev/apps/api/src/torchling/execution/evidence.ts`         | 原样复核 |  160 | `FBF9F534D2787E58339C29BF861C617854D475093FE952C4A2B9546DED612A58` |
| `dev/apps/api/src/torchling/execution/execution.probe.sql` | 原样复核 |  140 | `FBAC021FB4B8829F81FF967C4AE0060CEC2B58B7B00E82FEF848118C9D884B68` |
| `dev/apps/api/src/torchling/execution/execution.test.ts`   | 原样复核 |  303 | `54D1972D76C3C16FEA20812CCE281018B86A08ED152B37C349D3AE3FCB9BB73E` |
| `dev/apps/api/src/torchling/execution/index.ts`            | 原样复核 |  115 | `B31F384004279879F16DCFDF62843A11EC36EFBC9883F6620F223FB46CD047DA` |
| `dev/apps/api/src/torchling/execution/migration.test.ts`   | 原样复核 |  113 | `59EB7010683209FF3772D5BCE976E0ACF189CC118BE568BC8EE6AFA6B2DBE910` |
| `dev/apps/api/src/torchling/execution/model.ts`            | 原样复核 |  159 | `59D93DAEDE3811A2D2A96F54A08F2F4534034023CD322C547750601021B3FA65` |
| `dev/apps/api/src/torchling/execution/queue.test.ts`       | 修改     |  761 | `963E898A44B2986C1C6C7EF608028E7B689EC3CF9BB0590888632B93D5F73D42` |
| `dev/apps/api/src/torchling/execution/queue.ts`            | 修改     |  344 | `DB391441431DA8AA07F7C4999A8D8AF87DC41D17E89FE66BE012B799B8C59D55` |
| `dev/apps/api/src/torchling/execution/receipt.test.ts`     | 原样复核 |  202 | `6A7F5DD8021D9FD2C4888140FB459E076634F88A4DDEB530AC91DA8A69E15053` |
| `dev/apps/api/src/torchling/execution/receipt.ts`          | 原样复核 |  166 | `77B66417C3F0FAAACD68F933918E2828C4884B8197E1E16FBD07C7BD8848EF24` |
| `dev/yansheng/governance/torchling-execution.sql`          | 原样复核 |  381 | `F4B05C38FA087ADE3DE8AC4BF44B6F199B20FB428DDA0385FB12A1D0E0B2BFE3` |
