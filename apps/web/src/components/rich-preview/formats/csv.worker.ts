export type CsvEncoding = "utf-8" | "utf-16le" | "utf-16be" | "gb18030" | "gbk";
export type CsvIndex = {
  rows: number;
  columns: number;
  offsets: number[];
  delimiter: number;
  encoding: CsvEncoding;
};
export type CsvRequest = {
  bytes: Uint8Array;
  encoding: CsvEncoding;
  reset: boolean;
  final: boolean;
  window?: { row: number; count: number; col: number; width: number; delimiter: number };
};
type Result = { index?: CsvIndex; cells: string[][] };
export const stride = 64;

// Self-contained for a blob worker in the opaque, networkless preview frame.
// Structural characters are ASCII and cannot be GB18030 trail bytes. Record
// offsets refer to the original bytes, including the BOM and any quoted CRLFs.
export function csvScanner(stride: number) {
  let quoted = false,
    closing = false,
    cr = false,
    start = true,
    offset = 0,
    recordStart = 0,
    row = 0,
    col = 0,
    columns = 0;
  let delimiter = 44,
    offsets: number[] = [0],
    decoder: TextDecoder;
  function sniff(bytes: Uint8Array, step: number, high: number) {
    const scores = new Map([
      [44, 0],
      [59, 0],
      [9, 0],
    ]);
    let inside = false;
    for (let i = 0; i < bytes.length; i += step) {
      const v = step === 1 ? bytes[i] : bytes[i + high] === 0 ? bytes[i + 1 - high] : undefined;
      if (v === 34) inside = !inside;
      if (inside || v === undefined) continue;
      if (v === 10 || v === 13) break;
      if (scores.has(v)) scores.set(v, scores.get(v)! + 1);
    }
    return [...scores].sort((a, b) => b[1] - a[1])[0]![0];
  }
  return ({ bytes, encoding, reset, final, window: w }: CsvRequest): Result => {
    const step = encoding.startsWith("utf-16") ? 2 : 1,
      high = encoding === "utf-16le" ? 1 : 0;
    if (bytes.length % step) throw Error("编码不完整");
    if (reset || w) {
      offset = recordStart = row = col = columns = 0;
      quoted = closing = cr = false;
      start = true;
      offsets = [0];
      delimiter = w?.delimiter ?? sniff(bytes, step, high);
      decoder = new TextDecoder(encoding, { fatal: true });
    }
    if (!w) {
      try {
        const decoded = decoder.decode(bytes, { stream: !final });
        if (decoded.includes("\0")) throw Error("CSV 含空字符");
      } catch (error) {
        if (error instanceof TypeError) throw Error("CSV_ENCODING");
        throw error;
      }
    }
    const cells: string[][] = [];
    let fieldStart = 0,
      values: string[] = [];
    function field(end: number) {
      if (w && row >= w.row && row < w.row + w.count && col >= w.col && col < w.col + w.width) {
        let value = decoder.decode(bytes.subarray(fieldStart, end));
        if (value.startsWith('"')) value = value.slice(1, -1).replaceAll('""', '"');
        values.push(value.slice(0, 4096));
      }
      if (++col > 16384) throw Error("CSV 列数过多");
      start = true;
      closing = false;
      fieldStart = end + step;
    }
    function record(end: number) {
      field(end);
      if (w && row >= w.row && row < w.row + w.count) cells.push(values);
      values = [];
      columns = Math.max(columns, col);
      col = 0;
      if (++row > 1000000) throw Error("CSV 行数过多");
      recordStart = offset + end + step;
      if (!w && row % stride === 0) offsets.push(recordStart);
    }
    let begin = 0;
    if (!offset && (!w || w.row === 0)) {
      if (
        step === 2 &&
        ((bytes[0] === 255 && bytes[1] === 254) || (bytes[0] === 254 && bytes[1] === 255))
      )
        begin = 2;
      if (encoding === "utf-8" && bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191)
        begin = 3;
    }
    for (let i = begin; i < bytes.length; i += step) {
      if (offset + i - recordStart > 1048576) throw Error("单行超过 1 MiB");
      const c = step === 1 ? bytes[i] : bytes[i + high] === 0 ? bytes[i + 1 - high] : undefined;
      if (cr) {
        cr = false;
        if (c === 10) {
          recordStart += step;
          fieldStart = i + step;
          if (!w && row % stride === 0) offsets[offsets.length - 1] = recordStart;
          continue;
        }
      }
      if (quoted) {
        if (c === 34) {
          quoted = false;
          closing = true;
        }
      } else if (c === 34 && (start || closing)) {
        start = false;
        quoted = true;
        closing = false;
      } else if (c === delimiter) field(i);
      else if (c === 13 || c === 10) {
        record(i);
        cr = c === 13;
      } else {
        if (closing || c === 34) throw Error("CSV 引号不匹配");
        start = false;
      }
    }
    if (final) {
      if (quoted) throw Error("CSV 引号未闭合");
      if (offset + bytes.length > recordStart) record(bytes.length);
    }
    offset += bytes.length;
    return {
      cells,
      index: final && !w ? { rows: row, columns, offsets, delimiter, encoding } : undefined,
    };
  };
}

export function csvWorker(signal: AbortSignal) {
  signal.throwIfAborted();
  const scan = csvScanner(stride);
  if (typeof Worker === "undefined") return async (request: CsvRequest) => scan(request);
  const code =
    "const scan=(" +
    csvScanner.toString() +
    ")(" +
    stride +
    ");onmessage=e=>{try{postMessage(scan(e.data))}catch(err){postMessage({error:err.message})}}";
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  const worker = (() => {
    try {
      return new Worker(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  let rejectPending: ((reason: unknown) => void) | undefined;
  signal.addEventListener(
    "abort",
    () => {
      worker.terminate();
      rejectPending?.(signal.reason);
    },
    { once: true },
  );
  return (request: CsvRequest) =>
    new Promise<Result>((resolve, reject) => {
      signal.throwIfAborted();
      rejectPending = reject;
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data));
      worker.onerror = () => reject(Error("CSV 解析失败"));
      worker.postMessage(request, [request.bytes.buffer]);
    });
}
