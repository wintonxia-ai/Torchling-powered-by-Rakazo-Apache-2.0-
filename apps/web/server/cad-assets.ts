import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import type { CadAssetId } from "@rakazo/contracts/cad-preview";
import { build } from "esbuild";

const pins = {
  "occt-js": {
    file: "dist/occt-import-js.js",
    size: 96871,
    sha256: "3fb44ce11d00611f9b3f3c5775d520ebab48930c1f08279b7b1316f05f0d3379",
  },
  "occt-wasm": {
    file: "dist/occt-import-js.wasm",
    size: 7604031,
    sha256: "33391fc9d94ea5c869a6718488bf0a9a464222bac9bdc764dfe1690cef281952",
  },
  "ifc-js": {
    file: "web-ifc-api.js",
    size: 6146968,
    sha256: "1de7dbdc6d21addb5ed617ecc0c932830fba8713b290505dd84c0d0836cdb494",
  },
  "ifc-wasm": {
    file: "web-ifc.wasm",
    size: 1721836,
    sha256: "401f95450d584a8ccacfa7f59572c520e92c87cac3c5842479a7af2a9ecb7569",
  },
  "font-sc-108": {
    file: "files/noto-sans-sc-108-400-normal.woff2",
    size: 34144,
    sha256: "b1a0d456ebff097f0ef909ea1d0680a993ee018e0c8a319c77576abacdccc22c",
  },
  "font-sc-112": {
    file: "files/noto-sans-sc-112-400-normal.woff2",
    size: 30472,
    sha256: "6624c02437475caaf043f015208ef74c74e8fe8633d54ae1d5fc3a9ed38e7ea0",
  },
  "font-sc-113": {
    file: "files/noto-sans-sc-113-400-normal.woff2",
    size: 30996,
    sha256: "f2fd94429f722da169fb4b0a3a132ef5bf92d0b0aa3ae3426006446d50994c36",
  },
  "font-sc-114": {
    file: "files/noto-sans-sc-114-400-normal.woff2",
    size: 30712,
    sha256: "d58ca6082d43993a894bcee72181b98527d3ef003099ba61146e3df4883a7be2",
  },
  "font-sc-116": {
    file: "files/noto-sans-sc-116-400-normal.woff2",
    size: 28120,
    sha256: "5744f8001a3e231990bd1fe87b080bdd4b4d0e658c84a3bcdb5555e57e32661a",
  },
  "font-sc-117": {
    file: "files/noto-sans-sc-117-400-normal.woff2",
    size: 27864,
    sha256: "bf7c1b4b8b0d1110c761720b977d237d350130d29db48aea0bc5189f572dad3d",
  },
  "font-sc-118": {
    file: "files/noto-sans-sc-118-400-normal.woff2",
    size: 24720,
    sha256: "b6be37866f0d950777a6ce2ab417aba11acc3c52786072b0d760da2a277cd248",
  },
  "font-sc-119": {
    file: "files/noto-sans-sc-119-400-normal.woff2",
    size: 41288,
    sha256: "190237c828b2ea0f076bd1a4a1e6bbd7365e56a5ef837042e35763585250b3ac",
  },
} as const;
const workers = {
  "dxf-worker": "cad2d/dxf.worker.ts",
  "step-worker": "cad3d/step.worker.ts",
  "ifc-worker": "bim/ifc.worker.ts",
  "msg-worker": "extra/msg.worker.ts",
  "eml-worker": "extra/eml.worker.ts",
} as const;
const versions: Record<string, string> = {
  "dxf-parser": "1.1.2",
  loglevel: "1.9.2",
  "@kenjiuno/msgreader": "1.29.0",
  "iconv-lite": "0.6.3",
  "safer-buffer": "2.1.2",
  buffer: "6.0.3",
  "base64-js": "1.5.1",
  ieee754: "1.2.1",
  string_decoder: "1.3.0",
  "safe-buffer": "5.2.1",
};
export const cadPages = ["cad2d", "cad3d", "bim", "cadcloud", "extra"] as const;
function requireValid(ok: unknown): asserts ok {
  if (!ok) throw Error("Invalid CAD distribution");
}
const digest = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
function regular(file: string, limit: number) {
  const stat = lstatSync(file);
  requireValid(
    stat.isFile() &&
      stat.nlink === 1 &&
      !stat.isSymbolicLink() &&
      realpathSync.native(file) === path.resolve(file) &&
      stat.size <= limit,
  );
  const b = readFileSync(file);
  requireValid(b.length === stat.size);
  return b;
}

export function approvedAssets(folder?: string, key?: string) {
  const approved = new Map<CadAssetId, Buffer>();
  if (!folder && !key) return approved;
  requireValid(
    folder &&
      key &&
      path.isAbsolute(folder) &&
      realpathSync.native(folder) === path.resolve(folder) &&
      !lstatSync(folder).isSymbolicLink(),
  );
  const publicKey = createPublicKey(key);
  const message = regular(path.join(folder, "approved.json"), 16384);
  requireValid(
    publicKey.asymmetricKeyType === "ed25519" &&
      verify(null, message, publicKey, regular(path.join(folder, "approved.sig"), 64)),
  );
  const record = JSON.parse(message.toString("utf8"));
  requireValid(
    record.version === 1 &&
      record.redistribution === true &&
      Array.isArray(record.assets) &&
      record.assets.length > 0,
  );
  const expected = new Set(["approved.json", "approved.sig"]);
  for (const id of record.assets) {
    requireValid(typeof id === "string" && Object.hasOwn(pins, id));
    const name = id as keyof typeof pins;
    // The upstream IFC loader still uses the network. A rebuilt loader needs new reviewed pins.
    requireValid(!name.startsWith("ifc-") && !approved.has(name));
    const { size, sha256 } = pins[name],
      file = `${name}.bin`;
    const data = regular(path.join(folder, file), size);
    requireValid(data.length === size && digest(data) === sha256);
    expected.add(file);
    approved.set(name, data);
  }
  requireValid(
    readdirSync(folder).every((f) => expected.has(f)) &&
      approved.has("occt-js") === approved.has("occt-wasm"),
  );
  return approved;
}

