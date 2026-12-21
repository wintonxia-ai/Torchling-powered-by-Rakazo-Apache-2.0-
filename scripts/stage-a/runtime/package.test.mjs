import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  nodeVersion,
  payload,
  payloadFor,
  prepareSbom,
  sha256,
  verifyPackage,
} from "./verify-package.mjs";

test("requires a trusted manifest, the exact Windows inventory and matching bytes", (t) => {
  const root = mkdtempSync(join(tmpdir(), "runtime-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "payload");
  mkdirSync(dir);
  const files = Object.fromEntries(
    payload.map((name) => {
      writeFileSync(join(dir, name), name);
      return [name, { size: name.length, sha256: sha256(name) }];
    }),
  );
  const manifest = {
    schemaVersion: 1,
    runtimeVersion: "1.2.3",
    protocolVersion: 1,
    nodeVersion,
    platform: "win32",
    arch: "x64",
    files,
  };
  const save = (patch = {}) => {
    const data = JSON.stringify({ ...manifest, ...patch });
    writeFileSync(join(dir, "manifest.json"), data);
    return { sha256: sha256(data) };
  };
  const pin = save();
  assert.throws(() => verifyPackage(dir, {}), /Missing independent/);
  assert.throws(() => verifyPackage(dir, { sha256: "0".repeat(64) }), /digest mismatch/);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const trust = { "public-key": join(root, "key.pem"), signature: join(root, "manifest.sig") };
  writeFileSync(trust["public-key"], publicKey.export({ format: "pem", type: "spki" }));
  writeFileSync(trust.signature, sign(null, Buffer.from(JSON.stringify(manifest)), privateKey));
  if (process.platform !== "win32" || process.arch !== "x64") {
    assert.throws(() => verifyPackage(dir, pin), /Unsupported/);
    return;
  }
  assert.deepEqual(verifyPackage(dir, trust), manifest);
  assert.deepEqual(verifyPackage(dir, pin), manifest);
  for (const patch of [
    { arch: "arm64" },
    { platform: "darwin" },
    { protocolVersion: 2 },
    { files: { ...files, "../extra": {} } },
  ]) {
    assert.throws(() => verifyPackage(dir, save(patch)), /Unsupported/);
    assert.throws(() => verifyPackage(dir, trust), /signature/);
  }
  save();
  writeFileSync(join(dir, "main.mjs"), "main.foo");
  assert.throws(() => verifyPackage(dir, pin), /integrity/);
  writeFileSync(join(dir, "extra"), "x");
  assert.throws(() => verifyPackage(dir, pin), /inventory/);
});

for (const platform of ["win32", "linux", "darwin"])
  for (const arch of ["x64", "arm64"])
    test(
      "checks " + platform + "/" + arch + " inventory and stages signed-license metadata",
      (t) => {
        const target = { platform, arch };
        const root = mkdtempSync(join(tmpdir(), "runtime-sbom-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const dir = join(root, "build"),
          out = join(root, "out");
        mkdirSync(dir);
        const files = {};
        for (const name of payloadFor(platform, arch)) {
          const bytes =
            name === "sbom.json"
              ? JSON.stringify({
                  bomFormat: "CycloneDX",
                  components: [{ name: "node", version: nodeVersion }],
                })
              : name;
          writeFileSync(join(dir, name), bytes);
          files[name] = { size: bytes.length, sha256: sha256(bytes) };
        }
        const data = JSON.stringify({
          ...target,
          files,
          nodeVersion,
          schemaVersion: 1,
          runtimeVersion: "1.0.0",
          protocolVersion: 1,
        });
        writeFileSync(join(dir, "manifest.json"), data);
        const trust = { sha256: sha256(data) };
        assert.throws(() => verifyPackage(dir, { ...trust, "require-mit": true }, target), /MIT/);
        const digest = prepareSbom(dir, out, trust, target);
        assert.notEqual(digest, trust.sha256);
        const verified = verifyPackage(out, { sha256: digest, "require-mit": true }, target);
        assert.ok(verified.files[platform === "win32" ? "node.exe" : "node"]);
        assert.throws(() => verifyPackage(dir, trust, { platform, arch: "ia32" }), /Unsupported/);
        assert.throws(() => verifyPackage(dir, { sha256: "a" }, target), /digest/);
        assert.throws(
          () =>
            verifyPackage(dir, trust, { platform: platform === "win32" ? "linux" : "win32", arch }),
          /inventory/,
        );
      },
    );
