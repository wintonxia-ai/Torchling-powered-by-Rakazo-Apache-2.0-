import { button, utf8 } from "./xml";
import type { ZipReader } from "./zip-reader";
export async function zipView(root: HTMLElement, zip: ZipReader, signal: AbortSignal) {
  const entries = await zip.list();
  signal.throwIfAborted();
  const files = document.createElement("div"),
    preview = document.createElement("pre");
  Object.assign(files.style, { maxHeight: "45vh", overflow: "auto" });
  preview.style.whiteSpace = "pre-wrap";
  preview.style.overflowWrap = "anywhere";
  root.append(files, preview);
  let selected: AbortController | undefined;
  async function show(path: string, size: number) {
    selected?.abort();
    selected = new AbortController();
    const active = AbortSignal.any([signal, selected.signal]);
    preview.textContent = "正在读取…";
    try {
      const data = await zip.readEntry(path, active);
      active.throwIfAborted();
      if (size <= 1024 * 1024 && !data.includes(0)) {
        try {
          preview.textContent = utf8(data);
          return;
        } catch (error) {
          if (!(error instanceof TypeError)) throw error;
        }
      }
      preview.textContent = `已校验 ${size} 字节。仅显示 1 MiB 内的 UTF-8 文本。`;
    } catch {
      if (!active.aborted) preview.textContent = "无法安全读取此项";
    }
  }
  for (const entry of entries) {
    const line = document.createElement("div");
    if (entry.directory) line.textContent = entry.path;
    else
      line.append(
        button(`${entry.path} · ${entry.size} B`, () => void show(entry.path, entry.size)),
      );
    files.append(line);
  }
}
