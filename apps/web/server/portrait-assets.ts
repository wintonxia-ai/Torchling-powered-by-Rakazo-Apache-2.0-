import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

// Native clients consume the original data URLs. Only the web bundle needs
// separately cacheable, same-origin images; keep a single source of artwork.
export function portraitAssets(): Plugin {
  return {
    name: "torchling-portrait-assets",
    apply: "build",
    enforce: "pre",
    load(id) {
      if (!id.replaceAll("\\", "/").endsWith("/core/src/avatars/torchling-portraits.json")) return;
      const source = readFileSync(id, "utf8");
      return source.replace(
        /data:image\/png;base64,([A-Za-z0-9+/]+=*)/g,
        (_match, data: string) => {
          const png = Buffer.from(data, "base64");
          const hash = createHash("sha256").update(png).digest("hex").slice(0, 16);
          const fileName = "assets/portrait-" + hash + ".png";
          this.emitFile({ type: "asset", fileName, source: png });
          return "/" + fileName;
        },
      );
    },
  };
}
