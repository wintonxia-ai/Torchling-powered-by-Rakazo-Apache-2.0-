import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { lingui } from "@lingui/vite-plugin";
import { buildIdAt } from "@rakazo/contracts/client-build";
import {
  COMPUTER_SCREEN_PREFIX,
  COMPUTER_SCREEN_RUNTIME_PATH,
  contentSecurityPolicyFor,
} from "@rakazo/contracts/content-security-policy";
import { assertCleanWebBundleFlags } from "@rakazo/core/node/stage-a-validate";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { wuyingScreenAssets } from "../../packages/adapters/src/providers/computer/wuying/wuying-screen-assets.ts";
import { wuyingScreenPolicy } from "../../packages/adapters/src/providers/computer/wuying/wuying-screen-policy.ts";
import { createServiceLogger } from "../../packages/logging/src/env.ts";
import { apiProxy, rejectUnknownUpgrade } from "./server/api-proxy.js";
import { withInstanceThemeLink } from "./server/instance-theme.js";
import { portraitAssets } from "./server/portrait-assets.js";
import {
  attachDesktopStackProbe,
  attachNovncProxy,
  attachPreviewMiddleware,
  previewPages,
  sharedPageHeaders,
  webServerSettings,
} from "./server/preview-middleware.js";
import { buildSandbox, previewSandboxBuild } from "./server/preview-sandbox-build.js";
import { rakazoPwa } from "./server/pwa-plugin.js";
import { dedupeTldtsTrie } from "./server/tldts-trie.js";

