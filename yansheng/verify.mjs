import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = process.argv[2];
const read = (path) => readFileSync(path, "utf8");
const title = "炬灵";
const description = "Torchling（炬灵）是焱盛基于开源 Rakazo（Apache-2.0）深度定制的企业级 AI 队友平台。它面向公司内部流程适配了专属模型、连接器与审批策略，为每位员工提供可长期运行、可记忆、可自主执行任务的智能体。";
const html = read(resolve(dist || resolve(root, "apps/web"), "index.html"));
for (const value of [
  "<title>" + title + "</title>",
  'property="og:title" content="' + title + '"',
  'name="description" content="' + description + '"',
  'property="og:description" content="' + description + '"',
]) assert.ok(html.includes(value), value);

const fields = { name: title, short_name: "炬灵", description };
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