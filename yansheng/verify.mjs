import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = process.argv[2];
const read = (path) => readFileSync(path, "utf8");
const name = "炬灵 Torchling";
const title = "炬灵 Torchling - 让智慧成为组织的力量";
const description = "让智慧成为组织的力量";
const html = read(resolve(dist || resolve(root, "apps/web"), "index.html"));
for (const value of [
  "<title>" + title + "</title>",
  'property="og:site_name" content="' + name + '"',
  '/favicon.ico?v=torchling-flame-1',
  '/favicon-32x32.png?v=torchling-flame-1',
  'property="og:title" content="' + title + '"',
  'name="description" content="' + description + '"',
  'property="og:description" content="' + description + '"',
]) assert.ok(html.includes(value), value);

const fields = { name, short_name: name, description };
if (dist) {
  const manifest = JSON.parse(read(resolve(dist, "site.webmanifest")));
  for (const [key, value] of Object.entries(fields)) assert.equal(manifest[key], value);
  assert.equal(manifest.id, "/");
} else {
  const plugin = read(resolve(root, "apps/web/server/pwa-plugin.ts"));
  for (const [key, value] of Object.entries(fields))
    assert.ok(plugin.includes(key + ": " + JSON.stringify(value) + ","), key);
}
console.log(dist ? "Built HTML and manifest verified." : "Source branding verified.");