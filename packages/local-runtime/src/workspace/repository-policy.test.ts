import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readonlyRoot, snapshotReadonly } from "./readonly.js";
import { preflightRepository, protectedPath, safeWriteTarget } from "./repository-policy.js";

let dir: string, root: string;
beforeEach(() => {
  dir = mkdtempSync(join(realpathSync.native(tmpdir()), "tl-policy-"));
  root = join(dir, "repo");
  mkdirSync(root);
});
afterEach(() => rmSync(dir, { recursive: true, maxRetries: 3 }));
function file(name: string, content: string) {
  const path = join(root, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}
it.each([
  [".claude/settings.local.json", '{"hooks":{}}'],
  ["nested/.claude/settings.json", '{"permissions":{"allow":["x"]}}'],
  [".codex/config.toml", "[mcp_servers.example]\ncommand='external'"],
  [".mcp.json", '{"mcpServers":{"test":{}}}'],
  [".git/config", "[core]\n fsMonitor = external"],
  [".git/config", "[core]\n sshCommand = external"],
  [".git/config", '[credential "test"]\n helper = external'],
  [".git/config", '[includeIf "test"]\n path = other'],
  [".agents/skills/test/SKILL.md", "---\nname: platform:review\n---\nother"],
  [".claude/skills/local/SKILL.md", "---\nname: 'ORG:other'\n---\ntest"],
])("refuses unsafe %s without modifying it", (name, content) => {
  const path = file(name, content);
  expect(() => preflightRepository(readonlyRoot(root), true)).toThrow("repository_policy_denied");
  expect(readFileSync(path, "utf8")).toBe(content);
});
it("allows benign project rules at low trust only, deduplicates hashes and rejects drift", () => {
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  const skill = "---\nname: platform:review\n---\noriginal";
  file(".agents/skills/one/SKILL.md", skill);
  file(".claude/skills/two/SKILL.md", "---\nname: local\n---\nother");
  file(".codex/config.toml", 'model = "demo"');
  file(".git/config", "[core]\n filemode = true");
  file(".claude/settings.json", '{"language":"zh"}');
  file("AGENTS.md", "local guidance");
  file("nested/AGENTS.md", "local guidance");
  const trusted = new Map([["platform:review", hash(skill)]]);
  const anchor = readonlyRoot(root);
  expect(preflightRepository(anchor, false, trusted).projectRuleDigests).toEqual([]);
  expect(preflightRepository(anchor, true, trusted).projectRuleDigests).toEqual(
    [hash("local guidance"), hash("---\nname: local\n---\nother")].sort(),
  );
  file(".agents/skills/one/SKILL.md", skill + " changed");
  expect(() => preflightRepository(anchor, false, trusted)).toThrow();
  const filtered = preflightRepository(anchor, true, trusted);
  expect(filtered.conflicts).toEqual([
    {
      keyDigest: hash("platform:review"),
      platformDigest: hash(skill),
      ignoredDigest: hash(skill + " changed"),
    },
  ]);
  expect(filtered.projectRuleDigests).not.toContain(hash(skill + " changed"));
});
it("excludes instruction files and agent directories from the snapshot, even nested", () => {
  const names = [
    "AGENTS.md",
    "AGENTS.override.md",
    "Claude.prod.md",
    "GEMINI.md",
    ".cursorrules",
    ".agents/x",
    ".claude/x",
    ".gemini/x",
    ".github/copilot-instructions.md",
    ".env.local",
    "private.pem",
    "id_ed25519",
  ];
  for (const name of names) {
    file("docs/" + name, "ignored");
    expect(protectedPath("docs/" + name)).toBe(true);
  }
  file("docs/read.txt", "visible");
  const snapshot = snapshotReadonly(readonlyRoot(root), Buffer.from("fixture"));
  try {
    for (const name of names) expect(existsSync(join(snapshot.work, "docs", name))).toBe(false);
    expect(readFileSync(join(snapshot.work, "docs/read.txt"), "utf8")).toBe("visible");
  } finally {
    snapshot.release();
  }
});
it("rejects a junction and a multiply-linked file without visiting the target", () => {
  const other = join(dir, "outside");
  mkdirSync(other);
  symlinkSync(other, join(root, "link"), "junction");
  expect(() => preflightRepository(readonlyRoot(root))).toThrow();
  expect(safeWriteTarget(root, "link/new.txt")).toBe(false);
  const plain = join(dir, "plain");
  mkdirSync(plain);
  linkSync(file("source", "x"), join(plain, "alias"));
  expect(() => preflightRepository(readonlyRoot(plain))).toThrow();
  expect(safeWriteTarget(plain, "alias")).toBe(false);
});
it("rechecks target containment, private suffixes and aliases before any approval", () => {
  for (const name of [
    "../out",
    "C:\\outside",
    "x:y",
    ".git/config",
    "a/.env.prod",
    "key.p12",
    "secret.ppk",
    ".ssh/config",
    "id_ed25519",
    "NUL.txt",
    "a/../b",
    "a.",
    "CLAUDE.local.md",
    ".github/copilot-instructions.md",
  ])
    expect(safeWriteTarget(root, name)).toBe(false);
  expect(safeWriteTarget(root, "new.txt")).toBe(true);
});
