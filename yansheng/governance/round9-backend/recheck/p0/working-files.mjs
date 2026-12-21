// Preload only with folder-size.test.mjs. Substitute working-tree enumeration
// for the single import of repoFiles. Run all three original assertions.
import { execFileSync } from "node:child_process";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const scanner = pathToFileURL(resolve("scripts/checks/folder-size.mjs")).href;
export function repoFiles(cwd) {
  const output = execFileSync(
    "rg",
    [
      "--files",
      "--hidden",
      "-g",
      "!**/.git/**",
      "-g",
      "!**/node_modules/**",
      "-g",
      "!**/round9-backend/**/tmp/**",
    ],
    { cwd, encoding: "utf8", maxBuffer: 33554432 },
  );
  return output.trim().replaceAll("\\", "/").split(/\r?\n/);
}
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === scanner && specifier === "./ratchets.mjs")
      return { shortCircuit: true, url: import.meta.url };
    return next(specifier, context);
  },
});
