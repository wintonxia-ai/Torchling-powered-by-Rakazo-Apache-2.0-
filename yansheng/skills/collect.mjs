import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

// Run from the repository root with: node yansheng/skills/collect.mjs <official-batch-directory> <output.json>
const repo = process.cwd();
const { parseDocument } = createRequire(path.join(repo, "packages/core/package.json"))("yaml");
const batch = fs.realpathSync(process.argv[2]);
const library = path.join(batch, "juling-skill-library");
function inside(root, file) {
  const target = fs.realpathSync(path.resolve(root, file));
  const relative = path.relative(root, target);
  assert(
    relative && !relative.startsWith("..") && !path.isAbsolute(relative),
    "Package path escapes source root",
  );
  return target;
}
function read(root, file) {
  const target = inside(root, file);
  const stat = fs.statSync(target);
  assert(stat.isFile() && stat.size <= 256000, "Oversized or non-text package entry: " + file);
  const bytes = fs.readFileSync(target);
  const value = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  assert(!value.includes("\0"), "Unexpected binary data");
  return value;
}
function yaml(value) {
  const doc = parseDocument(value, { strict: true, uniqueKeys: true });
  assert.equal(doc.errors.length, 0, doc.errors.map((e) => e.message).join("\n"));
  return doc.toJS({ maxAliasCount: 0 });
}
const sha = (data) => createHash("sha256").update(data).digest("hex");
function texts(values) {
  return Array.isArray(values) && values.every((v) => typeof v === "string" && v.trim());
}
const index = yaml(read(library, "SKILL-INDEX.yaml"));
const ids = new Set();
const packages = [];
for (const entry of index.skills) {
  const folder = path.dirname(inside(library, entry.path));
  const files = {};
  function walk(dir, prefix = "") {
    for (const item of fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const key = prefix + item.name;
      assert(!item.isSymbolicLink(), "Linked package member " + key);
      if (item.isDirectory()) walk(path.join(dir, item.name), key + "/");
      else {
        assert(
          /^(SKILL\.md|manifest\.yaml|CHANGELOG\.md|tests\/test-cases\.yaml|references\/[\w.-]+\.md|LICENSE(?:\.md)?)$/.test(
            key,
          ),
          "Unsupported package member " + key,
        );
        files[key] = read(folder, key);
      }
    }
  }
  walk(folder);
  const manifest = yaml(files["manifest.yaml"]);
  const spec = yaml(files["tests/test-cases.yaml"]);
  const { skill_id: id, version, name, name_en: slug } = manifest;
  assert(/^SK-\d{3,6}$/.test(id) && !ids.has(id), "Duplicate/invalid ID " + id);
  ids.add(id);
  for (const key of ["skill_id", "version", "name", "name_en"])
    assert.equal(manifest[key], entry[key]);
  assert(/^[a-z0-9-]+$/.test(slug) && /^\d+\.\d+\.\d+$/.test(version) && name.trim());
  assert.equal(manifest.metadata.category, entry.category);
  assert.equal(manifest.metadata.status, entry.status);
  assert.equal(manifest.metadata.source, "platform");
  assert.equal(manifest.activation.mode, entry.activation_mode);
  assert(["mandatory", "model_select"].includes(manifest.activation.mode));
  assert.equal(spec.skill_id, id);
  assert.equal(spec.version, version);
  const cases = spec.test_cases;
  assert(
    cases.length &&
      cases.every(
        (c) =>
          typeof c.input === "string" &&
          c.input.trim() &&
          texts(c.expected) &&
          c.expected.length &&
          ["normal", "boundary", "failure"].includes(c.type),
      ),
  );
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  assert.deepEqual(cases.map((c) => c.id).sort(), [...manifest.quality.test_cases].sort());
  assert(
    files["SKILL.md"]?.trim() &&
      files["CHANGELOG.md"]?.trim() &&
      manifest.metadata.description?.trim(),
  );
  for (const list of [
    manifest.applicability.roles,
    manifest.activation.triggers,
    manifest.execution.inputs.required,
    manifest.execution.inputs.optional,
    manifest.execution.outputs,
    manifest.dependencies.skills,
    manifest.dependencies.references,
    manifest.dependencies.policies,
    manifest.tool_requirements.required,
    manifest.tool_requirements.suggested,
  ])
    assert(texts(list), "Invalid declaration in " + id);
  for (const flag of ["may_change_role", "may_grant_permission", "may_approve_operation"])
    assert.equal(typeof manifest.constraints[flag], "boolean");
  const findings = [];
  function finding(level, code, text) {
    findings.push({ level, code, text });
  }
  if (!files.LICENSE && !files["LICENSE.md"])
    finding("review", "license", "包内未声明许可证，需确认内部使用依据。");
  if (manifest.constraints.may_change_role)
    finding("block", "role-change", "清单声明可以变更岗位，与岗位变更须单独审批的边界冲突。");
  if (manifest.constraints.may_grant_permission || manifest.constraints.may_approve_operation)
    finding("block", "authority", "清单声明了授予权限或代为审批。");
  const refs = Object.keys(files).filter((k) => k.startsWith("references/"));
  if (refs.some((k) => !manifest.dependencies.references.includes(k)))
    finding("review", "references", "包内有参考资料未列入清单的 references 声明。");
  for (const ref of manifest.dependencies.references)
    if (!files[ref]) finding("block", "missing-reference", "清单声明的参考资料缺失：" + ref);
  if (manifest.activation.mode === "mandatory" && manifest.dependencies.policies.length === 0)
    finding("block", "policy", "清单标记为必需，尚未关联已生效的规范和适用范围。");
  if (
    Object.values(files).some((s) =>
      /(?:-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{32,}|\bAKIA[A-Z0-9]{16}\b)/.test(
        s,
      ),
    )
  )
    throw new Error("Possible credential in " + id + "; package was not imported");
  const digest = sha(
    JSON.stringify(Object.entries(files).map(([name, body]) => [name, sha(body)])),
  );
  packages.push({
    id,
    version,
    name,
    slug,
    description: manifest.metadata.description,
    category: entry.category,
    sourcePath: entry.path.split("/").slice(0, -1).join("/"),
    digest,
    manifest,
    cases,
    files,
    findings,
  });
}
// Repository-maintained additions are versioned independently of the original external batch.
const handoff = JSON.parse(fs.readFileSync(new URL("./torchling/openhands-work-order-handoff/package.json", import.meta.url), "utf8"));
assert.equal(handoff.id, "SK-305");
assert(!ids.has(handoff.id), "Duplicate OpenHands handoff package");
assert.equal(sha(JSON.stringify(Object.entries(handoff.files).map(([key, body]) => [key, sha(body)]))), handoff.digest);
assert.deepEqual(yaml(handoff.files["manifest.yaml"]), handoff.manifest);
assert.deepEqual(yaml(handoff.files["tests/test-cases.yaml"]).test_cases, handoff.cases);
packages.push(handoff,...(await import("./organization-engineering.mjs")).engineeringPackages);
const byId = new Map(packages.map((p) => [p.id, p]));
function visit(id, chain) {
  assert(!chain.includes(id), "Circular skill dependency " + [...chain, id].join(" → "));
  for (const dep of byId.get(id).manifest.dependencies.skills) {
    assert(byId.has(dep), "Unresolved skill dependency " + dep);
    visit(dep, [...chain, id]);
  }
}
for (const p of packages) visit(p.id, []);
const guide = read(batch, "SKILL-Engineering-v1.0.0.md");
const catalog = {
  library: index.library,
  version: index.version,
  guide,
  guideDigest: sha(guide),
  packages,
};
if (!process.argv[3]) throw Error("Output JSON path required");
fs.writeFileSync(process.argv[3], JSON.stringify(catalog, null, 2) + "\n", {
  encoding: "utf8",
  flag: "wx",
});
console.log(
  JSON.stringify({
    packages: packages.length,
    cases: packages.reduce((n, p) => n + p.cases.length, 0),
    blocked: packages.filter((p) => p.findings.some((f) => f.level === "block")).map((p) => p.id),
  }),
);
