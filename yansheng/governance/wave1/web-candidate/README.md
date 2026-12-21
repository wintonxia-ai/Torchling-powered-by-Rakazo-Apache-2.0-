# 炬灵 Wave 1 D 前端候选与成员治理核验

2026-12-15。前端仅交付候选，未写入 `dev/apps/web`、启动前端或使用共享索引。D3.07 已按授权在 API、DB 和独立迁移目录实现，仍需由统一集成流程部署。所有验证均在本机隔离进行。详见 [成员契约、迁移及复验](membership-review.md) 和 [逐文件与克隆证据](membership-verification.json)。

## 内容与限制

1. `01-workflows.patch` 包含 7 个目标。私人空间和 AI 组织可进入「版本与运行」，项目空间保留草稿限制。根据已保存修订发布，校验失败、冲突、未授权或未登录时拒绝误提交。切换前提示未保存修改。私人启动在同一面板按相同版本和业务任务重试时沿用启动号。组织端由本人独立在负责人会话确认，页面不自动发消息。
2. `02-ai-organizations.patch` 包含 6 个目标。创建支持 1 至 16 个成员、模板、名称和首位负责人，复制模板创建独立组织。原有管理入口可提议改纲领、从模板新增、加入同空间候选、调整可选岗位或提议移除。不会改名或删除组织。仅本人有管理权、存在负责人和成员修订时提供变更控件。任职读取失败、权限过期、目录缺项或重号时不提交。移除不会替换负责人。
3. 组织成员变化通过 `proposeMember` 及负责人私聊内的独立确认按钮办理。确认按钮仅在当前登录人、团队、负责人和私聊匹配时出现。提交到专用确认接口，使用独立 nonce，丢失回执可重试。过期不能确认，成功刷新待办、列表与岗位。旧岗位直写已禁止用于组织成员。数据库在确认事务中保留不可见的历史岗位，客户端不获取或猜测隐藏项。

4. 普通成员可从组织目录或 AI 组织模板进入「我的私人团队」`/w/org/private-teams`。企业树继续只读，私人入口没有企业设计、换任或纲领编辑操作。创建依据 `canCreatePrivateTeam`，成员变更按每个团队的 `canManageMembers` 判断。只读模式、能力缺失或回收时隐藏对应操作。默认团队仍要求本人兼管理员。普通成员仅可管理本人独占的非默认私人团队。

## 工作流确认时间

工作流发布、启动及绑定只接受 409 中与操作匹配的合法指令。当前 `packages/db/src/spaces/team-workflow-confirmation.ts` 返回摘要、负责人和指令，未返回绝对到期时间。候选不从挂载时刻开始倒计时，也不显示自造的有效期。实际到期由服务器以数据库时钟判断。当前响应无法让前端判断具体哪一刻过期，页面明确提示失效后重新申请。

当服务端提供带时区的 ISO `confirmation.expiresAt` 时，界面显示该绝对时间。重开面板沿用相同截止时间，到点隐藏指令、复制与跳转操作，提示收起并重新申请。标签页休眠和核实负责人期间也复核截止时间。格式错误时不接受该指令。授权、时钟偏差与实际生效均以服务端为准。工作流提交与成员确认分属不同接口。

- `workflow-drafts?publish=1` 只发布已保存、无本地修改和冲突的修订，发送 `{id,revision,definition}`，成功须匹配 `published:true` 和修订号。422 展示校验问题，普通 409 引导读取最新版或另存，无权限时禁止继续发布。
- `workflow-runs` 只有已授权协调者的版本可以启动，参数为 `{action:"start",id,draft,revision,businessTask?}`。私人启动须收到相同运行 ID。同一面板、版本和业务任务遇到回执不明时复用启动 ID。关闭面板或切换空间后请先核对运行记录。组织端确认号由服务器生成，重新申请可能产生另一条指令。
- 跳转工作流负责人前由 `spaces.list` 核对空间、`aiLeaderBotId` 和 Bot 姓名。收起只改变显示，聊天后刷新版本与运行核对结果。组织纲领仍需本人在负责人私聊发独立确认指令，成员专用按钮不处理纲领。

