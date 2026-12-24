import type { PreviewResult } from "@rakazo/contracts";
import { button, descendants, ensure, first, pages, surface, xml } from "./xml";
import type { ZipReader } from "./zip-reader";

function resolve(base: string, ref: string) {
  const path = ref.trim();
  ensure(path && !/[\\:\p{Cc}]/u.test(path));
  const segments = path.startsWith("/") ? [] : base.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") ensure(segments.pop());
    else segments.push(part);
  }
  return segments.join("/");
}
function box(text: string) {
  const values = text.trim().split(/\s+/).map(Number);
  ensure(values.length === 4 && values.every((n) => Number.isFinite(n) && Math.abs(n) <= 100000));
  return values as [number, number, number, number];
}
function article(page: Element, index: number) {
  const lines = descendants(page, "TextObject")
    .map((object) =>
      descendants(object, "TextCode")
        .map((el) => el.textContent ?? "")
        .join(""),
    )
    .filter(Boolean);
  const full = lines.join("\n"),
    part = full.slice(0, 16000).replace(/[\uD800-\uDBFF]$/, "");
  return {
    kind: "text" as const,
    page: index + 1,
    text: part,
    truncated: part.length < full.length,
  };
}
export async function openOfd(zip: ZipReader) {
  const ofd = xml(await zip.readEntry("OFD.xml"), "OFD");
  const root = resolve("", first(ofd, "DocRoot")?.textContent ?? "");
  const doc = xml(await zip.readEntry(root), "Document");
  const list = first(doc, "Pages");
  ensure(list);
  const paths = descendants(list, "Page").map((page) =>
    resolve(root, page.getAttribute("BaseLoc") ?? ""),
  );
  ensure(paths.length && paths.length <= 1000);
  const common = first(doc, "PhysicalBox")?.textContent ?? "0 0 210 297";
  const images = new Map<string, string>();
  const resources = [...descendants(doc, "PublicRes"), ...descendants(doc, "DocumentRes")];
  ensure(resources.length <= 16);
  for (const res of resources) {
    const file = resolve(root, res.textContent ?? "");
    const data = xml(await zip.readEntry(file), "Res");
    const base = data.getAttribute("BaseLoc");
    for (const media of descendants(data, "MultiMedia")) {
      const name = first(media, "MediaFile")?.textContent,
        id = media.getAttribute("ID");
      if (name && id) images.set(id, resolve(file, (base ? `${base}/` : "") + name));
      ensure(images.size <= 4096);
    }
  }
  return {
    count: paths.length,
    async page(index: number, signal: AbortSignal) {
      const path = paths[index];
      ensure(path);
      const page = xml(await zip.readEntry(path, signal), "Page");
      const area = box(first(page, "PhysicalBox")?.textContent ?? common);
      return { page, area, result: article(page, index), images };
    },
  };
}

function imageType(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const fits = (w: number, h: number) =>
    w > 0 && h > 0 && w <= 16384 && h <= 16384 && w * h <= 16777216;
  if (
    bytes.length >= 24 &&
    v.getUint32(0) === 0x89504e47 &&
    v.getUint32(4) === 0x0d0a1a0a &&
    fits(v.getUint32(16), v.getUint32(20))
  )
    return "image/png";
  if (bytes.length >= 4 && v.getUint16(0) === 0xffd8) {
    for (let i = 2; i + 9 <= bytes.length && bytes[i] === 255; ) {
      const marker = bytes[i + 1]!,
        length = v.getUint16(i + 2);
      if (length < 2 || i + 2 + length > bytes.length) break;
      if ([192, 193, 194].includes(marker) && fits(v.getUint16(i + 5), v.getUint16(i + 7)))
        return "image/jpeg";
      i += 2 + length;
    }
  }
  return undefined;
}

export async function ofdView(
  root: HTMLElement,
  zip: ZipReader,
  signal: AbortSignal,
  emit: (value: PreviewResult) => void,
) {
  const doc = await openOfd(zip);
  await pages(root, doc.count, signal, async (area, index, active) => {
    const {
      page,
      area: [left, top, width, height],
      result,
      images,
    } = await doc.page(index, active);
    ensure(width > 0 && height > 0);
    const scale = Math.min(5, 3072 / Math.max(width, height));
    const ctx = surface(Math.ceil(width * scale), Math.ceil(height * scale));
    ctx.scale(scale, scale);
    ctx.translate(-left, -top);
    ctx.fillStyle = "white";
    ctx.fillRect(left, top, width, height);
    ctx.fillStyle = "black";
    let partial = false,
      imageCount = 0,
      total = 0;
    for (const item of descendants(page, "*")) {
      const type = item.localName;
      if (!["TextObject", "ImageObject", "PathObject"].includes(type)) continue;
      active.throwIfAborted();
      const [x, y, w, h] = box(item.getAttribute("Boundary") ?? "0 0 0 0");
      if (type === "TextObject") {
        const size = Number(item.getAttribute("Size") || 4);
        ensure(size > 0 && size < 1000);
        ctx.font = `${size}px sans-serif`;
        for (const run of descendants(item, "TextCode")) {
          const dx = Number(run.getAttribute("X") || 0),
            dy = Number(run.getAttribute("Y") || size);
          ctx.fillText(run.textContent ?? "", x + dx, y + dy);
        }
      } else if (type === "PathObject") {
        const commands = first(item, "AbbreviatedData")?.textContent ?? "";
        if (commands.length > 65536 || !/^[MLBQCA0-9eE.,+\s-]+$/.test(commands)) {
          partial = true;
          continue;
        }
        const path = new Path2D(commands.replaceAll("C", "Z").replaceAll("B", "C"));
        ctx.save();
        ctx.translate(x, y);
        ctx.lineWidth = Number(item.getAttribute("LineWidth") || 0.25);
        if (item.getAttribute("Fill") === "true") ctx.fill(path);
        if (item.getAttribute("Stroke") !== "false") ctx.stroke(path);
        ctx.restore();
      } else {
        const file = images.get(item.getAttribute("ResourceID") ?? "");
        if (!file || ++imageCount > 32 || typeof createImageBitmap === "undefined") {
          partial = true;
          continue;
        }
        const bytes = await zip.readEntry(file, active);
        total += bytes.length;
        ensure(total <= 64 * 1024 * 1024);
        const mime = imageType(bytes);
        if (!mime) {
          partial = true;
          continue;
        }
        let bitmap: ImageBitmap;
        try {
          bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: mime }));
        } catch {
          active.throwIfAborted();
          partial = true;
          continue;
        }
        try {
          active.throwIfAborted();
          ctx.drawImage(bitmap, x, y, w, h);
        } finally {
          bitmap.close();
        }
      }
    }
    const note = document.createElement("p");
    note.textContent =
      (result.text.trim()
        ? result.truncated
          ? "本页文字已截断。"
          : ""
        : "本页没有可提取文字，可能为扫描页。") +
      "字体和版式为近似显示，签章未显示或验证。" +
      (partial ? "部分图形或图片未显示。" : "");
    if (result.text.trim())
      area.append(
        button(`将第 ${result.page} 页文字加入 AI 草稿`, () => {
          if (!active.aborted) emit(result);
        }),
      );
    area.append(note, ctx.canvas);
  });
}
