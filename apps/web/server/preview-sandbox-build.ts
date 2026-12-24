import { existsSync } from "node:fs";
import path from "node:path";
import type { Plugin as EsbuildPlugin } from "esbuild";
import { build } from "esbuild";
import type { Plugin } from "vite";
import { cadDistribution, cadPages } from "./cad-assets.js";

// Vite's worker query is not interpreted by esbuild. Compile it as a closed
// classic worker so the only script on the page remains the hashed IIFE.
const inlineModelWorker: EsbuildPlugin = {
  name: "inline-model-worker",
  setup(builder) {
    builder.onResolve({ filter: /^\.\/model\.worker\?worker&inline$/ }, ({ resolveDir }) => ({
      path: path.join(resolveDir, "model.worker.ts"),
      namespace: "inline-model-worker",
    }));
    builder.onLoad({ filter: /.*/, namespace: "inline-model-worker" }, async ({ path }) => {
      const { outputFiles } = await build({
        entryPoints: [path],
        bundle: true,
        platform: "browser",
        target: "es2022",
        format: "iife",
        write: false,
        minify: true,
        legalComments: "inline",
      });
      const [file] = outputFiles;
      if (!file || outputFiles.length !== 1) throw Error("Expected a self-contained model worker");
      return {
        contents: `export default class ModelWorker extends Worker {
          constructor() {
            const url = URL.createObjectURL(new Blob([${JSON.stringify(file.text)}], {type:"text/javascript"}));
            try { super(url); } finally { URL.revokeObjectURL(url); }
          }
        }`,
      };
    });
  },
};

export const sandboxIds = ["formats", "model", ...cadPages] as const;
export async function buildSandbox(root: string, id: (typeof sandboxIds)[number]) {
  const dir = path.join(root, "src/components/rich-preview");
  // Partial checkouts can build the shell. A missing adapter fails closed inside the frame.
  const available = existsSync(path.join(dir, id, "index.ts"));
  const source = available
    ? `import { ${id} } from "./${id}/index.ts"; boot(${id});`
    : "boot(undefined);";
  const built = await build({
    plugins: [inlineModelWorker],
    metafile: true,
    stdin: {
      contents: `import { boot } from "./sandbox/entry.ts";${source}`,
      resolveDir: dir,
      loader: "ts",
    },
    bundle: true,
    platform: "browser",
    target: "es2022",
    format: "iife",
    jsx: "automatic",
    write: false,
    minify: true,
    legalComments: "inline",
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env.RAKAZO_PREVIEW_ORIGIN": '""',
    },
    supported: { "inline-script": true },
  });
  if (built.outputFiles.length !== 1 || !built.outputFiles[0])
    throw Error("Expected a self-contained preview bundle");
  const code = built.outputFiles[0].text;
  if (
    cadPages.some((page) => page === id) &&
    (!available ||
      /\b(?:importScripts|import)\s*\(/.test(code) ||
      Object.entries(built.metafile.inputs).some(
        ([file, info]) =>
          /(?:^|\/)node_modules\/(?:dxf-parser|@kenjiuno\/msgreader|buffer)\//.test(
            file.replaceAll("\\", "/"),
          ) || info.imports.some((edge) => edge.external || edge.kind === "dynamic-import"),
      ))
  )
    throw Error("Expected an isolated CAD page");
  return code;
}

export function previewSandboxBuild(
  webRoot: string = path.resolve(import.meta.dirname, ".."),
): Plugin {
  let distribution: Awaited<ReturnType<typeof cadDistribution>>;
  let root = "";
  return {
    name: "file-preview-sandbox",
    apply: "build",
    async config() {
      distribution = await cadDistribution(
        webRoot,
        process.env.TORCHLING_CAD_ASSET_DIR,
        process.env.TORCHLING_CAD_APPROVAL_KEY,
      );
      return {
        define: {
          __TORCHLING_CAD__: JSON.stringify({
            pages: distribution.pages,
            manifest: distribution.manifest,
          }),
        },
      };
    },
    configResolved(config) {
      root = config.root;
    },
    async generateBundle() {
      for (const [fileName, source] of distribution.files)
        this.emitFile({ type: "asset", fileName, source });
      for (const id of ["formats", "model", ...distribution.pages] as const) {
        this.emitFile({
          type: "asset",
          fileName: `file-preview/${id}.js`,
          source: await buildSandbox(root, id),
        });
      }
    },
  };
}
