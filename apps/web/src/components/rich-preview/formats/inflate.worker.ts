import { AsyncInflate, Inflate, Unzlib } from "fflate";

// A single small push can expand roughly a thousand-fold. Feed the worker
// only after it drains, and never append an oversized output to the result.
const step = 4096;
export function inflateBounded(data: Uint8Array, limit: number, zlib = false) {
  const output = new Uint8Array(limit);
  let offset = 0;
  const stream = zlib ? new Unzlib() : new Inflate();
  stream.ondata = (part) => {
    if (part.length > limit - offset) throw Error("展开数据超过上限");
    output.set(part, offset);
    offset += part.length;
  };
  if (!data.length) throw Error("压缩流为空");
  for (let i = 0; i < data.length; i += step)
    stream.push(data.subarray(i, i + step), i + step >= data.length);
  return output.subarray(0, offset);
}

export async function inflateEntry(
  data: Uint8Array,
  size: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  signal.throwIfAborted();
  if (typeof Worker === "undefined") return inflateBounded(data, size);
  if (!data.length) throw Error("压缩流为空");
  return new Promise((resolve, reject) => {
    const output = new Uint8Array(size);
    let offset = 0,
      cursor = 0;
    const stream = new AsyncInflate();
    const stop = () => {
      stream.terminate();
      signal.removeEventListener("abort", onAbort);
      clearTimeout(timer);
    };
    const onAbort = () => {
      stop();
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      stop();
      reject(Error("解压超时"));
    }, 30000);
    signal.addEventListener("abort", onAbort, { once: true });
    stream.ondata = (error, part, final) => {
      if (error || part.length > size - offset) {
        stop();
        reject(error ?? Error("展开数据超过上限"));
        return;
      }
      output.set(part, offset);
      offset += part.length;
      if (final) {
        stop();
        resolve(output.subarray(0, offset));
      }
    };
    function feed() {
      if (cursor >= data.length) return;
      const chunk = data.slice(cursor, cursor + step);
      cursor += chunk.length;
      try {
        stream.push(chunk, cursor === data.length);
      } catch (error) {
        stop();
        reject(error);
      }
    }
    stream.ondrain = feed;
    feed();
  });
}
