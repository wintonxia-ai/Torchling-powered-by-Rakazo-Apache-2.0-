/** First non-empty environment value, trimmed. Never logs the secret. */
export function firstEnv(source: NodeJS.ProcessEnv, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = source[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host === "::1") return true;
  return /^127(?:\.\d{1,3}){3}$/.test(host);
}

/** True only for the operator-configured SearXNG URL when that URL is loopback. */
export function isConfiguredLoopbackSearchUrl(
  url: string | URL,
  source: NodeJS.ProcessEnv = process.env,
): boolean {
  const target = typeof url === "string" ? URL.parse(url) : url;
  const configured = URL.parse(source.WEB_SEARCH_URL?.trim() ?? "");
  if (!target || !configured) return false;
  if (configured.protocol !== "http:" && configured.protocol !== "https:") return false;
  if (!isLoopbackHostname(configured.hostname)) return false;
  return (
    target.protocol === configured.protocol &&
    target.hostname === configured.hostname &&
    target.port === configured.port &&
    target.pathname === configured.pathname
  );
}
