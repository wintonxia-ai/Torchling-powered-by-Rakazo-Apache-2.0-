import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const shell = fileURLToPath(new URL(".", import.meta.url));
const native = join(shell, "src-tauri"),
  runtime = join(native, "runtime");
const config = JSON.parse(readFileSync(join(native, "tauri.conf.json"), "utf8"));
const input = JSON.parse(readFileSync(resolve(process.argv[2]), "utf8"));
if (
  input.version !== config.version ||
  input.protocol !== 1 ||
  !input.updaterPublicKey ||
  !input.webOrigin ||
  !input.reviewed
)
  throw Error("unsigned release metadata");
if (!existsSync(join(shell, "dist/index.html"))) throw Error("Missing reviewed web bundle");
const endpoint = new URL(input.endpoint),
  origin = new URL(input.webOrigin);
if (
  [endpoint, origin].some(
    (u) => u.protocol !== "https:" || u.username || u.password || u.search || u.hash,
  )
)
  throw Error("invalid update or Web origin");
mkdirSync(runtime, { recursive: true });
const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
if (
  hash(process.execPath) !== input.nodeSha256 ||
  hash(join(shell, "dist/index.html")) !== input.webSha256
)
  throw Error("bundle mismatch");
copyFileSync(process.execPath, join(runtime, "node.exe"));
execFileSync(
  input.csc,
  [
    "/nologo",
    `/out:${join(runtime, "JobHost.exe")}`,
    resolve(shell, "../../packages/local-runtime/src/platform/win32/JobHost.cs"),
  ],
  { windowsHide: true },
);
const entry = resolve(input.composition);
if (hash(entry) !== input.entrySha256) throw Error("entry mismatch");
const bundle = await build({
  entryPoints: [entry],
  platform: "node",
  target: "node22",
  bundle: true,
  format: "esm",
  metafile: true,
  write: false,
});
for (const file of Object.keys(bundle.metafile.inputs)) {
  const path = resolve(file).replaceAll("\\", "/");
  if (path === resolve(shell, "managed.ts").replaceAll("\\", "/")) continue;
  if (path === entry.replaceAll("\\", "/")) continue;
  if (
    !/\/packages\/(local-runtime\/src|contracts\/src\/stage-a|core\/src\/node\/stage-a-preflight|adapters\/src\/providers\/agent-cli\/codex-app-server)\//.test(
      path,
    ) &&
    !path.includes("/node_modules/zod/")
  )
    throw Error("Unexpected runtime dependency");
  if (/(fixture|\.test\.|\.env)/.test(path)) throw Error("Unexpected test source");
}
writeFileSync(join(runtime, "main.mjs"), bundle.outputFiles[0].contents);
const signed = {
  plugins: { updater: { pubkey: input.updaterPublicKey, endpoints: [endpoint.href] } },
  app: {
    security: {
      csp: config.app.security.csp.replace(
        "http://ipc.localhost",
        `http://ipc.localhost ${origin.origin}`,
      ),
    },
  },
};
execFileSync("cargo", ["tauri", "build", "--bundles", "nsis", "--config", JSON.stringify(signed)], {
  cwd: shell,
  windowsHide: true,
  stdio: "inherit",
});
