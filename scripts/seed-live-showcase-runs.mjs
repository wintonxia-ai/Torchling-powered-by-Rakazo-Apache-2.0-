// Start from the patched workspace or use the bundled entry with the workspace as cwd.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const local = fileURLToPath(new URL("../apps/api/", import.meta.url));
const root = existsSync(resolve(local, "src/routes/torchling-workbench/showcase.mjs"))
  ? local
  : resolve("apps/api");
const media = fileURLToPath(new URL("./showcase-media/", import.meta.url));
const child = spawnSync(
  process.execPath,
  [
    "--import",
    "tsx",
    "src/routes/torchling-workbench/showcase.mjs",
    ...process.argv.slice(2),
    "--media-dir=" + media,
  ],
  {
    cwd: root,
    stdio: "inherit",
  },
);
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
