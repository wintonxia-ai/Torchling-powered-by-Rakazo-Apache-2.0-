import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_EXTENSION_DIR = path.resolve(__dirname, "..");

/**
 * Resolves the workspace's pre-installed esbuild without adding any npm dependency.
 */
export async function loadEsbuild(startDir = DEFAULT_EXTENSION_DIR) {
  const candidates = [];
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: standalone extension build script outside turbo graph
  const envEsbuildPath = process.env.TORCHLING_ESBUILD_PATH;
  if (envEsbuildPath) {
    candidates.push(envEsbuildPath);
  }

  let cursor = path.resolve(startDir);
  while (true) {
    candidates.push(path.join(cursor, "node_modules", "esbuild", "lib", "main.js"));
    candidates.push(path.join(cursor, "node_modules", "esbuild"));
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      break;
    }
    cursor = parent;
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const target = candidate.endsWith(".js") ? candidate : path.join(candidate, "lib", "main.js");
      if (existsSync(target)) {
        return import(pathToFileURL(target).href);
      }
    }
  }

  const req = createRequire(import.meta.url);
  const resolved = req.resolve("esbuild");
  return import(pathToFileURL(resolved).href);
}

export async function buildExtension(options = {}) {
  const extensionDir = path.resolve(options.extensionDir ?? DEFAULT_EXTENSION_DIR);
  const outDir = path.resolve(options.outDir ?? path.join(extensionDir, "dist", "unpacked"));
  const manifestPath = path.join(extensionDir, "manifest.json");

  if (!existsSync(manifestPath)) {
    throw new Error(`manifest.json not found at ${manifestPath}`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

  const esbuild = await loadEsbuild(extensionDir);

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  await Promise.all([
    esbuild.build({
      entryPoints: [path.join(extensionDir, "src", "background", "service-worker.ts")],
      outfile: path.join(outDir, "service-worker.js"),
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "chrome116",
      sourcemap: false,
      minify: false,
      logLevel: "silent",
    }),
    esbuild.build({
      entryPoints: [path.join(extensionDir, "src", "content", "content-script.ts")],
      outfile: path.join(outDir, "content-script.js"),
      bundle: true,
      format: "iife",
      platform: "browser",
      target: "chrome116",
      sourcemap: false,
      minify: false,
      logLevel: "silent",
    }),
    esbuild.build({
      entryPoints: [path.join(extensionDir, "src", "popup", "popup.ts")],
      outfile: path.join(outDir, "popup.js"),
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "chrome116",
      sourcemap: false,
      minify: false,
      logLevel: "silent",
    }),
  ]);

  const staticFiles = [
    [manifestPath, path.join(outDir, "manifest.json")],
    [path.join(extensionDir, "src", "popup", "popup.html"), path.join(outDir, "popup.html")],
    [path.join(extensionDir, "src", "popup", "popup.css"), path.join(outDir, "popup.css")],
  ];

  for (const [src, dst] of staticFiles) {
    copyFileSync(src, dst);
  }

  return {
    outDir,
    version: manifest.version,
    files: [
      "manifest.json",
      "service-worker.js",
      "content-script.js",
      "popup.html",
      "popup.css",
      "popup.js",
    ],
  };
}

function parseArgs(argv) {
  let outDir;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--out" && argv[i + 1]) {
      outDir = argv[i + 1];
      i += 1;
    }
  }
  return { outDir };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const { outDir } = parseArgs(process.argv.slice(2));
  const result = await buildExtension({ outDir });
  process.stdout.write(
    `[torchling-chrome] Built unpacked MV3 extension v${result.version} -> ${result.outDir}\n`,
  );
  for (const file of result.files) {
    process.stdout.write(`  - ${file}\n`);
  }
}
