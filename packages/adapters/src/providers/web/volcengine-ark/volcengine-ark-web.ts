import type { JsonWebSearch, WebSearchCallCredentials } from "../../../web/json-web-search.js";
import { markdownCitationHits } from "../../../web/search-citation-hits.js";
import { firstEnv } from "../../../web/web-search-env.js";

const DEFAULT_ENDPOINT = "https://ark.cn-beijing.volces.com/api/v3/responses";

type SearchHit = { url: string; title?: string | null; snippet?: string | null };

function httpUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const url = URL.parse(value.trim());
  if (
    !url ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password
  )
    return undefined;
  return url.href;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function citedText(row: Record<string, unknown>, text: unknown) {
  const { start_index: start, end_index: end } = row;
  if (
    typeof text !== "string" ||
    typeof start !== "number" ||
    typeof end !== "number" ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end <= start ||
    end > text.length
  )
    return "";
  return text.slice(start, Math.min(end, start + 8000)).trim();
}

function pushHit(hits: SearchHit[], value: unknown, text?: unknown): void {
  const row = asRecord(value);
  if (!row) return;
  const url = httpUrl(row.url ?? row.link ?? row.source_url ?? row.uri ?? row.href);
  if (!url) return;
  hits.push({
    url,
    title:
      typeof row.title === "string" ? row.title : typeof row.name === "string" ? row.name : url,
    snippet:
      typeof row.snippet === "string"
        ? row.snippet
        : typeof row.text === "string"
          ? row.text
          : typeof row.content === "string"
            ? row.content
            : typeof row.summary === "string"
              ? row.summary
              : citedText(row, text),
  });
}

const citationKeys = ["annotations", "citations", "references", "sources", "search_results"];

function walk(value: unknown, hits: SearchHit[], depth = 0, sourceText?: unknown): void {
  if (depth > 8 || value == null) return;
  if (Array.isArray(value)) {
    for (const item of value) walk(item, hits, depth + 1);
    return;
  }
  const row = asRecord(value);
  if (!row) return;
  if (
    row.type === "url_citation" ||
    row.type === "web_search" ||
    row.type === "web_search_call" ||
    httpUrl(row.url) ||
    httpUrl(row.uri)
  ) {
    pushHit(hits, row, sourceText);
  }
  for (const key of citationKeys) {
    const nested = row[key];
    if (Array.isArray(nested)) {
      for (const item of nested) {
        if (typeof item === "string") {
          const url = httpUrl(item);
          if (url) hits.push({ url, title: url, snippet: "" });
        } else walk(item, hits, depth + 1, row.text);
      }
    } else if (nested && typeof nested === "object") walk(nested, hits, depth + 1);
  }
  for (const text of [row.text, row.content, row.output_text, row.summary]) {
    hits.push(...markdownCitationHits(text));
  }
  const message = asRecord(row.message);
  if (message) walk(message, hits, depth + 1);
  for (const key of Object.keys(row)) {
    if (key === "message" || citationKeys.includes(key)) continue;
    const nested = row[key];
    if (nested && typeof nested === "object") walk(nested, hits, depth + 1);
  }
}

function arkSearchEndpoint(baseUrl?: string): string {
  const raw = baseUrl?.trim();
  if (!raw) return DEFAULT_ENDPOINT;
  const url = URL.parse(raw);
  if (!url) return DEFAULT_ENDPOINT;
  if (url.protocol !== "https:" || url.username || url.password) return DEFAULT_ENDPOINT;
  const host = url.hostname.toLowerCase();
  if (host !== "volces.com" && !host.endsWith(".volces.com")) return DEFAULT_ENDPOINT;
  url.search = "";
  url.hash = "";
  let path = url.pathname.replace(/\/$/, "");
  if (path.endsWith("/chat/completions")) path = path.slice(0, -"/chat/completions".length);
  if (!path) path = "/api/v3";
  if (!path.endsWith("/responses")) path = `${path}/responses`;
  url.pathname = path || "/responses";
  return url.href;
}

/** Parse Ark Responses search citations. Never invent a URL from model prose. */
export function arkSearchHits(payload: unknown): SearchHit[] {
  const hits: SearchHit[] = [];
  walk(payload, hits);
  const seen = new Set<string>();
  return hits.filter((hit) => {
    if (seen.has(hit.url)) return false;
    seen.add(hit.url);
    return true;
  });
}

export async function arkSearch(
  query: string,
  _maxResults: number,
  request: Parameters<JsonWebSearch>[2],
  credentials?: WebSearchCallCredentials,
) {
  const key =
    firstEnv(process.env, [
      "WEB_SEARCH_ARK_API_KEY",
      "VOLCENGINE_ARK_API_KEY",
      "ARK_API_KEY",
      "WEB_SEARCH_API_KEY",
    ]) ?? credentials?.apiKey?.trim();
  if (!key)
    throw new Error("Volcengine Ark web search needs WEB_SEARCH_ARK_API_KEY or ARK_API_KEY");
  const model =
    firstEnv(process.env, ["WEB_SEARCH_ARK_MODEL", "WEB_SEARCH_MODEL"]) ??
    credentials?.model?.trim();
  if (!model)
    throw new Error("Volcengine Ark web search needs WEB_SEARCH_ARK_MODEL or WEB_SEARCH_MODEL");
  const endpoint =
    firstEnv(process.env, ["WEB_SEARCH_ARK_URL"]) ?? arkSearchEndpoint(credentials?.baseUrl);
  const payload = await request(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      input: [{ role: "user", content: query }],
      tools: [{ type: "web_search" }],
      tool_choice: { type: "web_search" },
    }),
  });
  const response = asRecord(payload);
  if (!response || response.error || response.status === "failed")
    throw new Error("Invalid web search response");
  return arkSearchHits(payload);
}

export const volcengineArkSearch = arkSearch;
