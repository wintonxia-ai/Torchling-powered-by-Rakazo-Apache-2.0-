import { droppedTableHtmlText } from "@rakazo/contracts";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);
const raster = /^data:image\/(png|gif|jpe?g|webp);base64,([a-z\d+/]+={0,2})$/i;

export function inlineMarkdownImageSrc(url: string): string | undefined {
  const value = url.trim();
  if (value.length > 1024 * 1024) return;
  const match = raster.exec(value);
  if (!match) return;
  try {
    const head = atob(match[2]!.slice(0, 24));
    switch (match[1]!.toLowerCase()) {
      case "png":
        return head.startsWith("\x89PNG\r\n\x1a\n") ? value : undefined;
      case "gif":
        return /^GIF8[79]a/.test(head) ? value : undefined;
      case "jpg":
      case "jpeg":
        return head.startsWith("\xff\xd8\xff") ? value : undefined;
      case "webp":
        return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP" ? value : undefined;
    }
  } catch {
    return;
  }
}

export function sameImageOrigin(url: string, appOrigin: string | null) {
  if (!appOrigin || /[\\\p{Cc}\p{Cf}]/u.test(url) || url.startsWith("//")) return;
  try {
    const origin = new URL(appOrigin).origin;
    if (!url.startsWith("/") && !/^https?:\/\//i.test(url)) return;
    const parsed = new URL(url, origin);
    if (
      /^https?:$/.test(parsed.protocol) &&
      parsed.origin === origin &&
      !parsed.username &&
      !parsed.password
    )
      return parsed;
  } catch {
    return;
  }
}

// Only addressable media, never a same-origin URL forwarder or an arbitrary API route.
// Structured attachments are authorized by the existing artifact loader outside Markdown.
const mediaPath =
  /^\/(?:api\/v1\/)?(?:uploads|attachments|artifacts|generated(?:-images)?|images)\/(?:[\w-]+\/){0,4}[\w-]+(?:\.(?:png|gif|jpe?g|webp))?$/i;
const assetPath = /^\/assets\/(?:[\w-]+\/){0,4}[\w-]+\.(?:png|gif|jpe?g|webp)$/i;
const sharedImage = /^\/api\/v1\/pages\/shared\/[\w-]+\/images\/[\w-]+$/;
const chatFile = /^\/api\/v1\/torchling\/company-bots\/[\w-]+\/private-chat\/files\/[\w-]+$/;

export function markdownImageSource(url: string, appOrigin: string | null): string | undefined {
  const data = inlineMarkdownImageSrc(url);
  if (data) return data;
  const parsed = sameImageOrigin(url, appOrigin);
  if (!parsed || parsed.search || parsed.hash || url.includes("%") || url.includes("..")) return;
  if (
    [mediaPath, assetPath, sharedImage, chatFile].some((pattern) => pattern.test(parsed.pathname))
  )
    return parsed.href;
}

function literal(alt: string | null | undefined) {
  // Replacing source with a label must not turn the label into another Markdown element.
  return (alt ?? "").replace(/[\r\n]/g, " ").replace(/[\\!()[\]<>*_~|&#]/g, "\\$&");
}

function htmlAlt(value: string) {
  return literal(droppedTableHtmlText(value));
}

type Span = { start: number; end: number; value: string };

// Resolve reference definitions over the entire message before Web splits streamed
// blocks or the native view is given any source. The renderers recheck every URI.
export function filterMarkdownImages(markdown: string, origin: string | null) {
  if (!/!\[|<img\b|\]:/i.test(markdown)) return markdown;
  const edits: Span[] = [];
  const definitions = new Map<string, string>();
  const links = new Set<string>();
  try {
    const root = parser.parse(markdown);
    type Node = typeof root | (typeof root.children)[number];
    function visit(node: Node, collect: boolean) {
      if (collect) {
        if (node.type === "definition" && !definitions.has(node.identifier))
          definitions.set(node.identifier, node.url);
        if (node.type === "linkReference") links.add(node.identifier);
      } else {
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start === undefined || end === undefined) return;
        if (node.type === "image" || node.type === "imageReference") {
          const url = node.type === "image" ? node.url : definitions.get(node.identifier);
          if (!url || !markdownImageSource(url, origin))
            edits.push({ start, end, value: literal(node.alt) });
          return;
        }
        if (
          node.type === "definition" &&
          !links.has(node.identifier) &&
          !markdownImageSource(node.url, origin)
        ) {
          edits.push({ start, end, value: "" });
          return;
        }
        if (node.type === "html" && /<img\b/i.test(node.value)) {
          edits.push({
            start,
            end,
            value: node.value.replace(/<img\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, htmlAlt),
          });
          return;
        }
        if (node.type === "text") {
          // A partial destination may already have become an autolink in a sibling node.
          const raw = markdown.slice(start, end);
          const unresolved = /!\[([^\]\n]*)\]\[[^\]\n]*(?:\]|$)/g;
          for (const ref of raw.matchAll(unresolved)) {
            edits.push({
              start: start + ref.index,
              end: start + ref.index + ref[0].length,
              value: literal(ref[1]),
            });
          }
          const partial = /!\[([^\]\n]*)\]\(|<img\b/i.exec(raw);
          if (partial) {
            const from = start + partial.index;
            const lineEnd = markdown.indexOf("\n", from);
            const to = lineEnd === -1 ? markdown.length : lineEnd;
            const fragment = markdown.slice(from, to);
            if (!fragment.includes(partial[1] === undefined ? ">" : ")")) {
              edits.push({
                start: from,
                end: to,
                value: partial[1] === undefined ? htmlAlt(`${fragment}>`) : literal(partial[1]),
              });
            }
          }
        }
      }
      if ("children" in node) for (const child of node.children) visit(child, collect);
    }
    visit(root, true);
    visit(root, false);
  } catch {
    // Parser disagreement must not expose the original to a native image loader.
    return literal(markdown);
  }
  let cursor = 0;
  let result = "";
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    if (edit.start < cursor) continue;
    result += markdown.slice(cursor, edit.start) + edit.value;
    cursor = edit.end;
  }
  return result + markdown.slice(cursor);
}
