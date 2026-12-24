import { generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { approvedAssets, cadDistribution, compileWorker } from "./cad-assets.js";
import { buildSandbox } from "./preview-sandbox-build.js";

it("requires approval as well as pinned bytes and refuses unknown keys", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "asset-"));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ format: "pem", type: "spki" }).toString();
  try {
    for (const id of ["../a", "occt-js", "ifc-js", "font-sc-112"]) {
      const message = Buffer.from(
        JSON.stringify({ version: 1, redistribution: true, assets: [id] }),
      );
      writeFileSync(path.join(dir, "approved.json"), message);
      writeFileSync(path.join(dir, "approved.sig"), sign(null, message, privateKey));
      writeFileSync(path.join(dir, "font-sc-112.bin"), Buffer.alloc(30472));
      expect(() => approvedAssets(dir, pem)).toThrow();
    }
  } finally {
    for (const name of ["approved.json", "approved.sig", "font-sc-112.bin"])
      rmSync(path.join(dir, name), { force: true });
    rmdirSync(dir);
  }
});
it("publishes no assets for missing pages and builds self-contained browser workers", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "worker-"));
  const source = path.join(dir, "extra", "eml.worker.ts");

  try {
    const empty = await cadDistribution(dir);
    expect(empty.pages).toEqual([]);
    expect(empty.files.size).toBe(0);
    mkdirSync(path.dirname(source));
    writeFileSync(source, "self.onmessage=()=>self.postMessage(1)");
    expect((await compileWorker(dir, "eml-worker")).toString()).toContain("postMessage");
    writeFileSync(source, 'fetch("https://invalid.test")');
    await expect(compileWorker(dir, "eml-worker")).rejects.toThrow();
  } finally {
    rmSync(source, { force: true });
    rmdirSync(path.dirname(source));
    rmdirSync(dir);
  }
});

it("resolves the two frozen parser graphs only in their designated workers", async () => {
  const require = createRequire(import.meta.url);
  for (const [name, id, subdir, file] of [
    ["dxf-parser", "dxf-worker", "cad2d", "dxf.worker.ts"],
    ["@kenjiuno/msgreader", "msg-worker", "extra", "msg.worker.ts"],
  ] as const) {
    const dir = mkdtempSync(path.join(tmpdir(), "parser-")),
      source = path.join(dir, subdir, file);
    mkdirSync(path.dirname(source));
    try {
      writeFileSync(
        source,
        `import parser from ${JSON.stringify(require.resolve(name))}; self.onmessage=()=>self.postMessage(typeof parser);`,
      );
      const bytes = await compileWorker(dir, id);
      expect(bytes.length).toBeGreaterThan(100);
    } finally {
      rmSync(source, { force: true });
      rmdirSync(path.dirname(source));
      rmdirSync(dir);
    }
  }
});

it("builds five real isolated pages and five closed classic workers without external engines", async () => {
  const web = path.resolve(import.meta.dirname, "..");
  const { pages, manifest, files } = await cadDistribution(web);
  expect(pages).toEqual(["cad2d", "cad3d", "bim", "cadcloud", "extra"]);
  expect(Object.keys(manifest).sort()).toEqual([
    "dxf-worker",
    "eml-worker",
    "ifc-worker",
    "msg-worker",
    "step-worker",
  ]);
  const forbidden = /\b(?:importScripts|import)\s*\(/;
  for (const id of pages) {
    const page = await buildSandbox(web, id);
    expect(page).not.toMatch(forbidden);
    expect(page).toContain(id);
    expect(page).not.toMatch(/dxf-parser|@kenjiuno\/msgreader|Buffer\.from/);
  }
  for (const item of Object.values(manifest)) {
    const script = files.get(`cad-assets/${item.sha256}.js`)?.toString();
    expect(script).toContain("postMessage");
    expect(script).not.toMatch(forbidden);
  }
}, 30000);
