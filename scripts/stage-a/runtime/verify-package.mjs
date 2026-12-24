import { createHash, createPublicKey, timingSafeEqual, verify } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { crc32, inflateRawSync } from "node:zlib";

export const nodeVersion = "24.24.0";
// The current Windows builder imports this list. Unix packages ship only the POSIX launcher.
export const payload = [
  "node.exe",
  "main.mjs",
  "torchling-runtime.cmd",
  "torchling-runtime",
  "LICENSE",
  "NOTICE",
  "NODE-LICENSE",
  "ZOD-LICENSE",
  "sbom.json",
];
export function payloadFor(platform, arch) {
  if (!["win32", "linux", "darwin"].includes(platform) || !["x64", "arm64"].includes(arch))
    throw Error("Unsupported platform or arch");
  return platform === "win32"
    ? payload
    : ["node", ...payload.slice(1).filter((n) => n !== "torchling-runtime.cmd")];
}
function match(a, b) {
  return (
    typeof b === "string" &&
    hex.test(b) &&
    timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"))
  );
}
const hex = /^[a-f0-9]{64}$/;
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function keys(value, expected) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const names = Object.keys(value);
  return names.length === expected.length && expected.every((key) => Object.hasOwn(value, key));
}

function read(dir, name) {
  const path = join(dir, name);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > 160 * 1024 * 1024)
    throw Error("Invalid payload file");
  return readFileSync(path);
}

// Obtain a digest from the trusted build channel, or use a detached Ed25519
// signature and a separately provisioned public key. Never trust a key in the package.
export function verifyPackage(dir, trust, target = process) {
  const entries = payloadFor(target.platform, target.arch);
  if (!lstatSync(dir).isDirectory()) throw Error("Expected a package directory");
  const names = readdirSync(dir);
  if (
    names.length !== entries.length + 1 ||
    ![...entries, "manifest.json"].every((n) => names.includes(n))
  )
    throw Error("Unexpected package inventory");
  const bytes = read(dir, "manifest.json");
  const digest = sha256(bytes);
  if (trust.sha256 !== undefined) {
    if (
      trust.signature !== undefined ||
      trust["public-key"] !== undefined ||
      !match(digest, trust.sha256)
    )
      throw Error("Manifest digest mismatch");
  } else {
    if (!trust.signature || !trust["public-key"])
      throw Error("Missing independent verification input");
    const key = createPublicKey(readFileSync(trust["public-key"]));
    if (
      key.asymmetricKeyType !== "ed25519" ||
      !verify(null, bytes, key, readFileSync(trust.signature))
    )
      throw Error("Invalid detached signature");
  }
  const manifest = JSON.parse(bytes.toString("utf8"));
  if (
    !keys(manifest, [
      "schemaVersion",
      "runtimeVersion",
      "protocolVersion",
      "nodeVersion",
      "platform",
      "arch",
      "files",
    ]) ||
    manifest.schemaVersion !== 1 ||
    manifest.protocolVersion !== 1 ||
    typeof manifest.runtimeVersion !== "string" ||
    !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(manifest.runtimeVersion) ||
    manifest.nodeVersion !== nodeVersion ||
    manifest.platform !== target.platform ||
    manifest.arch !== target.arch ||
    !keys(manifest.files, entries)
  )
    throw Error("Unsupported manifest or target");
  for (const name of entries) {
    const file = manifest.files[name];
    if (
      !keys(file, ["size", "sha256"]) ||
      typeof file.sha256 !== "string" ||
      !hex.test(file.sha256)
    )
      throw Error("Invalid file record");
    const data = read(dir, name);
    if (data.length !== file.size || !match(sha256(data), file.sha256))
      throw Error("Payload integrity check failed");
  }
  if (trust["require-mit"]) nodeComponent(JSON.parse(read(dir, "sbom.json")), true);
  return manifest;
}

function nodeComponent(sbom, required) {
  const nodes = sbom.components.filter((c) => c.name === "node");
  const entry = nodes[0];
  if (
    sbom.bomFormat !== "CycloneDX" ||
    nodes.length !== 1 ||
    entry.version !== nodeVersion ||
    ((required || entry.licenses !== undefined) &&
      !entry.licenses?.some((l) => l.license?.id === "MIT"))
  )
    throw Error("Expected Node MIT metadata");
  return entry;
}
// This build-only step writes a fresh directory. Never rewrite a verified or signed package.
export function prepareSbom(dir, out, trust, target = process) {
  if (!trust.sha256) throw Error("Expected original build digest");
  const manifest = verifyPackage(dir, trust, target);
  const sbom = JSON.parse(read(dir, "sbom.json"));
  nodeComponent(sbom, false).licenses ??= [{ license: { id: "MIT" } }];
  mkdirSync(out);
  for (const [name, record] of Object.entries(manifest.files)) {
    const bytes =
      name === "sbom.json" ? Buffer.from(JSON.stringify(sbom, null, 2) + "\n") : read(dir, name);
    if (name !== "sbom.json" && !match(sha256(bytes), record.sha256))
      throw Error("Changed payload");
    writeFileSync(join(out, name), bytes, {
      flag: "wx",
      mode: ["node", "torchling-runtime"].includes(name) ? 0o755 : 0o644,
    });
    if (name === "sbom.json") Object.assign(record, { size: bytes.length, sha256: sha256(bytes) });
  }
  const data = JSON.stringify(manifest, null, 2) + "\n";
  writeFileSync(join(out, "manifest.json"), data, { flag: "wx" });
  const digest = sha256(data);
  verifyPackage(out, { sha256: digest, "require-mit": true }, target);
  return digest;
}

