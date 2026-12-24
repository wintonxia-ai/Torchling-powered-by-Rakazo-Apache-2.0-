import DOMPurify from "dompurify";
import { ensure, surface, xml } from "./xml";

const ns = "http://www.w3.org/2000/svg";
const tags = [
  "svg",
  "g",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "path",
  "text",
  "tspan",
  "title",
  "desc",
];
const attributes = [
  "x",
  "y",
  "x1",
  "x2",
  "y1",
  "y2",
  "height",
  "width",
  "viewBox",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "d",
  "points",
  "fill",
  "stroke",
  "fill-rule",
  "fill-opacity",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-opacity",
  "opacity",
  "transform",
  "font-size",
  "text-anchor",
  "dx",
  "dy",
];

export function sanitizeSvg(data: string | Uint8Array) {
  const input = xml(data, "svg");
  ensure(!input.namespaceURI || input.namespaceURI === ns);
  // Pass an inert XML node, never a string parsed as HTML.
  const clean = DOMPurify.sanitize(input, {
    ALLOWED_TAGS: [...tags, "#text"],
    ALLOWED_ATTR: attributes.map((a) => a.toLowerCase()),
    KEEP_CONTENT: false,
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });
  const top = clean.firstElementChild;
  ensure(top?.localName === "svg");
  let elements = 0,
    budget = 0;
  function copy(source: Element, depth: number) {
    ensure(++elements <= 10000 && depth <= 64);
    const dest = document.createElementNS(ns, source.localName);
    for (const attr of Array.from(source.attributes)) {
      const { name, value } = attr;
      if (attr.namespaceURI || !attributes.includes(name)) continue;
      if (name === "fill" || name === "stroke") {
        if (!/^(?:#[0-9a-f]{3,8}|[a-z]{1,24}|rgba?\([\d., %]+\))$/i.test(value)) continue;
      } else if (name === "transform") {
        if (
          !/^(?:(?:matrix|translate|rotate|scale|skewX|skewY)\([0-9eE.,+\s-]+\)[,\s]*)+$/.test(
            value,
          )
        )
          continue;
      } else if (!/^[a-z0-9.,%+\s-]+$/i.test(value)) continue;
      budget += value.length;
      ensure(budget <= 2 * 1024 * 1024);
      dest.setAttribute(name, value);
    }
    for (const child of Array.from(source.childNodes)) {
      if (child.nodeType === 3) dest.append(document.createTextNode(child.textContent ?? ""));
      if (
        child instanceof Element &&
        tags.includes(child.localName) &&
        (!child.namespaceURI || child.namespaceURI === ns)
      )
        dest.append(copy(child, depth + 1));
    }
    return dest;
  }
  const result = copy(top, 0);
  const box = result
    .getAttribute("viewBox")
    ?.trim()
    .split(/[,\s]+/)
    .map(Number);
  const w = Number.parseFloat(result.getAttribute("width") ?? "") || box?.[2] || 800;
  const h = Number.parseFloat(result.getAttribute("height") ?? "") || box?.[3] || 600;
  ensure(w > 0 && h > 0 && Number.isFinite(w + h));
  const scale = Math.min(1, 4096 / Math.max(w, h));
  const width = Math.ceil(w * scale),
    height = Math.ceil(h * scale);
  if (!box) result.setAttribute("viewBox", `0 0 ${w} ${h}`);
  result.setAttribute("width", String(width));
  result.setAttribute("height", String(height));
  return { source: new XMLSerializer().serializeToString(result), width, height };
}

export async function svgView(root: HTMLElement, data: Uint8Array, signal: AbortSignal) {
  const { source, width, height } = sanitizeSvg(data);
  const image = new Image();
  const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml" }));
  const abort = () => image.removeAttribute("src");
  signal.addEventListener("abort", abort, { once: true });
  try {
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    const ctx = surface(width, height);
    ctx.drawImage(image, 0, 0, width, height);
    root.append(ctx.canvas);
  } finally {
    signal.removeEventListener("abort", abort);
    URL.revokeObjectURL(url);
  }
}
