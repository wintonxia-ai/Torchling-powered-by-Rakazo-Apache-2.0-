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

function pushHit(hits: SearchHit[], value: unknown, citations?: Map<number, string>): void {
  const source = asRecord(value);
  const row = asRecord(source?.url_citation) ?? source;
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
            : typeof row.index === "number"
              ? (citations?.get(row.index) ?? "")
              : "",
  });
}

const GENERATION = "/api/v1/services/aigc/multimodal-generation/generation";
function dashscopeSearchEndpoint(baseUrl?: string): string {
  const raw = baseUrl?.trim();
  if (!raw) return DEFAULT_ENDPOINT;
  const url = URL.parse(raw);
  if (!url) return DEFAULT_ENDPOINT;
  if (url.protocol !== "https:" || url.username || url.password) return DEFAULT_ENDPOINT;
  const host = url.hostname.toLowerCase();
  if (
    host !== "dashscope.aliyuncs.com" &&
    !host.endsWith(".dashscope.aliyuncs.com") &&
    !host.endsWith(".cn-beijing.maas.aliyuncs.com")
  )
    throw new Error("Invalid web search endpoint");
  // The native API returns indexed sources. Keep the authorized workspace origin.
  return new URL(GENERATION, url.origin).href;
}

function collectList(hits: SearchHit[], list: unknown, citations?: Map<number, string>): void {
  if (!Array.isArray(list)) return;
  for (const item of list) {
    if (typeof item === "string") {
      const url = httpUrl(item);
      if (url) hits.push({ url, title: url, snippet: "" });
      continue;
    }
    pushHit(hits, item, citations);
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

// Only use a sentence explicitly linked to a numbered source, never an arbitrary model URL.
function citedSentences(choices: unknown[]) {
  const sentences = new Map<number, string>();
  for (const choice of choices) {
    const content = asRecord(asRecord(choice)?.message)?.content;
    const text = Array.isArray(content)
      ? content
          .map((part) => asRecord(part)?.text)
          .filter((t) => typeof t === "string")
          .join("")
      : content;
    if (typeof text !== "string") continue;
    for (const line of text.split(/[。！？\n]/u)) {
      const sentence = line
        .replace(/\[ref_\d+\]/gu, "")
        .trim()
        .slice(0, 8000);
      if (!sentence) continue;
      for (const m of line.matchAll(/\[ref_(\d{1,6})\]/gu)) {
        const index = Number(m[1]);
        if (!sentences.has(index)) sentences.set(index, sentence);
      }
    }
  }
  return sentences;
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
  const choices = Array.isArray(root.choices)
    ? root.choices
    : Array.isArray(output?.choices)
      ? output.choices
      : [];
  const citations = citedSentences(choices);
  for (const list of lists) collectList(hits, list, citations);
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
  const native = URL.parse(endpoint)?.pathname === GENERATION;
  const options = { enable_source: true, forced_search: true, search_strategy: "turbo" };
  const payload = await request(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify(
      native
        ? {
            model,
            input: { messages: [{ role: "user", content: [{ text: query }] }] },
            parameters: {
              enable_search: true,
              enable_thinking: false,
              search_options: {
                ...options,
                enable_citation: true,
                citation_format: "[ref_<number>]",
              },
            },
          }
        : {
            model,
            messages: [{ role: "user", content: query }],
            enable_search: true,
            search_options: options,
          },
    ),
  });
  const root = asRecord(payload);
  if (!root || root.error || root.code) throw new Error("Invalid web search response");
  return dashscopeSearchHits(payload);
}
