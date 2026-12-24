import { inflateBounded } from "./inflate.worker";
import { ensure, pages, surface } from "./xml";

function packBits(bytes: Uint8Array, length: number) {
  const output = new Uint8Array(length);
  let at = 0;
  for (let i = 0; i < bytes.length; ) {
    const code = bytes[i++]!;
    if (code === 128) continue;
    const n = code < 128 ? code + 1 : 257 - code;
    ensure(at + n <= length);
    if (code < 128) {
      ensure(i + n <= bytes.length);
      output.set(bytes.subarray(i, i + n), at);
      i += n;
    } else {
      ensure(i < bytes.length);
      output.fill(bytes[i++]!, at, at + n);
    }
    at += n;
  }
  ensure(at === length);
  return output;
}

function pixels(w: number, h: number) {
  ensure(w > 0 && h > 0 && w <= 16384 && h <= 16384 && w * h <= 16777216, "图片像素超出预览上限");
}

export function openTiff(data: Uint8Array) {
  ensure(data.length >= 8 && data.length <= 64 * 1024 * 1024);
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  const le = view.getUint16(0) === 0x4949;
  const word = (at: number) => view.getUint16(at, le),
    long = (at: number) => view.getUint32(at, le);
  ensure((le || view.getUint16(0) === 0x4d4d) && word(2) === 42);
  const directories: number[] = [];
  for (let p = long(4); p; ) {
    ensure(p >= 8 && p + 2 <= data.length && directories.length < 128 && !directories.includes(p));
    const count = word(p);
    ensure(count > 0 && count <= 512 && p + 6 + 12 * count <= data.length);
    directories.push(p);
    p = long(p + 2 + 12 * count);
  }
  ensure(directories.length);
  function decode(page: number) {
    const dir = directories[page];
    ensure(dir !== undefined);
    const tags = new Map<number, number>();
    for (let i = 0; i < word(dir); i++) {
      const at = dir + 2 + 12 * i;
      ensure(!tags.has(word(at)));
      tags.set(word(at), at);
    }
    function values(tag: number, max = 1) {
      const at = tags.get(tag);
      if (at === undefined) return [];
      const type = word(at + 2),
        count = long(at + 4);
      ensure((type === 3 || type === 4) && count > 0 && count <= max);
      const step = type === 3 ? 2 : 4,
        start = count * step <= 4 ? at + 8 : long(at + 8);
      ensure(start + count * step <= data.length);
      return Array.from({ length: count }, (_, i) =>
        step === 2 ? word(start + 2 * i) : long(start + 4 * i),
      );
    }
    function number(tag: number, fallback = 0) {
      return values(tag)[0] ?? fallback;
    }
    const width = number(256),
      height = number(257);
    pixels(width, height);
    const compression = number(259, 1),
      photo = number(262, -1),
      channels = number(277, 1),
      bits = values(258, 4);
    const depth = bits[0] ?? 1,
      rows = number(278, height),
      predictor = number(317, 1);
    ensure(
      rows > 0 &&
        bits.every((b) => b === depth) &&
        number(284, 1) === 1 &&
        number(274, 1) === 1 &&
        number(266, 1) === 1 &&
        (predictor === 1 || (predictor === 2 && depth === 8)) &&
        (photo === 2
          ? depth === 8 && (channels === 3 || channels === 4)
          : (photo === 0 || photo === 1) && channels === 1 && (depth === 8 || depth === 1)) &&
        [1, 32773, 8, 32946].includes(compression),
      "暂不支持此 TIFF 编码",
    );
    const count = Math.ceil(height / rows),
      offsets = values(273, count),
      sizes = values(279, count);
    ensure(offsets.length === count && sizes.length === count);
    const line = Math.ceil((width * channels * depth) / 8);
    const rgba = new Uint8ClampedArray(width * height * 4);
    let packed = 0;
    for (let strip = 0; strip < count; strip++) {
      const offset = offsets[strip]!,
        size = sizes[strip]!,
        y = strip * rows;
      const lines = Math.min(rows, height - y),
        expected = lines * line;
      packed += size;
      ensure(offset >= 8 && size > 0 && offset + size <= data.length && packed <= data.length);
      const bytes = data.subarray(offset, offset + size);
      const raw =
        compression === 1
          ? bytes
          : compression === 32773
            ? packBits(bytes, expected)
            : inflateBounded(bytes, expected, true);
      ensure(raw.length === expected);
      for (let r = 0; r < lines; r++) {
        const row = raw.subarray(r * line, (r + 1) * line);
        const decoded = predictor === 2 ? row.slice() : row;
        if (predictor === 2)
          for (let i = channels; i < line; i++) decoded[i] = decoded[i]! + decoded[i - channels]!;
        for (let x = 0; x < width; x++) {
          const dst = ((y + r) * width + x) * 4,
            src = x * channels;
          if (photo === 2) {
            rgba[dst] = decoded[src]!;
            rgba[dst + 1] = decoded[src + 1]!;
            rgba[dst + 2] = decoded[src + 2]!;
          } else {
            const gray =
              depth === 1 ? ((decoded[x >> 3]! >> (7 - (x % 8))) & 1) * 255 : decoded[x]!;
            rgba[dst] = rgba[dst + 1] = rgba[dst + 2] = photo === 0 ? 255 - gray : gray;
          }
          rgba[dst + 3] = channels === 4 ? decoded[src + 3]! : 255;
        }
      }
    }
    return { width, height, rgba };
  }
  return { count: directories.length, decode };
}

