import { createPublicKey, verify } from "node:crypto";
import { resolve, sep } from "node:path";
import { buildInventory } from "./inventory.mjs";
import { cli, ensure, equal, options, regular, sha256 } from "./web-gate.mjs";

export function signatureOK(bytes, key, sig) {
  return key.asymmetricKeyType === "ed25519" && sig.length === 64 && verify(null, bytes, key, sig);
}
export function trustedData(file, trust) {
  const bytes = regular(file);
  if (trust.sha256 !== undefined) {
    ensure(
      trust["public-key"] === undefined &&
        trust.signature === undefined &&
        equal(trust.sha256, sha256(bytes)),
      "trusted digest required",
    );
  } else {
    const pub = regular(trust["public-key"]);
    ensure(
      pub.toString().startsWith("-----BEGIN PUBLIC KEY-----") &&
        signatureOK(bytes, createPublicKey(pub), regular(trust.signature)),
      "invalid signature",
    );
  }
  return bytes;
}
export function verifyRelease(root, manifest, trust) {
  for (const external of [manifest, trust["public-key"], trust.signature]) {
    if (external !== undefined)
      ensure(
        !resolve(external).startsWith(resolve(root) + sep),
        "independent trust material required",
      );
  }
  const bytes = trustedData(manifest, trust);
  // Recreate the entire canonical manifest, including order, paths and byte counts.
  const actual = buildInventory(root);
  ensure(equal(sha256(bytes), sha256(JSON.stringify(actual) + "\n")), "release drift");
  return {
    verified: true,
    releaseId: actual.releaseId,
    target: actual.target,
    webBuildId: actual.webBuildId,
    assets: actual.files.length,
    archive: actual.archive.length,
    sql: actual.sql.length,
    previous: actual.previous,
    sha256: sha256(bytes),
  };
}
if (import.meta.main)
  await cli("verify-release", () => {
    const args = options(["root", "manifest", "sha256", "public-key", "signature"]);
    return verifyRelease(args.root, args.manifest, args);
  });
