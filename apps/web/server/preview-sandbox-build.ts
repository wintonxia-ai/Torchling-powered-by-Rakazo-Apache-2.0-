import { existsSync } from "node:fs";
import path from "node:path";
import type { Plugin as EsbuildPlugin } from "esbuild";
import { build } from "esbuild";
import type { Plugin } from "vite";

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

export const sandboxIds = ["formats", "model"] as const;
export async function buildSandbox(root: string, id: (typeof sandboxIds)[number]) {
  const dir = path.join(root, "src/components/rich-preview");
  // Partial checkouts can build the shell. A missing adapter fails closed inside the frame.
  const available = existsSync(path.join(dir, id, "index.ts"));
  const source = available
    ? `import { ${id} } from "./${id}/index.ts"; boot(${id});`
    : "boot(undefined);";
  const built = await build({
    plugins: [inlineModelWorker],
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
  return built.outputFiles[0].text;
}

export function previewSandboxBuild(): Plugin {
  let root = "";
  return {
    name: "file-preview-sandbox",
    apply: "build",
    configResolved(config) {
      root = config.root;
    },
    async generateBundle() {
      for (const id of sandboxIds) {
        this.emitFile({
          type: "asset",
          fileName: `file-preview/${id}.js`,
          source: await buildSandbox(root, id),
        });
      }
    },
  };
}
