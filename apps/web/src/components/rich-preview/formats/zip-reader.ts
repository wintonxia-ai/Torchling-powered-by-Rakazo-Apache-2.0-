import type { ByteSource } from "@rakazo/contracts";
import { inflateEntry } from "./inflate.worker";

export type ZipEntryMeta = {
  path: string;
  name: string;
  size: number;
  compressedSize: number;
  directory: boolean;
};
type Entry = ZipEntryMeta & {
  method: number;
  flags: number;
  crc: number;
  local: number;
  end: number;
  encoded: Uint8Array;
};
const MiB = 1024 * 1024;
function valid(ok: unknown): asserts ok {
  if (!ok) throw Error("压缩包损坏或超过安全限制");
}
function numbers(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  return {
    word: (at: number) => view.getUint16(at, true),
    long: (at: number) => view.getUint32(at, true),
  };
}

export async function readRange(
  src: ByteSource,
  offset: number,
  length: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  valid(
    Number.isSafeInteger(offset) &&
      offset >= 0 &&
      Number.isSafeInteger(length) &&
      length >= 0 &&
      length <= 64 * MiB,
  );
  const data = new Uint8Array(length);
  for (let i = 0; i < length; ) {
    const n = Math.min(256 * 1024, length - i);
    const bytes = await src.read(offset + i, n, signal);
    signal.throwIfAborted();
    valid(bytes.byteLength === n);
    data.set(new Uint8Array(bytes), i);
    i += n;
  }
  return data;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
function crc32(data: Uint8Array) {
  let crc = -1;
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!;
  return ~crc >>> 0;
}
function extras(bytes: Uint8Array, start: number, end: number) {
  const { word } = numbers(bytes);
  for (let p = start; p < end; ) {
    valid(p + 4 <= end && ![1, 0x7075, 0x000d, 0x756e, 0x9901].includes(word(p)));
    p += 4 + word(p + 2);
    valid(p <= end);
  }
}
async function directory(src: ByteSource, size: number, signal: AbortSignal) {
  valid(Number.isSafeInteger(size) && size >= 22 && size < 0xffffffff);
  const length = Math.min(size, 65557),
    tail = await readRange(src, size - length, length, signal);
  const footer = numbers(tail);
  let end = length - 22;
  while (
    end >= 0 &&
    (footer.long(end) !== 0x06054b50 || end + 22 + footer.word(end + 20) !== length)
  )
    end--;
  valid(end >= 0 && footer.long(end + 4) === 0);
  const count = footer.word(end + 10),
    central = footer.long(end + 16),
    bytes = footer.long(end + 12);
  valid(
    count > 0 &&
      count <= 5000 &&
      count === footer.word(end + 8) &&
      bytes >= 46 * count &&
      bytes <= 8 * MiB &&
      central + bytes === size - length + end,
  );
  const data =
    central >= size - length
      ? tail.subarray(central - size + length, end)
      : await readRange(src, central, bytes, signal);
  const { word, long } = numbers(data);
  const entries = new Map<string, Entry>(),
    seen = new Set<string>();
  let p = 0,
    total = 0,
    compressed = 0;
  for (let i = 0; i < count; i++) {
    valid(p + 46 <= bytes && long(p) === 0x02014b50);
    const flags = word(p + 8),
      method = word(p + 10),
      crc = long(p + 16),
      packed = long(p + 20),
      expanded = long(p + 24),
      len = word(p + 28),
      local = long(p + 42),
      attr = long(p + 38);
    const next = p + 46 + len + word(p + 30);
    valid(
      len &&
        len <= 4096 &&
        next <= bytes &&
        word(p + 6) < 45 &&
        !(flags & ~0x80e) &&
        word(p + 34) === 0 &&
        (method === 8 || (method === 0 && expanded === packed)) &&
        [0, 4, 8].includes(attr >>> 28) &&
        !(attr & 0x400),
    );
    extras(data, p + 46 + len, next);
    total += expanded;
    compressed += packed;
    valid(
      expanded <= 32 * MiB &&
        total <= 128 * MiB &&
        packed <= 33 * MiB &&
        expanded <= 100 * packed &&
        total <= 100 * compressed,
    );
    const encoded = data.subarray(p + 46, p + 46 + len);
    const path = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(encoded);
    const directory = path.endsWith("/"),
      key = path.normalize("NFKC").toLowerCase().replace(/\/$/, "");
    valid(
      !seen.has(key) &&
        !/[\\:\p{Cc}]/u.test(key) &&
        key.split("/").every((s) => s && !/[. ]$/.test(s)) &&
        (attr >>> 28 !== 4 || directory) &&
        (!directory || expanded === 0),
    );
    seen.add(key);
    entries.set(path, {
      path,
      name: path,
      size: expanded,
      compressedSize: packed,
      directory,
      method,
      flags,
      crc,
      local,
      end: central,
      encoded,
    });
    p = next + word(p + 32);
  }
  valid(p === bytes);
  const order = [...entries.values()].sort((a, b) => a.local - b.local);
  for (const [index, e] of order.entries()) {
    e.end = order[index + 1]?.local ?? central;
    valid(e.local + 30 + e.encoded.length + e.compressedSize <= e.end);
  }
  return entries;
}

async function extract(src: ByteSource, e: Entry, signal: AbortSignal) {
  const { word, long } = numbers(await readRange(src, e.local, 30, signal));
  valid(
    long(0) === 0x04034b50 &&
      word(4) < 45 &&
      word(6) === e.flags &&
      word(8) === e.method &&
      word(26) === e.encoded.length,
  );
  for (const [at, value] of [
    [14, e.crc],
    [18, e.compressedSize],
    [22, e.size],
  ] as const)
    valid(long(at) === value || (e.flags & 8 && long(at) === 0));
  const n = word(26) + word(28),
    start = e.local + 30 + n,
    stop = start + e.compressedSize;
  valid(stop <= e.end);
  const meta = await readRange(src, e.local + 30, n, signal);
  valid(e.encoded.every((byte, i) => byte === meta[i]));
  extras(meta, e.encoded.length, n);
  if (e.flags & 8) {
    valid(stop + 12 <= e.end);
    const d = numbers(await readRange(src, stop, Math.min(16, e.end - stop), signal));
    const at = d.long(0) === 0x08074b50 ? 4 : 0;
    valid(
      stop + 12 + at <= e.end &&
        d.long(at) === e.crc &&
        d.long(at + 4) === e.compressedSize &&
        d.long(at + 8) === e.size,
    );
  }
  const payload = await readRange(src, start, e.compressedSize, signal);
  const result = e.method === 8 ? await inflateEntry(payload, e.size, signal) : payload;
  signal.throwIfAborted();
  valid(result.length === e.size && crc32(result) === e.crc);
  // Do not expose a second archive to any nested parser, regardless of suffix.
  valid(
    result.length < 4 || ![0x04034b50, 0x06054b50, 0x08074b50].includes(numbers(result).long(0)),
  );
  return result;
}

export function openZip(src: ByteSource, size: number, signal: AbortSignal) {
  let pending: ReturnType<typeof directory> | undefined;
  const entries = () => (pending ??= directory(src, size, signal));
  return {
    async list(): Promise<ZipEntryMeta[]> {
      signal.throwIfAborted();
      return [...(await entries()).values()].map(
        ({ path, name, size, compressedSize, directory }) => ({
          path,
          name,
          size,
          compressedSize,
          directory,
        }),
      );
    },
    async readEntry(path: string, request?: AbortSignal): Promise<Uint8Array> {
      const active = request ? AbortSignal.any([signal, request]) : signal;
      active.throwIfAborted();
      const entry = (await entries()).get(path);
      valid(entry && !entry.directory);
      return extract(src, entry, active);
    },
  };
}
export type ZipReader = ReturnType<typeof openZip>;
