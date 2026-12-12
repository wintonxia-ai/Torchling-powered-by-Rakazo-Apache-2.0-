import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const web = fileURLToPath(new URL("../../../apps/web/public/", import.meta.url));
const mark = fileURLToPath(new URL("../assets/torchling/brand-mark.png", import.meta.url));

// Desktop icons and favicons keep their alpha. Only launcher masks need a solid tile.
export async function exportTorchlingWeb(output = web, source = mark) {
  await mkdir(join(output, "yansheng"), { recursive: true });
  const artwork = await sharp(source)
    .trim({ background: "#00000000", threshold: 4 })
    .png()
    .toBuffer();
  const frame = (size: number) =>
    sharp(artwork).resize(size, size, { fit: "contain", background: "#00000000" }).png().toBuffer();
  const save = (name: string, bytes: Buffer) => writeFile(join(output, name), bytes);
  const sizes = [16, 32, 48];
  const frames = await Promise.all(sizes.map(frame));
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  for (const [index, bytes] of frames.entries()) {
    const entry = 6 + index * 16;
    header[entry] = header[entry + 1] = sizes[index]!;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(bytes.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += bytes.length;
  }
  await save("favicon.ico", Buffer.concat([header, ...frames]));
  await save("favicon-16x16.png", frames[0]!);
  for (const name of [
    "favicon-32x32.png",
    "yansheng/torchling-tab.png",
    "yansheng/torchling-tab-clear.png",
  ])
    await save(name, frames[1]!);
  await save("favicon.png", await frame(128));
  const logo = await frame(256);
  for (const name of ["yansheng/torchling-flame-v1.png", "yansheng/sign-in-logo.png"])
    await save(name, logo);
  for (const size of [192, 512]) await save(`icon-transparent-${size}.png`, await frame(size));
  for (const [name, size] of [
    ["apple-touch-icon.png", 180],
    ["icon-192.png", 192],
    ["icon-512.png", 512],
  ] as const) {
    await sharp({ create: { width: size, height: size, channels: 4, background: "#fffaf5" } })
      .composite([{ input: await frame(Math.round(size * 0.7)), gravity: "centre" }])
      .png()
      .toFile(join(output, name));
  }
  await sharp({ create: { width: 1200, height: 630, channels: 3, background: "#fffaf5" } })
    .composite([{ input: await frame(400), gravity: "centre" }])
    .png()
    .toFile(join(output, "og-image.png"));
}