// The standalone Windows candidate is a deterministic ZIP32 archive with
// its own inventory. It is distinct from the bundled-Node installer manifest.
export function verifyWindowsCandidate(path, expected) {
  const bytes = readFileSync(path);
  const sha = sha256(bytes);
  if (!match(sha, expected)) throw Error("Archive digest mismatch");
  const entries = [
    "torchling-runtime.cmd",
    "bin/main.mjs",
    "bin/JobHost.exe",
    "VERSION.json",
    "README-使用说明.txt",
    "LICENSE",
    "NOTICE",
    "ZOD-LICENSE",
    "SHA256SUMS.txt",
  ];
  const end = bytes.length - 22;
  const u32 = (i) => bytes.readUInt32LE(i),
    u16 = (i) => bytes.readUInt16LE(i);
  function requireEntry(ok) {
    if (!ok) throw Error("Invalid Windows candidate");
  }
  requireEntry(
    u32(end) === 0x06054b50 &&
      u16(end + 10) === entries.length &&
      u16(end + 8) === entries.length &&
      u16(end + 20) === 0,
  );
  const directory = u32(end + 16);
  let offset = 0,
    central = directory;
  const files = new Map();
  for (const name of entries) {
    const size = Buffer.byteLength(name);
    requireEntry(
      u32(offset) === 0x04034b50 &&
        u16(offset + 6) === 0x800 &&
        u16(offset + 8) === 8 &&
        u16(offset + 26) === size &&
        u16(offset + 28) === 0,
    );
    requireEntry(
      u32(central) === 0x02014b50 &&
        u32(central + 42) === offset &&
        u16(central + 30) === 0 &&
        u16(central + 32) === 0 &&
        bytes.subarray(offset + 4, offset + 28).equals(bytes.subarray(central + 6, central + 30)),
    );
    requireEntry(
      bytes.toString("utf8", offset + 30, offset + 30 + size) === name &&
        bytes.toString("utf8", central + 46, central + 46 + size) === name,
    );
    const at = offset + 30 + size,
      next = at + u32(offset + 18);
    const data = inflateRawSync(bytes.subarray(at, next), { maxOutputLength: 16 * 1024 * 1024 });
    requireEntry(
      data.length === u32(offset + 22) && crc32(data) === u32(offset + 14) && data.length > 0,
    );
    files.set(name, data);
    offset = next;
    central += 46 + size;
  }
  requireEntry(offset === directory && central === end && central - directory === u32(end + 12));
  const sums = files.get("SHA256SUMS.txt").toString();
  files.delete("SHA256SUMS.txt");
  requireEntry(
    sums === Array.from(files, ([name, data]) => sha256(data) + "  " + name + "\r\n").join(""),
  );
  const v = JSON.parse(files.get("VERSION.json").toString());
  requireEntry(
    v.version === "3.0.9" &&
      v.runtimeVersion === v.version &&
      v.arch === "x64" &&
      v.platform === "win32" &&
      v.protocolVersion === 1 &&
      v.writeEnabled === false &&
      v.geminiExecution === false &&
      v.harnessEnvelope.nativeExecution === false &&
      match(sha256(files.get("bin/main.mjs")), v.mainSha256) &&
      match(sha256(files.get("bin/JobHost.exe")), v.jobHostSha256) &&
      files.get("bin/main.mjs").includes(v.jobHostSha256),
  );
  return {
    verified: true,
    runtimeVersion: v.version,
    sha256: sha,
    entries: entries.length,
    mainSha256: v.mainSha256,
    jobHostSha256: v.jobHostSha256,
  };
}

export function input() {
  const { values } = parseArgs({
    options: {
      dir: { type: "string" },
      ...(import.meta.main
        ? {
            platform: { type: "string" },
            arch: { type: "string" },
            "prepare-sbom": { type: "string" },
            "require-mit": { type: "boolean" },
          }
        : {}),
      sha256: { type: "string" },
      signature: { type: "string" },
      "public-key": { type: "string" },
    },
  });
  if (!values.dir)
    throw Error("Expected --dir DIR with --sha256 HEX or --signature FILE --public-key PEM");
  return { dir: resolve(values.dir), trust: values };
}
if (import.meta.main && process.argv[2] === "--zip") {
  const { values } = parseArgs({
    options: { zip: { type: "string" }, sha256: { type: "string" } },
  });
  console.log(JSON.stringify(verifyWindowsCandidate(values.zip, values.sha256)));
} else if (import.meta.main) {
  const { dir, trust } = input();
  const target = { platform: trust.platform ?? process.platform, arch: trust.arch ?? process.arch };
  if (trust["prepare-sbom"]) {
    console.log(
      JSON.stringify({ sha256: prepareSbom(dir, resolve(trust["prepare-sbom"]), trust, target) }),
    );
  } else {
    const { runtimeVersion, nodeVersion, platform, arch } = verifyPackage(dir, trust, target);
    console.log(JSON.stringify({ verified: true, runtimeVersion, nodeVersion, platform, arch }));
  }
}
