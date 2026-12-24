import type { ByteSource } from "@rakazo/contracts";
import type { CsvEncoding, CsvIndex } from "./csv.worker";
import { csvWorker, stride } from "./csv.worker";
import { button } from "./xml";
import { readRange } from "./zip-reader";

export async function openCsv(
  src: ByteSource,
  size: number,
  signal: AbortSignal,
  choice?: CsvEncoding,
) {
  if (!size || size > 50 * 1024 * 1024) throw Error("CSV 文件大小超限");
  const run = csvWorker(signal);
  async function scan(override?: CsvEncoding): Promise<CsvIndex> {
    let encoding = override,
      forced = Boolean(override);
    const chunk = 256 * 1024;
    for (let pos = 0; pos < size; pos += chunk) {
      const bytes = await readRange(src, pos, Math.min(chunk, size - pos), signal);
      if (!encoding) {
        const bom =
          bytes[0] === 255 && bytes[1] === 254
            ? "utf-16le"
            : bytes[0] === 254 && bytes[1] === 255
              ? "utf-16be"
              : bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191
                ? "utf-8"
                : undefined;
        forced = Boolean(bom);
        encoding = bom ?? "utf-8";
      }
      try {
        const result = await run({ encoding, bytes, reset: pos === 0, final: pos + chunk >= size });
        if (result.index) return result.index;
      } catch (error) {
        if (!forced && error instanceof Error && error.message === "CSV_ENCODING")
          return scan("gb18030");
        throw error;
      }
    }
    throw Error("无法读取 CSV");
  }
  const index: CsvIndex = await scan(choice);
  let queue = Promise.resolve();
  function window(row: number, col: number, count: number, width: number) {
    const read = async () => {
      const base = Math.floor(row / stride),
        end = Math.ceil((row + count) / stride);
      const start = index.offsets[base] ?? size,
        stop = index.offsets[end] ?? size;
      if (stop - start > 8 * 1024 * 1024) throw Error("当前窗口数据过大");
      const bytes = await readRange(src, start, stop - start, signal);
      const result = await run({
        encoding: index.encoding,
        bytes,
        reset: true,
        final: true,
        window: { row: row - base * stride, col, count, width, delimiter: index.delimiter },
      });
      return result.cells;
    };
    const task = queue.then(read);
    queue = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  return { index, window };
}

export async function csvView(
  root: HTMLElement,
  src: ByteSource,
  size: number,
  signal: AbortSignal,
) {
  const controls = document.createElement("details"),
    status = document.createElement("summary"),
    viewport = document.createElement("div");
  root.append(controls, viewport);
  Object.assign(root.style, { display: "flex", flexDirection: "column", height: "100vh" });
  Object.assign(status.style, { padding: "8px 12px", cursor: "pointer" });
  controls.append(status);
  let session: AbortController | undefined;
  async function load(choice?: CsvEncoding) {
    controls.open = false;
    session?.abort();
    session = new AbortController();
    const active = AbortSignal.any([signal, session.signal]);
    viewport.replaceChildren();
    viewport.scrollTop = 0;
    viewport.scrollLeft = 0;
    status.textContent = " 正在索引…";
    try {
      const { index, window: read } = await openCsv(src, size, active, choice);
      active.throwIfAborted();
      const rowHeight = 26,
        colWidth = 168;
      status.textContent = `编码 ${index.encoding.toUpperCase()} · ${index.rows} 行 × ${index.columns} 列`;
      const space = document.createElement("div"),
        table = document.createElement("table");
      Object.assign(viewport.style, { overflow: "auto", flex: "1 1 auto", minHeight: "0" });
      Object.assign(space.style, {
        width: `${index.columns * colWidth}px`,
        height: `${index.rows * rowHeight}px`,
        position: "relative",
      });
      Object.assign(table.style, {
        position: "absolute",
        borderSpacing: "0",
        tableLayout: "fixed",
      });
      table.setAttribute("aria-label", "CSV 只读预览");
      space.append(table);
      viewport.append(space);
      let busy = false,
        again = false;
      async function render() {
        if (active.aborted) return;
        if (busy) {
          again = true;
          return;
        }
        busy = true;
        const row = Math.floor(viewport.scrollTop / rowHeight),
          col = Math.floor(viewport.scrollLeft / colWidth);
        const count = Math.min(100, Math.ceil(viewport.clientHeight / rowHeight) + 2),
          width = Math.min(40, Math.ceil(viewport.clientWidth / colWidth) + 2, index.columns - col);
        try {
          const cells = await read(row, col, count, width);
          active.throwIfAborted();
          Object.assign(table.style, {
            top: `${row * rowHeight}px`,
            left: `${col * colWidth}px`,
            width: `${width * colWidth}px`,
          });
          table.replaceChildren();
          for (const values of cells) {
            const tr = table.insertRow();
            for (let i = 0; i < width; i++) {
              const cell = tr.insertCell();
              cell.textContent = cell.title = values[i] ?? "";
              Object.assign(cell.style, {
                height: `${rowHeight}px`,
                padding: "0 6px",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                boxShadow: "inset -1px -1px color-mix(in srgb,currentColor 15%,transparent)",
              });
            }
          }
        } catch {
          if (!active.aborted) {
            table.replaceChildren();
            status.textContent = " 无法读取当前区域";
          }
        } finally {
          busy = false;
          if (again) {
            again = false;
            void render();
          }
        }
      }
      viewport.addEventListener("scroll", render, { signal: active });
      window.addEventListener("resize", render, { signal: active });
      controls.addEventListener("toggle", render, { signal: active });
      await render();
    } catch {
      if (!active.aborted) {
        status.textContent = " 无法解析，请尝试其他编码";
        session?.abort();
      }
    }
  }
  for (const enc of [undefined, "utf-8", "gbk", "gb18030", "utf-16le", "utf-16be"] as const)
    controls.append(button(enc?.toUpperCase() ?? "自动", () => void load(enc)));
  await load();
}
