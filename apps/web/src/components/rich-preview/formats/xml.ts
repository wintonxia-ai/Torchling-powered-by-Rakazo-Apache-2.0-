export function ensure(value: unknown, message = "文件损坏或超出预览限制"): asserts value {
  if (!value) throw Error(message);
}
export function utf8(bytes: Uint8Array) {
  ensure(bytes.length <= 8 * 1024 * 1024);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
export function xml(data: string | Uint8Array, root?: string) {
  const text = typeof data === "string" ? data : utf8(data);
  ensure(
    text.length <= 8 * 1024 * 1024 &&
      !/<!\s*(?:DOCTYPE|ENTITY)\b|<\?xml-stylesheet\b/i.test(text) &&
      !text.includes("\0"),
  );
  let tags = 0;
  for (const c of text) if (c === "<") ensure(++tags <= 50000);
  const doc = new DOMParser().parseFromString(text, "application/xml");
  ensure(!doc.doctype && !doc.getElementsByTagNameNS("*", "parsererror").length);
  ensure(!root || doc.documentElement.localName === root);
  return doc.documentElement;
}
export function descendants(parent: Element, name: string) {
  return Array.from(parent.getElementsByTagNameNS("*", name));
}
export function first(parent: Element, name: string) {
  return parent.getElementsByTagNameNS("*", name)[0];
}
export function button(label: string, action: () => void) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.onclick = action;
  element.style.margin = "4px";
  return element;
}
export function surface(width: number, height: number) {
  ensure(
    Number.isInteger(width) &&
      Number.isInteger(height) &&
      width > 0 &&
      height > 0 &&
      width <= 16384 &&
      height <= 16384 &&
      width * height <= 16777216,
  );
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.style.maxWidth = "100%";
  canvas.style.height = "auto";
  canvas.style.display = "block";
  const context = canvas.getContext("2d");
  ensure(context, "当前浏览器不支持画布");
  return context;
}

export async function pages(
  root: HTMLElement,
  count: number,
  signal: AbortSignal,
  draw: (area: HTMLElement, index: number, active: AbortSignal) => Promise<void>,
) {
  ensure(count > 0 && count <= 1000);
  const controls = document.createElement("div"),
    number = document.createElement("span"),
    view = document.createElement("div");
  const prev = button("上一页", () => void show(index - 1)),
    next = button("下一页", () => void show(index + 1));
  let index = 0,
    current: AbortController | undefined;
  if (count > 1) {
    controls.append(prev, number, next);
    root.append(controls);
  }
  root.append(view);
  async function show(n: number) {
    if (signal.aborted || n < 0 || n >= count) return;
    current?.abort();
    current = new AbortController();
    const active = AbortSignal.any([current.signal, signal]);
    index = n;
    prev.disabled = n === 0;
    next.disabled = n === count - 1;
    number.textContent = `第 ${index + 1} / ${count} 页`;
    view.replaceChildren("正在读取…");
    const area = document.createElement("div");
    try {
      await draw(area, index, active);
      active.throwIfAborted();
      view.replaceChildren(area);
    } catch (error) {
      if (active.aborted) return;
      if (count === 1) throw error;
      view.replaceChildren("此页无法预览");
    }
  }
  await show(0);
}
