import type { JsonWebSearch, WebSearchCallCredentials } from "../../../web/json-web-search.js";
import { markdownCitationHits } from "../../../web/search-citation-hits.js";
import { firstEnv } from "../../../web/web-search-env.js";

const DEFAULT_ENDPOINT = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";
const DEFAULT_MODEL = "qwen-plus";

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
  const url = httpUrl(row.url ?? row.link ?? row.source_url ?? row.uri ?? row.href);
  if (!url) return;
  hits.push({
    url,
    title:
      typeof row.title === "string" ? row.title : typeof row.name === "string" ? row.name : url,
    snippet:
      typeof row.snippet === "string"
        ? row.snippet
        : typeof row.content === "string"
          ? row.content
          : typeof row.summary === "string"
            ? row.summary
            : "",
  });
}

function dashscopeSearchEndpoint(baseUrl?: string): string {
  const raw = baseUrl?.trim();
  if (!raw) return DEFAULT_ENDPOINT;
  const url = URL.parse(raw);
  if (!url) return DEFAULT_ENDPOINT;
  if (url.protocol !== "https:" || url.username || url.password) return DEFAULT_ENDPOINT;
  const host = url.hostname.toLowerCase();
  if (host !== "dashscope.aliyuncs.com" && !host.endsWith(".dashscope.aliyuncs.com"))
    return DEFAULT_ENDPOINT;
  url.search = "";
  url.hash = "";
  if (!url.pathname.endsWith("/chat/completions"))
    url.pathname = `${url.pathname.replace(/\/$/, "")}/chat/completions`;
  return url.href;
}

function collectList(hits: SearchHit[], list: unknown): void {
  if (!Array.isArray(list)) return;
  for (const item of list) {
    if (typeof item === "string") {
      const url = httpUrl(item);
      if (url) hits.push({ url, title: url, snippet: "" });
      continue;
    }
    pushHit(hits, item);
    const row = asRecord(item);
    if (!row) continue;
    collectList(hits, row.annotations);
    collectList(hits, row.citations);
    collectList(hits, row.references);
  }
}

function collectMessageCitations(hits: SearchHit[], message: unknown): void {
  const row = asRecord(message);
  if (!row) return;
  collectList(hits, row.annotations);
  collectList(hits, row.citations);
  collectList(hits, row.references);
  hits.push(...markdownCitationHits(row.content));
}

/** Collect structured search sources and markdown citations. Never invent a URL from bare prose. */
export function dashscopeSearchHits(payload: unknown): SearchHit[] {
  const root = asRecord(payload);
  if (!root) return [];
  const hits: SearchHit[] = [];
  const output = asRecord(root.output);
  const searchInfo = asRecord(root.search_info) ?? asRecord(output?.search_info);
  const lists = [
    searchInfo?.search_results,
    searchInfo?.search_sources,
    root.search_results,
    output?.search_results,
    root.citations,
    root.references,
    output?.citations,
    output?.references,
  ];
  for (const list of lists) collectList(hits, list);
  const choices = Array.isArray(root.choices)
    ? root.choices
    : Array.isArray(output?.choices)
      ? output.choices
      : [];
  for (const choice of choices) collectMessageCitations(hits, asRecord(choice)?.message);
  const seen = new Set<string>();
  return hits.filter((hit) => {
    if (seen.has(hit.url)) return false;
    seen.add(hit.url);
    return true;
  });
}

export async function dashscopeSearch(
  query: string,
  _maxResults: number,
  request: Parameters<JsonWebSearch>[2],
  credentials?: WebSearchCallCredentials,
) {
  const key =
    firstEnv(process.env, [
      "WEB_SEARCH_DASHSCOPE_API_KEY",
      "DASHSCOPE_API_KEY",
      "WEB_SEARCH_API_KEY",
    ]) ?? credentials?.apiKey?.trim();
  if (!key)
    throw new Error("DashScope web search needs WEB_SEARCH_DASHSCOPE_API_KEY or DASHSCOPE_API_KEY");
  const model =
    firstEnv(process.env, ["WEB_SEARCH_DASHSCOPE_MODEL", "WEB_SEARCH_MODEL"]) ??
    credentials?.model?.trim() ??
    DEFAULT_MODEL;
  const endpoint =
    firstEnv(process.env, ["WEB_SEARCH_DASHSCOPE_URL"]) ??
    dashscopeSearchEndpoint(credentials?.baseUrl);
  const payload = await request(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: query }],
      enable_search: true,
      search_options: { enable_source: true, search_strategy: "standard" },
      extra_body: {
        enable_search: true,
        search_options: { enable_source: true, search_strategy: "standard" },
      },
    }),
  });
  return dashscopeSearchHits(payload);
}
