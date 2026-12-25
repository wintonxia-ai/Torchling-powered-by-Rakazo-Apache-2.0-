import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const EXT_ROOT = path.resolve(__dirname, "..");

function walkFiles(dir, result = []) {
  for (const name of readdirSync(dir)) {
    if (name === "dist" || name === "node_modules") {
      continue;
    }
    const abs = path.join(dir, name);
    const stat = statSync(abs);
    if (stat.isDirectory()) {
      walkFiles(abs, result);
    } else if (stat.isFile()) {
      result.push(abs);
    }
  }
  return result;
}

describe("Static Security & Permission Redlines", () => {
  it("manifest.json enforces strict MV3 minimum permissions and CSP", () => {
    const manifestPath = path.join(EXT_ROOT, "manifest.json");
    const raw = readFileSync(manifestPath, "utf8");
    const manifest = JSON.parse(raw);

    assert.equal(manifest.manifest_version, 3);
    assert.ok(Number(manifest.minimum_chrome_version) >= 116);

    assert.deepEqual([...manifest.permissions].sort(), [
      "activeTab",
      "scripting",
      "storage",
      "tabs",
    ]);
    assert.deepEqual(manifest.optional_host_permissions, [
      "https://*/*",
      "http://localhost/*",
      "http://127.0.0.1/*",
    ]);

    assert.equal(manifest.host_permissions, undefined);
    assert.equal(manifest.commands?.["emergency-stop"]?.suggested_key?.default, "Alt+Shift+X");
    assert.equal(
      manifest.content_security_policy?.extension_pages,
      "script-src 'self'; object-src 'none';",
    );

    const forbiddenTokens = [
      "<all_urls>",
      "host_permissions",
      "cookies",
      "webRequest",
      "webRequestBlocking",
      "debugger",
      "history",
      "bookmarks",
      "clipboardRead",
      "downloads",
      "nativeMessaging",
    ];

    const manifestPermStrings = [
      ...(manifest.permissions ?? []),
      ...(manifest.optional_permissions ?? []),
      ...(manifest.optional_host_permissions ?? []),
    ];
    for (const forbidden of forbiddenTokens) {
      assert.equal(
        Object.hasOwn(manifest, forbidden),
        false,
        `manifest.json must not declare top-level key "${forbidden}"`,
      );
      assert.equal(
        manifestPermStrings.includes(forbidden),
        false,
        `manifest.json must not request forbidden permission "${forbidden}"`,
      );
    }
  });

  it("all src/ files contain zero forbidden browser storage, cookie, eval, or innerHTML APIs", () => {
    const srcFiles = walkFiles(path.join(EXT_ROOT, "src"));
    assert.ok(srcFiles.length >= 10, "expected full extension source tree");

    const forbiddenPatterns = [
      { name: "document.cookie", regex: /\bdocument\.cookie\b/ },
      { name: "localStorage", regex: /\blocalStorage\b/ },
      { name: "sessionStorage", regex: /\bsessionStorage\b/ },
      { name: "indexedDB", regex: /\bindexedDB\b/ },
      { name: "caches", regex: /\bcaches\b/ },
      { name: "eval(", regex: /\beval\s*\(/ },
      { name: "new Function", regex: /\bnew\s+Function\b/ },
      { name: "innerHTML", regex: /\binnerHTML\b/ },
      { name: "outerHTML", regex: /\bouterHTML\b/ },
      { name: "insertAdjacentHTML", regex: /\binsertAdjacentHTML\b/ },
      { name: "document.write", regex: /\bdocument\.write\b/ },
      { name: "chrome.storage.local", regex: /storage\.local\b/ },
      { name: "chrome.storage.sync", regex: /storage\.sync\b/ },
    ];

    for (const file of srcFiles) {
      const content = readFileSync(file, "utf8");
      const rel = path.relative(EXT_ROOT, file);
      // Strip single-line and block comments so security doc comments don't false-positive
      const codeOnly = content.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

      for (const rule of forbiddenPatterns) {
        assert.equal(
          rule.regex.test(codeOnly),
          false,
          `Forbidden pattern "${rule.name}" found in ${rel}`,
        );
      }
    }
  });

  it("repository contains zero committed private keys (.pem) and respects <= 40 files per folder", () => {
    const allFiles = walkFiles(EXT_ROOT);
    const folderCounts = new Map();

    for (const file of allFiles) {
      const rel = path.relative(EXT_ROOT, file);
      assert.equal(rel.toLowerCase().endsWith(".pem"), false, `Private key file found: ${rel}`);

      const content = readFileSync(file, "utf8");
      assert.equal(
        /-----BEGIN\s+(RSA\s+)?PRIVATE KEY-----/.test(content),
        false,
        `Private key PEM material must never be committed (${rel})`,
      );

      const dir = path.dirname(rel);
      folderCounts.set(dir, (folderCounts.get(dir) ?? 0) + 1);
    }

    for (const [dir, count] of folderCounts.entries()) {
      assert.ok(count <= 40, `Directory "${dir}" exceeds 40 files limit (${count})`);
    }
  });
});
