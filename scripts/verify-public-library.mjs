import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const file = new URL(
  "../apps/api/src/routes/torchling-org/public-library/data.json",
  import.meta.url,
);
const {
  values: { spec, emit },
} = parseArgs({ options: { spec: { type: "string" }, emit: { type: "boolean", default: false } } });
const settings = new URL("../apps/web/src/pages/settings/standards/templates.ts", import.meta.url);
const projection =
  'import data from "../../../../../api/src/routes/torchling-org/public-library/data.json";\nexport const standardTemplates = data.families.norms.map(({ id, ...document }) => ({\n  code: id,\n  ...document,\n}));\n';
if (emit) assert(spec, "--emit 必须指定 --spec");
const appendixSha256 = "23633c3411bd57bb5f96210dbcaf3b86b05388950b34d3f1158fea8536534848";
const formattedSha256 = "7cdb66334f09b78a7dc3467cfb914e9056087b551b5a6ecc6318426b92e1c723";
function formatWithProjectBiome(input) {
  const root = new URL("../", import.meta.url);
  const version = JSON.parse(read(new URL("package.json", root))).devDependencies["@biomejs/biome"];
  const pkg = new URL("node_modules/@biomejs/biome/", root);
  assert.equal(
    JSON.parse(read(new URL("package.json", pkg))).version,
    version,
    "请先安装项目锁定的 Biome",
  );
  const cli = fileURLToPath(new URL("bin/biome", pkg));
  return execFileSync(
    process.execPath,
    [cli, "format", "--stdin-file-path=" + fileURLToPath(file)],
    { cwd: root, input, encoding: "utf8", windowsHide: true },
  );
}
let raw;
if (spec) {
  const doc = read(spec);
  const blocks = Array.from(doc.matchAll(/^\x60{3}json[ \t]*\n([\s\S]*?)^\x60{3}[ \t]*$/gim));
  assert.equal(blocks.length, 1, "规格只允许一个 JSON 围栏");
  assert.equal(
    sha(readFileSync(spec)),
    "d82db009ffe075893646611fed331a957da308f58a595352dda84fb46b2c6a09",
    "V1.0 规格已变化",
  );
  raw = blocks[0][1];
  assert.equal(sha(raw), appendixSha256, "附录 A 与锁定版本不符");
}
const data = JSON.parse(raw ?? read(file));
const f = data.families;
assert.deepEqual(
  Object.values(f).map((xs) => xs.length),
  [7, 10, 5, 2],
);
const all = Object.values(f).flat();
assert.equal(new Set(all.map((x) => x.id)).size, 24);
const skills = read(new URL("../packages/core/src/bots/bot-templates.ts", import.meta.url));
for (const [key, name] of Object.entries(data.skillNames))
  assert(skills.includes(JSON.stringify(key) + ": " + JSON.stringify(name)));
for (const p of f["bot-templates"]) {
  assert.equal(Object.keys(p.modes).length, 4);
  for (const mode of ["极速出稿", "日常均衡", "严谨复核", "团队协同"])
    assert.equal(p.modes[mode].length, 6);
  assert(p.recommend.every((id) => f["role-templates"].some((j) => j.id === id)));
}
for (const j of f["role-templates"]) {
  assert(j.recommendedSkillIds.every((id) => Object.hasOwn(data.skillNames, id)));
  assert(j.positioning.length <= 400 && j.supplement.length <= 2000);
  for (const list of [j.responsibilities, j.boundaries, j.acceptanceCriteria])
    assert(
      list.length > 0 &&
        list.length <= 20 &&
        list.every((s) => s.trim().length > 0 && s.length <= 400),
    );
  assert([j.positioning, ...j.responsibilities, ...j.acceptanceCriteria].join("\n").length <= 1500);
}
for (const n of f.norms)
  assert(n.title.length <= 80 && n.scope.length <= 500 && n.content.length <= 32000);
const counts = {};
for (const team of f["ai-org-templates"]) {
  assert(team.name.length <= 60 && team.charter.length + team.purpose.length + 2 <= 4000);
  assert.equal(team.seats.map((s) => s.key).join(""), "ABCD");
  assert.equal(team.nodes.map((n) => n.seat).join(""), "ABCDA");
  for (const n of team.nodes)
    assert(
      n.name.length <= 60 &&
        [n.duty, n.entry, n.handoff].every((v) => v.trim().length > 0 && v.length <= 400),
    );
  assert.equal(team.seats.length, 4);
  assert.equal(team.nodes.length, 5);
  assert.equal(new Set(team.nodes.map((n) => n.nodeId)).size, 5);
  for (const seat of team.seats) {
    assert(f["bot-templates"].some((p) => p.id === seat.personaId));
    assert(f["role-templates"].some((j) => j.id === seat.positionId));
  }
  for (const n of team.nodes) assert(team.seats.some((s) => s.key === n.seat));
  counts[team.id] = sha(JSON.stringify(team));
}
const values = f["bot-templates"].flatMap((p) => Object.values(p.modes).flat());
assert.equal(values.length, 168);
assert(values.every((n) => [0, 25, 50, 75, 100].includes(n)));
if (emit) {
  const formatted = formatWithProjectBiome(raw);
  assert.deepEqual(JSON.parse(formatted), data, "格式化改变了模板数据");
  assert.equal(sha(formatted), formattedSha256, "格式化结果与锁定版本不符");
  writeFileSync(file, formatted, "utf8");
  writeFileSync(settings, projection, "utf8");
}
const artifact = readFileSync(file);
assert.deepEqual(JSON.parse(artifact.toString("utf8")), data, "目录与附录不同");
assert.equal(sha(artifact), formattedSha256, "目录文件与 Biome 锁定产物不同");
assert.equal(read(settings), projection, "设置页投影与模板库不同");
console.log(
  JSON.stringify({
    edition: data.edition,
    items: all.length,
    dimensions: values.length,
    seats: 20,
    nodes: 25,
    blueprints: counts,
    appendixSha256,
    dataSha256: sha(artifact),
  }),
);
