import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { expect, it } from "vitest";

it.each([192, 512])(
  "ships transparent desktop and opaque maskable icons at %i px",
  async (size) => {
    for (const transparent of [true, false]) {
      const name = transparent ? `icon-transparent-${size}.png` : `icon-${size}.png`;
      const url = new URL(`../../../apps/web/public/${name}`, import.meta.url);
      const { data, info } = await sharp(fileURLToPath(url))
        .ensureAlpha()
        .extractChannel("alpha")
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect(info).toMatchObject({ width: size, height: size, channels: 1 });
      for (const pixel of [0, size - 1, size * (size - 1), size * size - 1]) {
        expect(data[pixel]).toBe(transparent ? 0 : 255);
      }
      expect(data[(size * size + size) / 2]).toBeGreaterThanOrEqual(250);
      if (!transparent) expect(data.every((alpha) => alpha === 255)).toBe(true);
    }
  },
);