function checkDependency(file: string, id: string) {
  if (file.startsWith("(disabled):")) {
    requireValid(id === "msg-worker" && file === "(disabled):stream");
    return;
  }
  const dep = file.replaceAll("\\", "/").split("/node_modules/").at(-1);
  if (dep === undefined || (dep === file.replaceAll("\\", "/") && !dep.startsWith("node_modules/")))
    return;
  const name = dep.replace(/^node_modules\//, "").match(/^(?:@[^/]+\/)?[^/]+/)?.[0];
  requireValid(
    name &&
      Object.hasOwn(versions, name) &&
      (id === "dxf-worker"
        ? ["dxf-parser", "loglevel"].includes(name)
        : id === "msg-worker" && !["dxf-parser", "loglevel"].includes(name)),
  );
  const dir = path.resolve(file).replaceAll("\\", "/").split(`/node_modules/${name}/`)[0]!;
  const data = JSON.parse(
    readFileSync(path.join(dir, "node_modules", name, "package.json"), "utf8"),
  );
  requireValid(
    data.name === name &&
      data.version === versions[name] &&
      ["MIT", "Apache-2.0", "BSD-3-Clause", "ISC"].includes(data.license),
  );
}

export async function compileWorker(dir: string, id: keyof typeof workers) {
  const entry = path.join(dir, workers[id]);
  requireValid(!lstatSync(entry).isSymbolicLink());
  const result = await build({
    entryPoints: [entry],
    platform: "browser",
    format: "iife",
    bundle: true,
    target: "es2022",
    metafile: true,
    write: false,
    minify: true,
    legalComments: "inline",
    logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const [file] = result.outputFiles;
  // iconv-lite's disabled streaming shim quotes an example inside a diagnostic.
  // Ignore just that literal. Actual import edges are still checked below.
  const diagnostic = `"iconv-lite Streaming API is not enabled. Use iconv.enableStreamingAPI(require('stream')); to enable it."`;
  requireValid(
    file &&
      result.outputFiles.length === 1 &&
      file.contents.length <= 4 * 1048576 &&
      !/\b(?:eval|Function|importScripts|fetch|require|import)\s*\(|\b(?:XMLHttpRequest|WebSocket|SharedWorker|EventSource)\b|node:(?:fs|child_process)/.test(
        id === "msg-worker" ? file.text.replace(diagnostic, "") : file.text,
      ),
  );
  for (const [source, info] of Object.entries(result.metafile.inputs)) {
    checkDependency(source, id);
    requireValid(
      !info.imports.some(
        (i) => i.external || i.kind === "dynamic-import" || i.kind === "require-resolve",
      ),
    );
  }
  return Buffer.from(file.contents);
}
export async function cadDistribution(root: string, folder?: string, key?: string) {
  const dir = path.join(root, "src/components/rich-preview");
  const pages = cadPages.filter((id) => existsSync(path.join(dir, id, "index.ts")));
  const files = new Map<string, Buffer>();
  const manifest: Partial<Record<CadAssetId, { size: number; sha256: string; mime: string }>> = {};
  const list = approvedAssets(folder, key);
  for (const name of Object.keys(workers)) {
    const id = name as keyof typeof workers;
    const entry = workers[id];
    if (!pages.some((page) => entry.startsWith(`${page}/`))) continue;
    // The isolated entry is first-party code. The separate loader and WASM still require approval.
    list.set(id, await compileWorker(dir, id));
  }
  const audit = [];
  for (const [id, data] of list) {
    const adapter =
      id.startsWith("font-") || id === "dxf-worker"
        ? "cad2d"
        : id.startsWith("ifc-")
          ? "bim"
          : id.startsWith("occt-") || id === "step-worker"
            ? "cad3d"
            : "extra";
    if (!pages.includes(adapter)) continue;
    const suffix = id.startsWith("font-") ? "woff2" : id.endsWith("-wasm") ? "wasm" : "js";
    const mime =
      suffix === "woff2"
        ? "font/woff2"
        : suffix === "wasm"
          ? "application/wasm"
          : "text/javascript";
    const sha256 = digest(data);
    files.set(`cad-assets/${sha256}.${suffix}`, data);
    manifest[id] = { size: data.length, mime, sha256 };
    const worker = id.endsWith("-worker");
    audit.push({
      id,
      adapter,
      ...manifest[id],
      source: worker ? workers[id as keyof typeof workers] : pins[id as keyof typeof pins].file,
      version: worker ? "v1.13.5" : suffix === "woff2" ? "5.3.2" : "0.0.23",
      revision: worker
        ? digest(readFileSync(path.join(dir, workers[id as keyof typeof workers])))
        : suffix === "woff2"
          ? "v41"
          : "c2148e54b456b571238d35cac037d304053d64b2",
      build: worker ? "esbuild browser iife es2022" : "verbatim",
      license: worker ? "NOTICE" : suffix === "woff2" ? "OFL-1.1" : "LGPL-2.1",
      distribution: "docs/torchling/v1135-cad-dependencies.md",
    });
  }
  if (audit.length) files.set("cad-assets/manifest.json", Buffer.from(JSON.stringify(audit)));
  return { files, manifest, pages };
}
