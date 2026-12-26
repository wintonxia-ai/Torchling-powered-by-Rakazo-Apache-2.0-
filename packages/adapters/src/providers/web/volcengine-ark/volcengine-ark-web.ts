import type { JsonWebSearch } from "../../../web/json-web-search.js";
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

function pushHit(hits: SearchHit[], value: unknown): void {
  const row = asRecord(value);
  if (!row) return;
  const url = httpUrl(row.url ?? row.link ?? row.source_url);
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
            : "",
  });
}

function walk(value: unknown, hits: SearchHit[], depth = 0): void {
  if (depth > 8 || value == null) return;
  if (Array.isArray(value)) {
    for (const item of value) walk(item, hits, depth + 1);
    return;
  }
  const row = asRecord(value);
  if (!row) return;
  if (row.type === "url_citation" || row.type === "web_search" || httpUrl(row.url)) {
    pushHit(hits, row);
  }
  for (const nested of Object.values(row)) {
    if (nested && typeof nested === "object") walk(nested, hits, depth + 1);
  }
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

export const arkSearch: JsonWebSearch = async (query, _maxResults, request) => {
  const key = firstEnv(process.env, [
    "WEB_SEARCH_ARK_API_KEY",
    "VOLCENGINE_ARK_API_KEY",
    "ARK_API_KEY",
    "WEB_SEARCH_API_KEY",
  ]);
  if (!key)
    throw new Error("Volcengine Ark web search needs WEB_SEARCH_ARK_API_KEY or ARK_API_KEY");
  const model = firstEnv(process.env, ["WEB_SEARCH_ARK_MODEL", "WEB_SEARCH_MODEL"]);
  if (!model)
    throw new Error("Volcengine Ark web search needs WEB_SEARCH_ARK_MODEL or WEB_SEARCH_MODEL");
  const endpoint = firstEnv(process.env, ["WEB_SEARCH_ARK_URL"]) ?? DEFAULT_ENDPOINT;
  const payload = await request(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      input: [{ role: "user", content: query }],
      tools: [{ type: "web_search" }],
    }),
  });
  return arkSearchHits(payload);
};
