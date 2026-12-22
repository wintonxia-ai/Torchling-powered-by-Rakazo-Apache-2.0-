import { createHash, timingSafeEqual } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { brotliDecompressSync, gunzipSync, zstdDecompressSync } from "node:zlib";

export function ensure(condition, message = "invalid release input") {
  if (!condition) throw Error(message);
}
export const sha256 = (data) => createHash("sha256").update(data).digest("hex");
export const hex = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
export function equal(a, b) {
  return hex(a) && hex(b) && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}
export function regular(file) {
  const s = lstatSync(file);
  ensure(
    s.isFile() && s.nlink === 1 && realpathSync.native(file) === resolve(file),
    "ordinary file required",
  );
  return readFileSync(file);
}
export function record(path, bytes) {
  return { path, size: bytes.length, sha256: sha256(bytes) };
}
export function scan(dir) {
  const files = [];
  function walk(folder, base) {
    ensure(
      lstatSync(folder).isDirectory() && realpathSync.native(folder) === resolve(folder),
      "directory required",
    );
    for (const name of readdirSync(folder).sort()) {
      ensure(
        !/[\\%:?#]|[. ]$/.test(name) &&
          [...name].every((ch) => ch.codePointAt(0) >= 32) &&
          !/^(\.env|stage-a-boot|release\.json|torchling-release\.json)|\.(pem|key|pfx|p12)$/i.test(
            name,
          ),
        "private or ambiguous asset",
      );
      const file = join(folder, name),
        relative = base + name;
      if (lstatSync(file).isDirectory()) {
        walk(file, relative + "/");
        continue;
      }
      const bytes = regular(file);
      ensure(!/\.map(?:\.|$|;)/i.test(name), "map forbidden");
      const ext = name.split(".").at(-1).toLowerCase();
      const decompress = new Map([
        ["gz", gunzipSync],
        ["br", brotliDecompressSync],
        ["zst", zstdDecompressSync],
        ["zstd", zstdDecompressSync],
      ]).get(ext);
      ensure(!/\.(?:br|gz|zst|zstd)\.(?:br|gz|zst|zstd)$/i.test(name), "nested compression");
      const body = decompress ? decompress(bytes, { maxOutputLength: 128 * 1024 * 1024 }) : bytes;
      const text = body.toString("latin1");
      for (const token of [
        /sourceMappingURL\s*=/i,
        /@univerjs\/telemetry/i,
        /@grpc\/grpc-js/i,
        /node:http2/i,
      ]) {
        ensure(!token.test(text), "forbidden web content " + token.source);
      }
      files.push(record(relative, bytes));
    }
  }
  walk(resolve(dir), "");
  return files;
}
export function webGate(dist = "apps/web/dist", archive) {
  const files = scan(dist);
  ensure(files.length > 0, "empty dist");
  return { files, archive: archive ? scan(archive) : [] };
}
/**
 * @template {string} S
 * @template {string} [B=never]
 * @param {S[]} strings
 * @param {B[]} [booleans]
 */
export function options(strings, booleans = []) {
  const spec = Object.fromEntries([
    ...strings.map((k) => [k, { type: "string" }]),
    ...booleans.map((k) => [k, { type: "boolean" }]),
  ]);
  const { values, tokens } = parseArgs({ options: spec, tokens: true });
  ensure(tokens.length === Object.keys(values).length, "duplicate option");
  return /** @type {Partial<Record<S, string> & Record<B, boolean>>} */ (values);
}
export async function cli(name, run) {
  try {
    console.log(JSON.stringify(await run()));
  } catch {
    console.error(JSON.stringify({ failed: name }));
    process.exitCode = 1;
  }
}
if (import.meta.main)
  await cli("web-gate", () => {
    const args = options(["dist", "archive"]);
    return webGate(args.dist, args.archive);
  });
