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

/** Collect markdown citations only. Bare URLs in model prose are ignored. */
export function markdownCitationHits(value: unknown): SearchHit[] {
  if (typeof value !== "string" || !value.includes("](")) return [];
  const hits: SearchHit[] = [];
  const pattern = /\[([^\]\n]{0,200})\]\((https?:\/\/[^)\s]+)\)/giu;
  for (const match of value.matchAll(pattern)) {
    const url = httpUrl(match[2]);
    if (!url) continue;
    hits.push({
      url,
      title: match[1]?.trim() || url,
      snippet: "",
    });
  }
  return hits;
}
