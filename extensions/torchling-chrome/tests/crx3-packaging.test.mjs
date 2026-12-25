import assert from "node:assert/strict";
import crypto from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { buildExtension } from "../scripts/build.mjs";
import { packCrx3, verifyCrx3Buffer } from "../scripts/pack-crx3.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const EXT_ROOT = path.resolve(__dirname, "..");

const tempDirs = [];

function createTempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("MV3 Build & Zero-Dependency CRX3 Enterprise Packager", () => {
  it("builds unpacked MV3 extension and packs a cryptographically verifiable deterministic CRX3", async () => {
    // Generate ephemeral in-memory RSA-2048 keypair (never written to repo!)
    const { privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });

    const unpackedDir = createTempDir("torchling-unpacked-");
    const distDir1 = createTempDir("torchling-crx-out1-");
    const distDir2 = createTempDir("torchling-crx-out2-");

    // 1. Build unpacked extension with build.mjs
    const buildRes = await buildExtension({
      extensionDir: EXT_ROOT,
      outDir: unpackedDir,
    });
    assert.equal(buildRes.version, "0.1.0");
    for (const expectedFile of [
      "manifest.json",
      "service-worker.js",
      "content-script.js",
      "popup.html",
      "popup.css",
      "popup.js",
    ]) {
      assert.equal(
        existsSync(path.join(unpackedDir, expectedFile)),
        true,
        `Missing built file ${expectedFile}`,
      );
    }

    // 2. Pack CRX3 using ephemeral private key
    const updateBaseUrl = "https://intranet.corp.local/chrome-ext";
    const packRes1 = packCrx3({
      unpackedDir,
      outDir: distDir1,
      privateKeyPem: privateKey,
      updateBaseUrl,
    });

    assert.match(packRes1.extensionId, /^[a-p]{32}$/);
    assert.equal(existsSync(packRes1.crxPath), true);
    assert.equal(existsSync(packRes1.updatesXmlPath), true);
    assert.equal(existsSync(packRes1.windowsRegPath), true);
    assert.equal(existsSync(packRes1.macosPlistPath), true);
    assert.equal(existsSync(packRes1.extensionIdPath), true);

    // 3. Byte-for-byte CRX3 verification (Cr24 magic, version 3, protobuf header, RSA-SHA256 sig, ZIP)
    const crxBytes1 = readFileSync(packRes1.crxPath);
    assert.equal(crxBytes1.subarray(0, 4).toString("ascii"), "Cr24");
    assert.equal(crxBytes1.readUInt32LE(4), 3);

    const verified = verifyCrx3Buffer(crxBytes1);
    assert.equal(verified.version, 3);
    assert.equal(verified.signatureValid, true);
    assert.equal(verified.extensionId, packRes1.extensionId);
    assert.equal(verified.zipEntries.has("manifest.json"), true);
    assert.equal(verified.zipEntries.has("service-worker.js"), true);
    assert.equal(verified.zipEntries.has("content-script.js"), true);
    assert.equal(verified.zipEntries.has("popup.html"), true);
    assert.equal(verified.zipEntries.has("popup.css"), true);
    assert.equal(verified.zipEntries.has("popup.js"), true);

    const embeddedManifest = JSON.parse(verified.zipEntries.get("manifest.json").toString("utf8"));
    assert.equal(embeddedManifest.manifest_version, 3);
    assert.equal(embeddedManifest.version, "0.1.0");

    // 4. Tampering with 1 byte of the CRX payload MUST fail signature verification
    const tamperedCrx = Buffer.from(crxBytes1);
    tamperedCrx[tamperedCrx.length - 1] ^= 0xff;
    assert.throws(() => verifyCrx3Buffer(tamperedCrx), /signature|CRC32|EOCD/i);

    // 5. Verify enterprise policy artifacts contain matching extensionId & URLs
    const updatesXml = readFileSync(packRes1.updatesXmlPath, "utf8");
    assert.ok(updatesXml.includes(`appid="${packRes1.extensionId}"`));
    assert.ok(updatesXml.includes(`${updateBaseUrl}/torchling-chrome-v0.1.0.crx`));
    assert.ok(updatesXml.includes('version="0.1.0"'));

    const winReg = readFileSync(packRes1.windowsRegPath, "utf8");
    assert.ok(winReg.includes("ExtensionInstallForcelist"));
    assert.ok(winReg.includes(`${packRes1.extensionId};${updateBaseUrl}/updates.xml`));

    const macPlist = readFileSync(packRes1.macosPlistPath, "utf8");
    assert.ok(macPlist.includes("<key>ExtensionInstallForcelist</key>"));
    assert.ok(macPlist.includes(`${packRes1.extensionId};${updateBaseUrl}/updates.xml`));

    assert.equal(readFileSync(packRes1.extensionIdPath, "utf8").trim(), packRes1.extensionId);

    // 6. Determinism check: packing again with identical inputs produces identical CRX3 bytes
    const packRes2 = packCrx3({
      unpackedDir,
      outDir: distDir2,
      privateKeyPem: privateKey,
      updateBaseUrl,
    });
    const crxBytes2 = readFileSync(packRes2.crxPath);
    assert.equal(
      crxBytes1.equals(crxBytes2),
      true,
      "CRX3 output must be byte-for-byte deterministic",
    );
  });

  it("refuses to pack without an explicit offline private key", () => {
    const unpackedDir = createTempDir("torchling-nokey-");
    const envKey = "TORCHLING_CRX_PRIVATE_KEY_PEM";
    const origEnv = process.env[envKey];
    delete process.env[envKey];
    try {
      assert.throws(
        () => packCrx3({ unpackedDir }),
        /manifest not found|Missing CRX3 signing private key/i,
      );
    } finally {
      if (origEnv !== undefined) {
        process.env[envKey] = origEnv;
      }
    }
  });
});
