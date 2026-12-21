// Run in a disposable node process. Never access a network or change OS settings.
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { posix, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";

const path = fileURLToPath(new URL("tmp/", import.meta.url));
mkdirSync(path, { recursive: true });
const dir = mkdtempSync(resolve(path, "fixture-"));
const result = { platform: process.platform, node: process.version };
for (const kind of ["dir", "file"]) {
  const target = resolve(dir, kind);
  if (kind === "dir") mkdirSync(target);
  else writeFileSync(target, "test");
  try {
    symlinkSync(target, target + "-link", kind);
    result[kind] = "ok";
  } catch (e) {
    result[kind] = { code: e.code, syscall: e.syscall };
  }
}
const synthetic = "socks5://127.0.0.1:1080";
const upper = "HTTPS_PROXY",
  lower = "https_proxy";
delete process.env[upper];
delete process.env[lower];
const saved = new Map();
for (const key of [upper, lower]) {
  saved.set(key, process.env[key]);
  process.env[key] = synthetic;
}
for (const [key, value] of saved) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}
result.stubAlias = saved.get(lower) === synthetic;
result.afterUnstub = process.env[upper] === synthetic;
result.relative = win32.relative("D:/example", "D:/example/skills/tool/SKILL.md");
result.posix = posix.relative("/example", "/example/skills/tool/SKILL.md");
result.absolute = resolve("/srv");
console.log(JSON.stringify(result));
writeFileSync(new URL("./platform.json", import.meta.url), JSON.stringify(result));
