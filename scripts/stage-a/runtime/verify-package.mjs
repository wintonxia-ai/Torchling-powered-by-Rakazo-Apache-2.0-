import { createHash, createPublicKey, timingSafeEqual, verify } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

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
if (import.meta.main) {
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