## 哈希与应用顺序

本轮在两个独立 PG15.19 克隆分别做全新安装和从上版组织 SQL 升级。每轮依次安装 A 的 01、03、04、05、06 及 D 的 `organization/01-members.sql`，两套均完整双跑。旧 SQL 的 SHA-256 为 `96d6eb44996653102611d1887fbb46390c2355050ce38e6e9e865f9610992702`，新版为 `6bee721bf0e5c4d52305ca317b81bcc1bfc29e95ffe277806b29d3703232a2b7`。普通成员在职且独占本人非默认团队时，实际创建、新增、调整、移除和加入同空间已有 Bot 全部通过，4 次确认留下 4 条审计、0 条聊天消息及 0 次模型运行。两套默认团队摘要保持不变。

[verification.json](verification.json) 列出 13 个目标文件的前后 SHA-256、25 个参照哈希与检查结果。空基线表示原文件不存在。保留当前工作区已有修改，按原始字节核对。此次仅在内存应用。未来获准集成时，在隔离副本先完成 [成员迁移](membership-review.md)，核对 API 和 DB 版本，再在副本的 `dev/` 根目录以默认 `-p1` 依次执行 01、02 的 `git apply --check` 和 `git apply`。每份均为完整补丁，勿叠加旧版。基线有变请先复核。

| 文件                         | SHA-256                                                            |
| ---------------------------- | ------------------------------------------------------------------ |
| 01-workflows.patch           | `1405d1b673f782bfcf3642812c5473838d0cc242cb79f7d91dda482aa2dd34a9` |
| 02-ai-organizations.patch    | `83e9595bb1d77238602b3f653763c39e31ef3ddb1e6938424cbc5416da572211` |
| verification.json            | `f92b8acca1a81eb554a01d5a3d74ae0f44e874f4872a8ed3e75ff9f124cbd634` |
| membership-review.md         | `2cf72ae8d0e825f00d5d04c7de3e69a0ad6e8e367d07b88904c34a7a6e6dc0ba` |
| membership-verification.json | `faae460d8a449f67985561306d2b0d29d04ba391e0dbf2bda0247093d9ff6a2e` |

## 实测与复验

本次重跑仅涉及后端与成员用例，补丁按当前基线在内存中重新核对。下方 Web 工具链结果来自原候选批次，未重跑浏览器或前端测试。原文和原始证据见[封存说明](../freeze/README.md)。

在本机指定工作区根目录执行下方 PowerShell，只进行补丁检查和离线复验。仓库根在其下的 `dev/`。Node 仅在内存构建目标文件，Vitest 关闭监听、缓存和仓库通用初始化，使用 jsdom 与仓库 Lingui 测试别名。源目录不生成测试文件。依赖版本与路径取自本地现有安装，不联网安装。

```powershell
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
$OutputEncoding=[System.Text.Encoding]::UTF8
$dir='yansheng/governance/wave1/web-candidate'
git apply --check --whitespace=error-all --directory=dev "dev/$dir/01-workflows.patch" "dev/$dir/02-ai-organizations.patch"
if ($LASTEXITCODE -ne 0) { throw 'patch preflight failed' }
Push-Location -LiteralPath dev
try {
  $doc=Get-Content -LiteralPath "$dir/README.md" -Raw -Encoding UTF8
  $code=[regex]::Match($doc,'(?ms)^\x60{3}javascript\r?\n(.*?)^\x60{3}\s*$').Groups[1].Value
  if (!$code) { throw 'missing verification text' }
  foreach ($mode in @('hash','biome','type','vitest')) {
    $code | node - $mode
    if ($LASTEXITCODE -ne 0) { throw "failed $mode" }
  }
} finally { Pop-Location }
```