export async function tiffView(root: HTMLElement, data: Uint8Array, signal: AbortSignal) {
  const tiff = openTiff(data);
  await pages(root, tiff.count, signal, async (area, index) => {
    const { width, height, rgba } = tiff.decode(index);
    const ctx = surface(width, height);
    ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
    area.append(ctx.canvas);
  });
}

function heicBounds(data: Uint8Array) {
  const v = new DataView(data.buffer, data.byteOffset, data.length);
  ensure(data.length >= 24 && data.length <= 64 * 1024 * 1024 && v.getUint32(4) === 0x66747970);
  let dimensions = 0,
    boxes = 0;
  function walk(start: number, end: number, depth: number) {
    for (let p = start; p < end; ) {
      ensure(depth < 6 && ++boxes <= 8192 && p + 8 <= end);
      const length = v.getUint32(p) || end - p,
        type = v.getUint32(p + 4);
      ensure(length >= 8 && p + length <= end);
      if (type === 0x69737065) {
        ensure(length >= 20 && ++dimensions <= 128);
        pixels(v.getUint32(p + 12), v.getUint32(p + 16));
      }
      // meta is a FullBox. iprp and ipco contain only child boxes.
      if (type === 0x6d657461 || type === 0x69707270 || type === 0x6970636f)
        walk(p + (type === 0x6d657461 ? 12 : 8), p + length, depth + 1);
      p += length;
    }
  }
  walk(0, data.length, 0);
  ensure(dimensions, "无法确认 HEIC 尺寸");
}

export async function heicView(root: HTMLElement, data: Uint8Array, signal: AbortSignal) {
  signal.throwIfAborted();
  heicBounds(data);
  let bitmap: ImageBitmap | undefined;
  try {
    if (typeof createImageBitmap === "function")
      bitmap = await createImageBitmap(new Blob([new Uint8Array(data)], { type: "image/heic" }));
  } catch {
    signal.throwIfAborted();
  }
  if (!bitmap) {
    root.textContent = "浏览器无法解码此 HEIC 图片，请在支持 HEIC 的设备上查看。";
    return;
  }
  try {
    signal.throwIfAborted();
    pixels(bitmap.width, bitmap.height);
    const ctx = surface(bitmap.width, bitmap.height);
    ctx.drawImage(bitmap, 0, 0);
    root.append(ctx.canvas);
  } finally {
    bitmap.close();
  }
}
