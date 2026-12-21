# Wave 1 复核与原件恢复

2026-12-15。交付范围见[验收索引](../ACCEPTANCE.md)与[总清单](../SHA256SUMS)。[数据库记录](database.json) 列出 A、B 的独立克隆、命令、快照和清理结果。finalAudit 含 A 至 D 全部 14 个克隆 OID，逐库销毁后再次只读反查，残留 0。没有对源库写入、连接在线服务、消费历史任务、调用外部模型或应用前端补丁。

## 原件和查阅副本

格式化前先核对上轮总表 150 项，独占创建 [pre-biome.zip](pre-biome.zip)。37 个原件共 1204173 字节，ZIP 230259 字节，包含改动前的源码、文档、JSON、相关组清单、总审计和总清单。写入后检查 CRC、逐项复原 SHA-256 和原始字节，37 项均一致。旧清单还引用在下述第二个归档中保留的两个原始脚本以及未改动的工作区文件。原始摘要在下方恢复命令中固定。

17 份排版文件包含 8 份 JSON 和 9 份 Markdown。格式化后、替换实跑结果前，8 份 JSON 解析后都与原件深度相等。R13 中间样本、previous-1070411 下的历史报告和矩阵、种子历史说明等为查阅副本。原文件及其旧摘要以 ZIP 为准。另有[上轮单独归档](../rehearsal/previous-06/RECOVERY.md)，原件和恢复说明均保留。R13、D 成员、五级及两份用量回执均已独立重跑。

首次完整门禁 221/223，发现路由文件排版后 1149 行超限、草稿处理存在手写重试。修复前另建 [first-pass.zip](first-pass.zip)，含 22 项及对应的 SHA256SUMS。该批的 14 个克隆已经核销，归档内保留旧回执、检查记录和脚本。初次运行与最终运行共用的输入按各批次清单核对。最终版本另建 14 个克隆重验。

从 dev 目录执行只读复算。复原结果位于内存字典 `restored`，不覆盖工作区。需要落盘时，使用独立空目录解压，保留 `dev/` 路径，按旧表复核后使用。

```powershell
@'
from pathlib import Path
from zipfile import ZipFile
from hashlib import sha256
digest = lambda data: sha256(data).hexdigest()
p = Path("yansheng/governance/wave1/freeze/pre-biome.zip")
assert digest(p.read_bytes()) == "bc1df9ba6612601389c2f60478a3f83945ab86de69fc5ff406767ed84e9a666f"
with ZipFile(p) as z:
    assert z.testzip() is None and len(z.namelist()) == len(set(z.namelist())) == 37
    restored = {name: z.read(name) for name in z.namelist()}
manifest = "dev/yansheng/governance/wave1/SHA256SUMS"
assert digest(restored[manifest]) == "31702674e562030ba9a66853ffee08dcc0f7951a2de55c357f7d17e3bef5893d"
table = {name: h for h, name in (line.split("  ") for line in restored[manifest].decode().splitlines())}
assert len(table) == 150 and set(restored) - {manifest} <= table.keys()
extra = p.with_name("first-pass.zip")
assert digest(extra.read_bytes()) == "0d7568b58a18bec820b28726a1964b42d9724871656ab037f61d72964e210db8"
with ZipFile(extra) as z:
    assert z.testzip() is None and len(z.namelist()) == len(set(z.namelist())) == 23
    first_pass = {name: z.read(name) for name in z.namelist()}
for line in first_pass["SHA256SUMS"].decode().splitlines():
    h, name = line.split("  ")
    assert digest(first_pass[name]) == h
    if name not in restored and h == table.get(name):
        restored[name] = first_pass[name]
for name, expected in table.items():
    assert name.startswith("dev/") and ".." not in name.split("/")
    data = restored[name] if name in restored else Path(name[4:]).read_bytes()
    assert digest(data) == expected, name
print("Restored", len(restored), "verified", len(table))
'@ | python -I -B -X utf8 -
if ($LASTEXITCODE) { throw 'recovery' }
```

## 实跑范围