- Git 2.56.0.windows.2 严格空白检查通过。零模糊应用，13/13 个目标命中内存覆盖并逐项核对字节。Biome 2.6.6 对虚拟文件的标准输入执行 `check --write`，输出与 13 个候选文件完全一致。最长 677 行。治理顶层未新增文件。
- TypeScript 6.0.3 以 Web 配置检查全部候选文件，语法和语义均为 0 错误。Node 24.24.0、Vitest 5.1.0、jsdom 下工作流 14/14，壳层 34/34，组织 23/23，共 71/71。首轮新入口测试误替换原有岗位读取模块，移除该测试替身后完整通过。工作流覆盖无截止时间、重开、精确到期、挂起和校验期间过期。组织覆盖只读树进入私人团队、逐团队授权、刷新后权限回收、隐藏岗位、不回落到直接覆盖、权限变化、同 nonce 重试、私聊身份及失效提案。
- 另用 `tsrs --noEmit` 核验 API 和 DB 两个完整项目。克隆内经真实登录验证创建、成员变更、岗位保留、并发和移除撤权。在线系统、浏览器截图、真实模型、完整 Web 构建和全仓规则均未验。该离线 UI 复验使用模拟网络和语义组件测试，未代替实际浏览器联调。

## 只读复验脚本

```javascript
const fs = require("node:fs"),
  path = require("node:path");
const hash = (bytes) => require("node:crypto").createHash("sha256").update(bytes).digest("hex");
const dir = "yansheng/governance/wave1/web-candidate";
const df = require("./node_modules/.pnpm/diff@7.0.0/node_modules/diff");
const normalize = (s) => path.resolve(s).replaceAll("\\", "/");
const files = new Map();
for (const patch of ["01-workflows", "02-ai-organizations"]) {
  const patchText = fs.readFileSync(dir + "/" + patch + ".patch", "utf8");
  for (const part of df.parsePatch(patchText)) {
    const file = part.newFileName.slice(2);
    if (
      !/^apps\/web\/src\/[\w./-]+\.tsx$/.test(file) ||
      file.includes("..") ||
      files.has(normalize(file))
    )
      throw Error("path");
    const creating = part.oldFileName === "/dev/null";
    if (creating === fs.existsSync(file)) throw Error("preimage " + file);
    const before = creating ? "" : fs.readFileSync(file, "utf8");
    const after = df.applyPatch(before, part, { fuzzFactor: 0 });
    if (typeof after !== "string") throw Error("apply " + file);
    files.set(normalize(file), after);
  }
}

const evidence = JSON.parse(fs.readFileSync(dir + "/verification.json", "utf8"));
const digest = (file) => (fs.existsSync(file) ? hash(fs.readFileSync(file)) : null);
for (const item of [...evidence.contracts, ...evidence.patches]) {
  if (digest(item.path) !== item.sha256) throw Error("changed input " + item.path);
}
for (const item of evidence.targets) {
  const candidate = files.get(normalize(item.path));
  if (digest(item.path) !== item.before || !candidate || hash(candidate) !== item.after)
    throw Error("mismatch " + item.path);
}
if (files.size !== evidence.targets.length) throw Error("unexpected path count");
console.log("SHA-256 OK", files.size, "targets", evidence.contracts.length, "references");
const mode = process.argv[2];
if (mode === "type") {
  const ts = require("./node_modules/.pnpm/typescript@6.0.3/node_modules/typescript");
  const read = ts.readConfigFile("apps/web/tsconfig.json", ts.sys.readFile);
  const config = ts.parseJsonConfigFileContent(read.config, ts.sys, path.resolve("apps/web"));
  const options = { ...config.options, noEmit: true, incremental: false };
  const host = ts.createCompilerHost(options);
  const exists = host.fileExists,
    readFile = host.readFile;
  host.fileExists = (file) => files.has(normalize(file)) || exists(file);
  host.readFile = (file) => files.get(normalize(file)) ?? readFile(file);
  const program = ts.createProgram(
    [...files.keys(), ...config.fileNames.filter((f) => f.endsWith(".d.ts"))],
    options,
    host,
  );
  const errors = [];
  for (const [file, body] of files) {
    const src = program.getSourceFile(file);
    if (!src || src.text !== body) throw Error("overlay missing " + file);
    for (const item of [
      ...program.getSyntacticDiagnostics(src),
      ...program.getSemanticDiagnostics(src),
    ]) {
      const loc = src.getLineAndCharacterOfPosition(item.start ?? 0);
      errors.push([
        path.basename(file),
        loc.line + 1,
        item.code,
        ts.flattenDiagnosticMessageText(item.messageText, " ").slice(0, 350),
      ]);
    }
  }
  console.log(JSON.stringify({ ts: ts.version, files: files.size, errors }));
  if (errors.length) process.exitCode = 1;
} else if (mode === "biome") {
  const cp = require("node:child_process");
  const biome =
    "node_modules/.pnpm/@biomejs+cli-win32-x64@2.6.6/node_modules/@biomejs/cli-win32-x64/biome.exe";
  for (const [file, input] of files) {
    const rel = path.relative(".", file).replaceAll("\\", "/");
    const check = cp.spawnSync(
      biome,
      [
        "check",
        "--write",
        "--vcs-enabled=false",
        "--stdin-file-path=apps/web/src/pages/workflows/__memory__" +
          (rel.endsWith(".test.tsx") ? ".test" : "") +
          ".tsx",
      ],
      { input, encoding: "utf8", windowsHide: true },
    );
    console.log(
      rel,
      hash(input),
      input.split("\n").length - 1,
      check.status,
      check.stdout === input,
      check.stderr.slice(0, 350),
    );
    if (check.status !== 0 || check.stdout !== input) process.exitCode = 1;
  }
} else if (mode === "vitest") {
  const loaded = new Set();
  const tests = [...files.keys()].filter((file) => file.endsWith(".test.tsx"));
  const plugin = {
    name: "memory-candidate",
    enforce: "pre",
    resolveId(request, from) {
      const name = request.split("?")[0];
      if (!path.isAbsolute(name) && (!from || !name.startsWith("."))) return;
      const resolved = normalize(
        name.startsWith("/apps/")
          ? "." + name
          : path.isAbsolute(name)
            ? name
            : path.resolve(path.dirname(from), name),
      );
      for (const test of [resolved, resolved + ".tsx", resolved.replace(/\.js$/, ".tsx")])
        if (files.has(test)) return test;
    },
    load(id) {
      const file = normalize(id.split("?")[0]);
      if (files.has(file)) {
        loaded.add(file);
        return files.get(file);
      }
    },
  };
  (async () => {
    const { createVitest } = await import("vitest/node");
    const ctx = await createVitest(
      {
        config: false,
        watch: false,
        run: true,
        api: false,
        environment: "jsdom",
        cache: false,
        fsModuleCache: false,
        silent: "passed-only",
        maxWorkers: 1,
        pool: "threads",
        isolate: true,
        restoreMocks: true,
        unstubGlobals: true,
        unstubEnvs: true,
        include: tests,
        testTimeout: 20000,
        hookTimeout: 20000,
        reporters: ["default"],
      },
      {
        configFile: false,
        envDir: false,
        server: { hmr: false, watch: null, middlewareMode: true },
        cacheDir: path.resolve(dir, ".verification-cache"),
        plugins: [plugin],
        resolve: {
          alias: {
            "@lingui/core/macro": normalize("packages/testkit/src/lingui-core-macro.ts"),
            "@lingui/react/macro": normalize("packages/testkit/src/lingui-react-macro.ts"),
          },
        },
      },
    );
    try {
      await ctx.standalone();
      const project = ctx.getRootProject();
      const result = await ctx.runTestSpecifications(
        tests.map((file) => project.createSpecification(file)),
      );
      const unloaded = [...files.keys()].filter((f) => !loaded.has(f)).map((f) => path.basename(f));
      console.log("overlay loaded", loaded.size, "of", files.size, "missing", unloaded);
      const report = result.testModules.map((m) => ({
        file: path.basename(m.moduleId),
        state: m.state(),
        count: [...m.children.allTests()].length,
      }));
      console.log("report", JSON.stringify(report));
      if (
        unloaded.length ||
        report.length !== tests.length ||
        report.some((m) => m.state !== "passed" || m.count === 0) ||
        result.unhandledErrors?.length
      )
        process.exitCode = 1;
    } finally {
      await ctx.close();
    }
  })().catch((err) => {
    console.error(err.stack);
    process.exitCode = 1;
  });
} else if (mode !== "hash") throw Error("Expected hash, type, biome or vitest");
```
