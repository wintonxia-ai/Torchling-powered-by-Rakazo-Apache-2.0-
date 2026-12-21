// Materialize only the approved guide. The complete catalog stays outside runtime packages.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import releases from "./guide-releases.json" with { type: "json" };

const source = new URL("../../../skills/catalog.v1.json", import.meta.url);
const asset = new URL(
  "../../../../packages/adapters/src/tools/torchling-skill-guide.json",
  import.meta.url,
);

export async function verifiedGuide(write = false) {
  const { guide, guideDigest } = JSON.parse(await readFile(source, "utf8"));
  const { title, digests } = releases;
  assert(typeof guide === "string" && guide.trim() && title.trim(), "empty guide");
  assert(
    digests.every((d) => /^[0-9a-f]{64}$/.test(d)) && new Set(digests).size === digests.length,
  );
  assert(guideDigest === digests.at(-1), "catalog release not approved");
  assert(createHash("sha256").update(guide).digest("hex") === guideDigest, "guide digest mismatch");
  const expected = { title, digests, guide };
  if (write) {
    const formatted =
      digests.length === 1
        ? `{\n${Object.entries(expected)
            .map(([key, value]) => `  "${key}": ${JSON.stringify(value)}`)
            .join(",\n")}\n}`
        : JSON.stringify(expected, null, 2);
    await writeFile(asset, `${formatted}\n`, "utf8");
  }
  const actual = JSON.parse(await readFile(asset, "utf8"));
  assert(JSON.stringify(actual) === JSON.stringify(expected), "stale packaged guide");
  return { guide, guideDigest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  assert(!args.length || (args.length === 1 && args[0] === "--write"), "expected [--write]");
  const { guide, guideDigest } = await verifiedGuide(args.length === 1);
  console.log("guide verified", Buffer.byteLength(guide), guideDigest);
}