1. PG 工具使用 `windowsEnvironment(process.env)` 读取受校验的 SystemRoot。ACL 需同时保留 `rehearsal/environment.cjs`。首次四个 adapters 文件按项目 Biome 整理格式和导入。以 esbuild 编译前后，规范化导入集合及去除导入的执行正文相同。成员文档内嵌程序也先核对再更新受测指纹，文档中的提取表达式随 Markdown 围栏修正。
2. 后续将岗位上下文、模型授权、计划匹配与协作分支提取至同包 turn-routing.ts。route.ts 降为 962 行。草稿编写使用 @rakazo/core 的 retry，首次校验失败时补一次，无延时。只有草稿格式或校验错误触发修复，模型调用或计量异常按原错误退出。新增两项回归覆盖服务异常与不完整流。相关路由输入在两套回执中重新锁定。
3. [ACL](../acl/REPORT.md) 跑四个权限及历史兼容克隆、整批 CLI 和合成第十三条。合成批次应用及复跑变动 13、0，恢复及复跑变动 13、0。切换工具仅允许已核实的本机独占 PG15 快照克隆。禁止源库、维护库、线上、共用库及其他非克隆目标。工具校验不能替代对来源与独占权的确认。
4. [种子](../seeds/verification.md) 跑原权限和修订权限两个克隆及内存打包。[R13](../round13/README.md) 另跑一库，41 行、303 项。重跑 [D 新装和升级](../web-candidate/membership-review.md) 两个克隆，39 项输入和程序摘要匹配，分别验证 84 和 86 个 HTTP 断言。候选只核对两份补丁的 13 个目标摘要，未运行 Web。
5. [五级与用量](../rehearsal/REPORT.md) 三库各自完整双跑，采用固定 12 条隔离路径。三份新回执的 52 项输入一致，含新增的协作模块。参见[安装次序和命令](../ACCEPTANCE.md)。先刷新各组报告和现行清单，再复算逐组审计和总清单。

## 统一门禁

在 dev 同时检查 wave1 外本波修改的 38 项及整个 wave1。另两份未修改的种子来源按字节核对。首次共有 21 个排版错误、2 个导入顺序错误、4 个类型导入错误和 1 个环境变量警告。复查 136 个文件，0 错误、0 警告，191 条信息提示。未改门禁、配置、白名单或忽略项。Node 5 项、关联 Vitest 21 文件 180 项、API、Worker、DB、adapters 四包类型检查通过。独立索引及测试命令见 [C 门禁](../rehearsal/gates.md)。

```powershell
$w = 'yansheng/governance/wave1'
$files = Get-Content -LiteralPath "$w/SHA256SUMS" -Encoding UTF8 |
  ForEach-Object { ($_ -split '  dev/')[1] } |
  Where-Object { $_ -and -not $_.StartsWith("$w/") -and $_ -notin @('yansheng/router/torchling-v0.1.mjs','yansheng/skills/catalog.v1.json') }
if ($files.Count -ne 38) { throw 'file scope' }
pnpm exec biome check --error-on-warnings --reporter=summary @files $w
if ($LASTEXITCODE) { throw 'Biome' }
```

对整个 wave1 另跑 `pnpm exec biome lint --only=suspicious/noUndeclaredEnvVars --error-on-warnings --reporter=summary $w`，98 文件退出 0。作为附加诊断，在同一命令末尾传入 `@files $w` 强制单独选择这一规则时，三个 TypeScript 文件出现 19 条警告。分别为 apps/worker/src/index.ts 的 17 条、packages/db/src/spaces/private-ai-organizations.ts 与 packages/adapters/src/models/torchling-router/route.ts 各 1 条。用独立索引环境读取 HEAD 后逐文件核对 `process.env` 属性访问，名称及重复次数均与原版一致，分别共 22、1、1 处。未变更这些已有读取或项目规则。三个文件按项目完整规则分别执行 `check --error-on-warnings` 均通过，完整 136 文件联合执行也通过。

独立索引从 HEAD 创建，纳入所有未忽略的工作区路径，再核对磁盘、索引与 git ls-files。全仓 `pnpm checks` 包含 import-boundaries、folder-size 和 34 条机械规则，数量与退出码见[总索引](../ACCEPTANCE.md)。
