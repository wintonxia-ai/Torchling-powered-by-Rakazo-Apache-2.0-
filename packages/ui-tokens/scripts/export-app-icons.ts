import { mkdir, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = new URL("../../../", import.meta.url);
const path = (name: string) => fileURLToPath(new URL(name, root));
const sources = "packages/ui-tokens/assets/app-icons";

const variants = (await readdir(path(sources)))
  .filter((file) => file.endsWith(".png"))
  .map((file) => ({ id: file.slice(0, -4), square: path(`${sources}/${file}`) }));

await mkdir(path("apps/web/public/app-icons"), { recursive: true });
for (const { id, square } of variants) {
  await sharp(square)
    .resize(128)
    .webp({ quality: 88 })
    .toFile(path(`apps/web/public/app-icons/${id}.webp`));
}
