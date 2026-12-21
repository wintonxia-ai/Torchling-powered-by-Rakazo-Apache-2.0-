// No service entrypoint is executed and no dist files are written.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { serverBuildOptions } from "../../../../scripts/build-server.mjs";
import { verifiedGuide } from "./guide-asset.mjs";
import { adaptersProbe, db, dbUrl } from "./test-workspace.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const resource = "packages/adapters/src/tools/torchling-skill-guide.json";

async function bundle(entry, output) {
  const options = serverBuildOptions(`./${entry}`, resolve(root, output));
  const result = await build({
    ...options,
    absWorkingDir: root,
    write: false,
    logLevel: "silent",
    sourcemap: false,
    metafile: true,
  });
  const inputs = Object.values(result.metafile.outputs)[0].inputs;
  const item = Object.entries(inputs).find(([name]) => name.endsWith(resource));
  assert(item?.[1].bytesInOutput > 0, `${entry} missing ${resource}`);
  assert(
    !Object.keys(result.metafile.inputs).some((name) =>
      /torchling\.test-support\.ts$|yansheng\/skills\/catalog\.v1\.json$|guide-releases\.json$/.test(
        name,
      ),
    ),
    "production contains test or catalog inputs",
  );
  console.log(entry, resource, item[1].bytesInOutput);
}

async function readPackagedGuide() {
  // Bundle the same reader separately so its fallback can run without booting a server.
  // Resolve the DB dependency to a file URL for the in-memory module.
  const { outputFiles } = await build({
    entryPoints: [adaptersProbe],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    write: false,
    logLevel: "silent",
    plugins: [
      {
        name: "external-db",
        setup(builder) {
          builder.onResolve({ filter: /^@rakazo\/db$/ }, () => ({
            path: dbUrl,
            external: true,
          }));
        },
      },
    ],
  });
  const url = `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`;
  const { readTorchlingGuide, readTorchlingGuidePreview } = await import(url);
  const { guide } = await verifiedGuide();
  const preview = await readTorchlingGuidePreview({ $queryRaw: async () => [] }, "fixture");
  const content = await readTorchlingGuide(
    { $queryRaw: async () => [{ content: null }] },
    "fixture",
    { userId: "member", spaceId: "space" },
    { botId: "bot", runId: "run" },
  );
  assert(
    content === db.skillEngineeringGuide(guide) && content === preview,
    "packaged guide mismatch",
  );
  const denied = await readTorchlingGuide(
    { $queryRaw: async () => [] },
    "fixture",
    { userId: "unrelated", spaceId: "space" },
    { botId: "bot", runId: "run" },
  );
  assert(denied === undefined, "unauthorized packaged fallback");
  console.log(
    "packaged guide",
    Buffer.byteLength(content),
    createHash("sha256").update(content).digest("hex"),
  );
}

try {
  await readPackagedGuide();
  for (const app of ["api", "worker"])
    await bundle(`apps/${app}/src/index.ts`, `apps/${app}/dist/index.js`);
} catch (error) {
  console.error("bundle check failed", error.code ?? error.name, error.errors?.length ?? 0);
  process.exitCode = 1;
}
