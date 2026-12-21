// Operator-only. No Sculta implementation, runtime imports or bundled executables.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

const release =
  "https://github.com/wrong-nebula/sculta/releases/download/v0.4.7/sculta-windows-x86_64.zip";
// Pinned from the release checksum file. The second digest covers only the MCP member.
const zipDigest = "e3219806d314595138a8cba5ab9cbee6c8dc3f2d212ceaa5bbff75808eb30eea";
const exeDigest = "564eae69786940f7d22071e941d12e887224cb040006b2754c3dccf8d2c8dae0";
const member = "sculta-mcp.exe";
const repo = realpathSync.native(resolve(import.meta.dirname, "../.."));
const limit = 8 * 1024 * 1024;
const notice =
  "Sculta GPL-3.0-or-later · 仅限外部独立 OS 子进程，经标准 stdio MCP 和 --root 通信。不得嵌入、链接或随应用分发二进制、源码或 WASM。";

function ensure(condition, message) {
  if (!condition) throw Error(message);
}
function verify(bytes, expected) {
  ensure(/^[a-f0-9]{64}$/i.test(expected ?? ""), "需要 64 位十六进制 --expected-sha256");
  const digest = createHash("sha256").update(bytes).digest("hex");
  ensure(digest === expected.toLowerCase(), "SHA-256 不匹配");
  return digest;
}
function contains(base, target) {
  const path = relative(base, target);
  return !isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`);
}
function safePath(path) {
  ensure(
    path && isAbsolute(path) && !path.split(/[\\/]/).includes("..") && !/[\r\n]/.test(path),
    "请指定无 .. 的绝对路径",
  );
  if (process.platform === "win32")
    ensure(/^[a-z]:[\\/]/i.test(path) && !path.slice(2).includes(":"), "请使用本地盘符绝对路径");
  const file = resolve(path);
  ensure(file !== parse(file).root, "不能使用磁盘根目录");
  for (let dir = file; dir !== dirname(dir); dir = dirname(dir)) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat)
      ensure(
        !stat.isSymbolicLink() && relative(realpathSync.native(dir), dir) === "",
        "不接受链接或重定向路径",
      );
  }
  return file;
}
function external(path) {
  const file = safePath(path);
  ensure(!contains(repo, file), "工具必须位于项目以外");
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    ensure(!existsSync(join(dir, ".git")), "不能将工具放入 Git 工作区");
  }
  return file;
}
function read(file) {
  const stat = lstatSync(file);
  ensure(stat.isFile() && stat.size > 0 && stat.size <= limit, "需要有效的普通文件");
  return readFileSync(file);
}
async function download() {
  const res = await fetch(release, { signal: AbortSignal.timeout(60000) });
  ensure(res.ok && res.url.startsWith("https://"), "官方版本下载失败");
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    ensure(size <= limit, "下载超限");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function install(file, archive) {
  ensure(process.platform === "win32" && process.arch === "x64", "仅支持 Windows x64");
  if (!existsSync(file)) {
    const zip = archive ? read(safePath(archive)) : await download();
    verify(zip, zipDigest);
    // Extract precisely one member to memory, never unpack a directory into the project.
    // biome-ignore lint/suspicious/noUndeclaredEnvVars: Standalone operator CLI outside the Turbo build. Avoid PATH lookup.
    const tar = join(process.env.SystemRoot, "System32", "tar.exe");
    const result = spawnSync(tar, ["-xOf", "-", member], {
      input: zip,
      maxBuffer: limit,
      windowsHide: true,
    });
    ensure(result.status === 0, "无法解包官方 MCP");
    verify(result.stdout, exeDigest);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(external(file), result.stdout, { flag: "wx" });
  }
  verify(read(external(file)), exeDigest);
}

async function main() {
  const string = { type: "string" },
    boolean = { type: "boolean" };
  const { values: args, tokens } = parseArgs({
    tokens: true,
    options: {
      install: boolean,
      archive: string,
      "tools-dir": string,
      "verify-binary": string,
      "expected-sha256": string,
      "print-mcp-config": boolean,
      root: string,
      help: boolean,
    },
  });
  ensure(tokens.length === Object.keys(args).length, "参数不可重复");
  if (args.help) {
    console.log(
      "node scripts/tools/sculta-mcp-setup.mjs [--install [--archive <zip>] [--tools-dir <dir>] | --verify-binary <path> --expected-sha256 <hex>] [--print-mcp-config --root <workspaceDir>]",
    );
    return;
  }
  const print = args["print-mcp-config"],
    binary = args["verify-binary"],
    expected = args["expected-sha256"];
  ensure(args.install || binary || print, "请指定操作，参见 --help");
  ensure(
    (!binary || (!args.install && !args["tools-dir"])) &&
      (!args.archive || args.install) &&
      (!expected || binary) &&
      (!args.root || print),
    "参数组合无效",
  );
  const file = external(
    binary ??
      join(
        safePath(args["tools-dir"] ?? join(homedir(), ".local", "share", "sculta", "v0.4.7")),
        member,
      ),
  );
  const root = print ? safePath(args.root) : undefined;
  if (print) {
    ensure(
      lstatSync(root).isDirectory() && !contains(root, file) && !contains(dirname(file), root),
      "工作空间必须是与工具分离的现有目录",
    );
    ensure(file.length <= 512 && root.length <= 2048, "路径超出 MCP 限制");
  }
  if (args.install) await install(file, args.archive);
  if (binary) verify(read(file), expected);
  const installed = existsSync(file);
  if (print) {
    if (installed) verify(read(file), exeDigest);
    if (!installed) console.error("未安装，输出停用模板。请先安装并重新生成配置。");
    console.log(
      JSON.stringify(
        {
          slug: "sculta-cad",
          name: "Sculta CAD",
          transport: "stdio",
          command: file,
          args: ["--root", root],
          env: {},
          defaultExposureMode: "catalog",
          enabled: installed,
        },
        null,
        2,
      ),
    );
  } else console.log(JSON.stringify({ file, sha256: binary ? expected.toLowerCase() : exeDigest }));
}
console.error(notice);
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
