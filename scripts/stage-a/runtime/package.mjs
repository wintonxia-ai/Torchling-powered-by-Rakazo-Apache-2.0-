import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { nodeVersion, payload, sha256, verifyPackage } from "./verify-package.mjs";

const root = resolve(import.meta.dirname, "../../..");
const runtime = join(root, "packages/local-runtime");
const pkg = join(runtime, "package.json");
const require = createRequire(pkg);
const { build } = require("esbuild");
const { version: runtimeVersion } = require(pkg);
const dist = join(runtime, "dist");
const main = join(dist, "main.mjs");

async function bundle() {
  const result = await build({
    absWorkingDir: runtime,
    entryPoints: ["src/cli/index.ts"],
    outfile: main,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22.13",
    sourcemap: false,
    metafile: true,
    minify: true,
    write: false,
    plugins: [
      {
        name: "runtime-version-only",
        setup(ctx) {
          ctx.onLoad({ filter: /package\.json$/ }, ({ path }) =>
            path === pkg
              ? { contents: JSON.stringify({ version: runtimeVersion }), loader: "json" }
              : undefined,
          );
        },
      },
    ],
  });
  const [output] = Object.values(result.metafile.outputs);
  const code = result.outputFiles[0].text;
  if (
    result.outputFiles.length !== 1 ||
    output.imports.some(({ path }) => !isBuiltin(path)) ||
    /workspace:|@rakazo\/|\btsx\b|sourceMappingURL/.test(code)
  )
    throw Error("Non-standalone runtime output");
  // Fail the inventory if another third-party component starts contributing bytes.
  for (const [name, info] of Object.entries(output.inputs)) {
    if (info.bytesInOutput && name.includes("node_modules/") && !name.includes("node_modules/zod/"))
      throw Error("Update the runtime SBOM and notices");
  }
  mkdirSync(dist, { recursive: true });
  writeFileSync(main, code);
  chmodSync(main, 0o755);
}

function assemble(dir) {
  if (
    process.platform !== "win32" ||
    process.arch !== "x64" ||
    process.versions.node !== nodeVersion
  )
    throw Error(`Package on Windows x64 with Node ${nodeVersion}`);
  const version = JSON.parse(
    execFileSync(process.execPath, [main, "version"], { encoding: "utf8", windowsHide: true }),
  );
  if (version.runtimeVersion !== runtimeVersion || version.node !== nodeVersion)
    throw Error("Unexpected bundled version");
  // Only create a new destination. Never merge with an old install or remove user files.
  mkdirSync(dirname(dir), { recursive: true });
  mkdirSync(dir);
  const zod = join(root, "packages/contracts/node_modules/zod");
  for (const [name, source] of Object.entries({
    "node.exe": process.execPath,
    "main.mjs": main,
    LICENSE: join(root, "LICENSE"),
    NOTICE: join(root, "NOTICE"),
    "NODE-LICENSE": join(dirname(process.execPath), "LICENSE"),
    "ZOD-LICENSE": join(zod, "LICENSE"),
  }))
    copyFileSync(source, join(dir, name));
  writeFileSync(
    join(dir, "torchling-runtime.cmd"),
    '@echo off\r\nsetlocal DisableDelayedExpansion\r\nset "NODE_OPTIONS="\r\nset "NODE_PATH="\r\n"%~dp0node.exe" "%~dp0main.mjs" %*\r\nexit /b %errorlevel%\r\n',
  );
  writeFileSync(
    join(dir, "torchling-runtime"),
    '#!/bin/sh\nset -eu\nunset NODE_OPTIONS NODE_PATH\ndir=$(CDPATH= cd -P -- "$(dirname -- "$0")" && pwd)\nexec "$dir/node.exe" "$dir/main.mjs" "$@"\n',
    { mode: 0o755 },
  );
  const components = [
    { name: "node", version: nodeVersion, type: "application" },
    ...[
      require(join(root, "packages/contracts/package.json")),
      require(join(zod, "package.json")),
    ].map(({ name, version, license }) => ({
      name,
      version,
      type: "library",
      licenses: [{ license: { id: license } }],
    })),
  ];
  const sbom = {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: {
      component: { type: "application", name: "torchling-runtime", version: runtimeVersion },
    },
    components,
  };
  writeFileSync(join(dir, "sbom.json"), `${JSON.stringify(sbom, null, 2)}\n`);
  const files = Object.fromEntries(
    payload.map((name) => {
      const bytes = readFileSync(join(dir, name));
      return [name, { size: bytes.length, sha256: sha256(bytes) }];
    }),
  );
  const manifest = {
    schemaVersion: 1,
    runtimeVersion,
    protocolVersion: version.protocolVersion,
    nodeVersion,
    platform: process.platform,
    arch: process.arch,
    files,
  };
  const data = `${JSON.stringify(manifest, null, 2)}\n`;
  writeFileSync(join(dir, "manifest.json"), data);
  const digest = sha256(data);
  verifyPackage(dir, { sha256: digest });
  console.log(JSON.stringify({ runtimeVersion, nodeVersion, sha256: digest }));
}

const { values } = parseArgs({
  options: { "build-only": { type: "boolean" }, out: { type: "string" } },
});
if (values["build-only"] && values.out) throw Error("Choose --build-only or --out DIR");
await bundle();
if (!values["build-only"])
  assemble(resolve(values.out ?? join(dist, "torchling-runtime-win32-x64")));
