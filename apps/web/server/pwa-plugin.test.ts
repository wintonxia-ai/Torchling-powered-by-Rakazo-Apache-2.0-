import { webDarkTokens } from "@rakazo/ui-tokens";
import type { Rolldown } from "vite";
import { describe, expect, it } from "vitest";
import { injectShell, shellFiles, webManifest } from "./pwa-plugin.js";

function chunk(fileName: string, imports: string[], css: string[] = [], isEntry = false) {
  return {
    type: "chunk",
    fileName,
    imports,
    isEntry,
    viteMetadata: { importedCss: new Set(css), importedAssets: new Set() },
  };
}

describe("PWA build", () => {
  it("precaches the shell's static graph, styles and fonts, not lazy chunks", () => {
    const bundle = {
      "assets/index.js": chunk("assets/index.js", ["assets/react.js"], ["assets/index.css"], true),
      "assets/react.js": chunk("assets/react.js", []),
      "assets/lazy.js": chunk("assets/lazy.js", ["assets/react.js"]),
      "sw.js": chunk("sw.js", [], [], true),
      "assets/index.css": { type: "asset", fileName: "assets/index.css" },
      "assets/geist.woff2": { type: "asset", fileName: "assets/geist.woff2" },
      "index.html": { type: "asset", fileName: "index.html" },
    } as unknown as Rolldown.OutputBundle;

    expect(shellFiles(bundle)).toEqual([
      "/",
      "/assets/geist.woff2",
      "/assets/index.css",
      "/assets/index.js",
      "/assets/react.js",
    ]);
  });

  it("names the cache after the build id the client-update handshake uses", () => {
    const code = "install(self,__RAKAZO_SW_PRECACHE__,__RAKAZO_SW_CACHE__)";
    expect(injectShell(code, ["/", "/assets/a.js"], "20261023113220")).toBe(
      'install(self,["/","/assets/a.js"],"rakazo-shell-20261023113220")',
    );
    expect(() => injectShell(code, [], "")).toThrow();
    expect(() => injectShell("install(self)", [], "20261023113220")).toThrow();
  });

  it("takes the manifest colors from the shared tokens", () => {
    const manifest = webManifest();
    expect(manifest).toMatchObject({
      id: "/",
      scope: "/",
      start_url: "/",
      display: "standalone",
      background_color: webDarkTokens.background,
      theme_color: webDarkTokens.background,
    });
  });

  it("keeps desktop icons separate from launcher masks and versions each file", () => {
    const { icons } = webManifest();
    for (const purpose of ["any", "maskable"] as const) {
      const group = icons.filter((icon) => icon.purpose === purpose);
      expect(group.map((icon) => icon.sizes)).toEqual(["192x192", "512x512"]);
      for (const icon of group) {
        const size = icon.sizes.split("x")[0];
        const prefix = purpose === "any" ? "/icon-transparent-" : "/icon-";
        expect(icon.src.split("?")[0]).toBe(`${prefix}${size}.png`);
        expect(icon.src).toMatch(/\?v=[a-f0-9]{16}$/);
      }
    }
  });
});