export default defineConfig(({ command, mode }) => {
  // Names this build in every API request; the dev server has none, so the handshake stays off.
  let inventory: Record<string, unknown> = {};
  // A dynamic import cannot run until its importer and all static imports
  // are loaded. Avoid repeating those URLs in the runtime preload table.
  const loadedBy = new Map<string, Set<string>>();
  const buildId = command === "build" ? buildIdAt(new Date()) : "";
  const rootEnv = loadEnv(mode, path.resolve(import.meta.dirname, "../.."), "");
  const cert = process.env.TORCHLING_DEV_CERT;
  const key = process.env.TORCHLING_DEV_KEY;
  if (command === "serve" && Boolean(cert) !== Boolean(key))
    throw new Error("Set both TORCHLING_DEV_CERT and TORCHLING_DEV_KEY");
  const webPort = Number(process.env.WEB_PORT ?? rootEnv.WEB_PORT ?? 5173);
  const settings = webServerSettings(
    (name) => process.env[name] ?? rootEnv[name],
    createServiceLogger({ service: "rakazo-web" }),
  );
  const { api, allowedHosts, appPolicy, instanceTheme } = settings;
  // Set by the server built from this config; reusing one config object for two servers would
  // leave the last one's list.
  let proxyHosts: readonly string[] | true = [];
  const proxy = apiProxy(api, () => proxyHosts);
  if (process.env.TORCHLING_LOCAL_OPENHANDS_PORTAL === "1") {
    proxy["^/openhands-access/"] = { target: "http://127.0.0.1:18784", changeOrigin: false };
  }
  return {
    build: {
      modulePreload: {
        resolveDependencies(file, deps, { hostId, hostType }) {
          if (hostType !== "js") return deps;
          const pending = deps.filter((dep) => !loadedBy.get(hostId)?.has(dep));
          // When only the import target remains the browser already requests it
          // via import(). Keep the parallel hints for every multi-chunk graph.
          return pending.length === 1 && pending[0] === file ? [] : pending;
        },
      },
      sourcemap: mode === "development" || process.env.VITE_BUILD_SOURCEMAP === "1",
      rolldownOptions: {
        output: {
          // Keep generated URLs independent of module names that can be rejected by proxies.
          chunkFileNames: "assets/chunk-[hash].js",
          codeSplitting: {
            // Shared chunks that build schemas run before the entry chunk's body, so the Zod
            // config only lands in time when it ships inside Zod's own chunk.
            groups: [
              { name: "zod", test: /[\\/]node_modules[\\/]zod[\\/]|[\\/]src[\\/]zod-config\.ts$/ },
            ],
          },
        },
      },
    },
    define: {
      "import.meta.env.RAKAZO_BUILD": JSON.stringify(buildId),
      "import.meta.env.RAKAZO_PREVIEW_ORIGIN": JSON.stringify(settings.sandboxOrigin ?? ""),
    },
    plugins: [
      previewSandboxBuild(import.meta.dirname),
      {
        name: "deduplicate-static-module-preloads",
        apply: "build",
        generateBundle: {
          order: "pre",
          handler(_options, bundle) {
            loadedBy.clear();
            for (const entry of Object.values(bundle))
              if (entry.type === "chunk") {
                if (
                  Object.keys(entry.modules).some((file) =>
                    /(?:^|\/)node_modules\/(?:dxf-parser|@kenjiuno\/msgreader|buffer)\//.test(
                      file.replaceAll("\\", "/"),
                    ),
                  )
                )
                  throw Error("Isolated parser dependency in web application");
                loadedBy.set(entry.fileName, new Set(entry.imports));
              }
          },
        },
      },
      {
        name: "stage-a-web-inventory",
        apply: "build",
        configResolved(config) {
          const flags = Object.fromEntries(
            Object.entries({ ...rootEnv, ...config.env, ...process.env }).filter(([key]) =>
              key.startsWith("VITE_TORCHLING_"),
            ),
          );
          for (const key of Object.keys(config.define ?? {}))
            if (key.includes("VITE_TORCHLING_")) throw Error("Unexpected build flag override");
          assertCleanWebBundleFlags(flags, "production");
          inventory = flags;
        },
        writeBundle: {
          order: "post",
          sequential: true,
          handler(output, bundle) {
            if (!output.dir) throw Error("Missing web output directory");
            const files: Record<string, string> = {};
            const testFlags = new Set<string>();
            for (const [name, entry] of Object.entries(bundle)) {
              if (entry.type !== "chunk" && !name.endsWith(".js")) continue;
              const bytes = readFileSync(path.join(output.dir, name));
              for (const flag of bytes
                .toString("utf8")
                .match(/VITE_TORCHLING_(?:ISOLATED|TEST|SCRIPTED|FAKE|MOCK|DEMO)\w*/g) ?? [])
                testFlags.add(flag);
              files[name] = createHash("sha256").update(bytes).digest("hex");
            }
            const checked = { flags: inventory, testFlags: [...testFlags] };
            assertCleanWebBundleFlags(checked, "production");
            writeFileSync(
              path.join(output.dir, "stage-a-web.json"),
              JSON.stringify({ ...checked, buildId, files }),
            );
          },
        },
      },
      // Rolldown pastes tldts's suffix trie into every charCodeAt call.
      dedupeTldtsTrie(),
      portraitAssets(),
      {
        // The API reads this to name the deployed build, and a tab fetches it to confirm the
        // server already serves a newer build before it reloads.
        name: "rakazo-build-id",
        apply: "build",
        generateBundle() {
          this.emitFile({ type: "asset", fileName: "build-id", source: `${buildId}\n` });
        },
      },
      react(),
      babel({ plugins: ["@lingui/babel-plugin-lingui-macro"] }),
      lingui(),
      tailwindcss(),
      rakazoPwa(buildId),
      {
        // Dev keeps React Refresh unrestricted in app pages; screen documents always use CSP.
        name: "rakazo-content-security-policy",
        generateBundle() {
          for (const [pathname, asset] of Object.entries(wuyingScreenAssets)) {
            this.emitFile({ type: "asset", fileName: pathname.slice(1), source: asset.source });
          }
        },
        configureServer(server) {
          server.middlewares.use(
            previewPages(settings, (id) => buildSandbox(server.config.root, id)),
          );
          server.middlewares.use((req, res, next) => {
            const pathname = req.url?.split("?", 1)[0] ?? "/";
            if (pathname.startsWith(COMPUTER_SCREEN_PREFIX)) {
              res.setHeader(
                "content-security-policy",
                contentSecurityPolicyFor(pathname, appPolicy, wuyingScreenPolicy)!,
              );
              if (pathname !== COMPUTER_SCREEN_RUNTIME_PATH)
                res.setHeader("x-frame-options", "SAMEORIGIN");
            }
            const asset = Object.hasOwn(wuyingScreenAssets, pathname)
              ? wuyingScreenAssets[pathname]
              : undefined;
            if (asset) {
              res.setHeader("content-type", asset.type);
              res.end(asset.source);
              return;
            }
            next();
          });
          server.middlewares.use(sharedPageHeaders);
          if (instanceTheme) server.middlewares.use(instanceTheme);
          attachDesktopStackProbe(server, settings);
          // The hosts the running server allows, as Vite resolved them, for proxied upgrades.
          proxyHosts = server.config.server.allowedHosts;
          attachNovncProxy(server, settings);
        },
        configurePreviewServer(server) {
          server.httpServer.on("upgrade", rejectUnknownUpgrade);
          proxyHosts = server.config.preview.allowedHosts;
          const { config } = server;
          const outDir = path.resolve(config.root, config.build.outDir);
          // Returned as a post hook, so it runs after Vite's SPA fallback has resolved the page.
          return attachPreviewMiddleware(server, settings, {
            root: config.root,
            outDir,
            assetsDir: path.join(outDir, config.build.assetsDir),
            assetsUrl: `${config.base}${config.build.assetsDir}/`,
          });
        },
      },
      {
        // Without RAKAZO_THEME the page never links the theme, so the default deploy is unchanged.
        name: "rakazo-instance-theme",
        transformIndexHtml: (html) =>
          command === "serve" && instanceTheme ? withInstanceThemeLink(html) : html,
      },
    ],
    server: {
      https:
        command === "serve" && cert && key
          ? { cert: readFileSync(cert), key: readFileSync(key) }
          : undefined,
      host: cert
        ? "127.0.0.1"
        : (process.env.RAKAZO_DEV_HOST ?? rootEnv.RAKAZO_DEV_HOST ?? "127.0.0.1"),
      port: webPort,
      strictPort: true,
      allowedHosts,
      proxy,
    },
    preview: {
      host: "0.0.0.0",
      port: webPort,
      allowedHosts,
      proxy,
    },
  };
});
