import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { build } from "esbuild";

const { SystemRoot } = process.env;
const root = resolve(import.meta.dirname, "../../..");
const runtime = join(root, "packages/local-runtime");
const target = resolve(process.argv[2] ?? "release");
const version = JSON.parse(readFileSync(join(runtime, "package.json"), "utf8")).version;
assert.equal(version, "3.0.9");
assert.equal(process.platform, "win32");
assert.equal(process.arch, "x64");
assert.equal(process.versions.node, "24.24.0");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
function host() {
  const temp = mkdtempSync(join(tmpdir(), "tl-build-"));
  try {
    const source = readFileSync(join(runtime, "src/platform/win32/JobHost.cs"), "utf8")
      .replaceAll("\r\n", "\n")
      .replace('||args[1]=="tree"', "")
      .replace(
        "class JobHost {",
        '[assembly:System.Reflection.AssemblyVersion("3.0.9.0")]\nclass JobHost {',
      );
    assert(!source.includes('"tree"'));
    writeFileSync(join(temp, "JobHost.cs"), source);
    execFileSync(
      join(SystemRoot, "Microsoft.NET/Framework64/v4.0.30319/csc.exe"),
      [
        "/nologo",
        "/target:exe",
        "/platform:x64",
        "/optimize+",
        "/debug-",
        "/out:JobHost.exe",
        "JobHost.cs",
      ],
      { cwd: temp, windowsHide: true },
    );
    const pe = readFileSync(join(temp, "JobHost.exe"));
    // Normalize the two nondeterministic fields emitted by Framework csc
    // before computing the digest pinned by the launcher. This PE is unsigned.
    const start = pe.readUInt32LE(60);
    assert.equal(pe.readUInt32LE(start), 0x4550);
    assert.equal(pe.readUInt16LE(start + 4), 0x8664);
    pe.writeUInt32LE(0, start + 8);
    const meta = pe.indexOf("BSJB"),
      stream = pe.indexOf("#GUID\0", meta);
    assert(meta > 0 && stream > meta && pe.readUInt32LE(stream - 4) === 16);
    const guid = meta + pe.readUInt32LE(stream - 8);
    assert(guid + 16 < pe.length && guid > stream);
    pe.fill(0, guid, guid + 16);
    Buffer.from(sha(pe), "hex").copy(pe, guid, 0, 16);
    return pe;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
const job = host();
const digest = sha(job);
const result = await build({
  absWorkingDir: root,
  entryPoints: ["packages/local-runtime/src/cli/index.ts"],
  bundle: true,
  write: false,
  metafile: true,
  format: "esm",
  target: "node24",
  platform: "node",
  minify: true,
  plugins: [
    {
      name: "windows-production",
      setup(ctx) {
        ctx.onLoad({ filter: /\.ts$/ }, ({ path }) => {
          const file = path.replaceAll("\\", "/");
          if (!file.includes("/local-runtime/src/") && !file.endsWith("/stage-a/local-runtime.ts"))
            return;
          let source = readFileSync(path, "utf8").replaceAll("\r\n", "\n");
          function replace(find, withValue) {
            const updated = source.replace(find, withValue);
            assert.notEqual(updated, source, "Release transformation missing in " + file);
            source = updated;
          }
          if (file.endsWith("/cli/pair-store.ts"))
            replace(/ {2}if \(\n {4}localRuntimeLoopback\([\s\S]*? {4}return url\.origin;\n/, "");
          if (file.endsWith("/transport/socket.ts"))
            replace(
              /\(url\.protocol !== "wss:" &&\n\s+!localRuntimeLoopback\([\s\S]*?\)\) \|\|/,
              'url.protocol !== "wss:" ||',
            );
          if (file.endsWith("/evidence/collect.ts")) {
            replace("const format = ", "const format = () => ");
            replace(/"--test", format/g, '"--test", format()');
          }
          if (file.endsWith("/stage-a/local-runtime.ts")) {
            replace('"3.0.1-stage-a"', '"3.0.9"');
            replace('z.enum(["development", "demo", "production"])', 'z.literal("production")');
          }
          if (file.endsWith("/cli/credentials.ts")) {
            replace(/ {2}const keychain = [\s\S]*?\n {2}return \{/, "  return {");
            replace(
              /\} else if \(process\.platform === "darwin"\) \{[\s\S]*?else throw new ClientError\(unavailable\);/,
              "} else throw new ClientError(unavailable);",
            );
            replace(
              / {6}else if \(process\.platform === "darwin"\)[\s\S]*?else throw new ClientError\(unavailable\);/g,
              "      else throw new ClientError(unavailable);",
            );
          }
          if (file.endsWith("/platform/win32/job.ts")) {
            // Strip only the synthetic tree branch. The native selector stays intact.
            replace(/bounds\.treeFixture\s*\? "tree"\s*: "readonly"/, '"readonly"');
            assert(source.includes('"full_access"') && source.includes('"readonly"'));
          }
          if (file.endsWith("/platform/win32/isolation.ts")) {
            replace(/,\s*treeFixture = false/, "");
            replace(/\s+treeFixture,\n/, "\n");
          }
          if (file.endsWith("/bootstrap/host.ts")) {
            replace(/ {2}treeFixture = false,\n/, "");
            replace("a.until), treeFixture);", "a.until));");
          }
          if (
            file.endsWith("/platform/win32/full-access.ts") ||
            file.endsWith("/discovery/probe-agents.ts") ||
            file.endsWith("/cli/index.ts")
          ) {
            replace(
              /process\.env\.TORCHLING_JOB_HOST \?\? ""/g,
              'join(import.meta.dirname,"JobHost.exe")',
            );
            if (file.endsWith("/cli/index.ts"))
              source = 'import {join} from "node:path";\n' + source.replace(/^#!.*\n/, "");
            replace(/process\.env\.TORCHLING_JOB_HOST_SHA256 \?\? ""/g, JSON.stringify(digest));
          }
          return { contents: source, loader: "ts" };
        });
        ctx.onLoad({ filter: /package\.json$/ }, ({ path }) =>
          path === join(runtime, "package.json")
            ? { contents: JSON.stringify({ version }), loader: "json" }
            : undefined,
        );
      },
    },
  ],
});
const output = Object.values(result.metafile.outputs)[0];
assert(output.imports.every((i) => i.path.startsWith("node:")));
for (const [name, info] of Object.entries(output.inputs)) {
  if (!info.bytesInOutput) continue;
  assert(!/(?:\.test\.|fixtures?\/|\.spec\.)/.test(name));
  if (name.includes("node_modules/")) assert(name.includes("node_modules/zod/"), name);
}
const code = result.outputFiles[0].text;
for (const text of [
  digest,
  "harnessEnvelopeV1",
  "brokered_write",
  "torchling/gemini-instructions/v1",
  "torchling/write-decision/v1",
  "write_authority_unavailable",
  "Ed25519",
  "developerInstructions",
  "project_doc_max_bytes",
  "repository_policy_denied",
  "inventory_challenge",
  "inventory_rejected",
  "dynamicTools",
  "stdio://",
  "codex-code-mode-host.exe",
  "item/tool/call",
  "list_files",
  "read_file",
  "search_text",
  "dsh-headless-jsonl/v1",
  "deepseek-account",
  "--patch",
  "llm/models-updated",
  "ELECTRON_RUN_AS_NODE",
  "CURSOR_INVOKED_AS",
  "rg.exe",
  "resources.pak",
  "--allow-fs-write=",
  "full_access",
  "danger-full-access",
  "--allow-full-access-root",
  "torchling/full_access/v1",
  "restricted_job_low",
  "cursor/list_available_models",
  "sandbox_start_failed",
  "--pure",
])
  assert(code.includes(text), text);
for (const text of [
  "STAGE_A_RUNTIME_HARNESS_PKCS8",
  "3.0.1-stage-a",
  "development",
  "workspace-write",
  "ws://127.0.0.1",
  "wss://127.0.0.1",
  "TORCHLING_RUNTIME_LOOPBACK",
  "TORCHLING_JOB_HOST",
  "treeFixture",
  "--allow-child-process",
  "direct.cjs",
  "test:summary",
  "--test-reporter",
  "sourceMappingURL",
  // The signed scope includes a workspace property. Reject protocol strings.
  '"workspace:',
  "'workspace:",
  "@rakazo/",
  "C:\\Users\\",
  "D:\\Codex\\",
])
  assert(!code.includes(text), text);
const crlf = (text) => Buffer.from(text.replace(/\r?\n/g, "\r\n"));
const files = new Map([
  [
    "torchling-runtime.cmd",
    crlf(readFileSync(join(import.meta.dirname, "windows-launcher.cmd"), "utf8")),
  ],
  ["bin/main.mjs", Buffer.from(code)],
  ["bin/JobHost.exe", job],
  [
    "VERSION.json",
    Buffer.from(
      JSON.stringify(
        {
          version,
          runtimeVersion: version,
          platform: "win32",
          arch: "x64",
          node: ">=24",
          protocolVersion: 1,
          jobHostSha256: digest,
          mainSha256: sha(code),
          engines: ["codex", "xiaomi", "dsh", "cursor"],
          writeEnabled: false,
          geminiExecution: false,
          compatibleReadOnly: ["3.0.8", "3.0.9"],
          harnessEnvelope: {
            version: 1,
            algorithm: "Ed25519",
            candidateReadOnly: ["codex"],
            nativeExecution: false,
          },
        },
        null,
        2,
      ) + "\n",
    ),
  ],
  [
    "README-使用说明.txt",
    crlf("\ufeff" + readFileSync(join(import.meta.dirname, "windows-guide.txt"), "utf8")),
  ],
  ["LICENSE", readFileSync(join(root, "LICENSE"))],
  ["NOTICE", readFileSync(join(root, "NOTICE"))],
  ["ZOD-LICENSE", readFileSync(join(root, "packages/contracts/node_modules/zod/LICENSE"))],
]);
files.set(
  "SHA256SUMS.txt",
  crlf(Array.from(files, ([name, data]) => sha(data) + "  " + name + "\n").join("")),
);
mkdirSync(target, { recursive: true });
const name = "torchling-cli-v" + version + "-win-x64.zip";
const bytes = archive(files);
writeFileSync(join(target, name), bytes, { flag: "wx" });
writeFileSync(join(target, "SHA256SUMS.txt"), sha(bytes) + "  " + name + "\n", { flag: "wx" });
console.log(
  JSON.stringify({ version, files: [...files.keys()], host: digest, sha256: sha(bytes) }),
);

// ZIP32 with UTF-8 names, fixed DOS date and no source paths or filesystem metadata.
function archive(files) {
  const body = [],
    index = [];
  let offset = 0;
  for (const [name, data] of files) {
    const file = Buffer.from(name),
      compressed = deflateRawSync(data, { level: 9 });
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x800, 6);
    header.writeUInt16LE(8, 8);
    header.writeUInt16LE(33, 12);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(file.length, 26);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(20, 4);
    header.copy(record, 6, 4);
    record.writeUInt32LE(offset, 42);
    index.push(record, file);
    body.push(header, file, compressed);
    offset += header.length + file.length + compressed.length;
  }
  const end = Buffer.alloc(22),
    directory = Buffer.concat(index);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, directory, end]);
}
