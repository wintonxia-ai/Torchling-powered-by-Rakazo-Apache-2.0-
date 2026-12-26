import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { AdapterContext } from "@rakazo/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWebProvider } from "../../../web/web-provider-factory.js";
import { searxngSearch } from "./searxng-web.js";

const context: AdapterContext = {
  operationId: "operation",
  traceId: "trace",
  spaceId: "space",
  userId: "user",
  signal: new AbortController().signal,
};

afterEach(() => vi.unstubAllEnvs());

async function listen(
  handler: (url: URL) => { status: number; body?: unknown; location?: string },
): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const result = handler(url);
    if (result.location) {
      response.writeHead(result.status, { location: result.location });
      response.end();
      return;
    }
    response.writeHead(result.status, { "content-type": "application/json" });
    response.end(JSON.stringify(result.body ?? {}));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

describe("SearXNG web search", () => {
  it("reaches an operator-configured loopback search URL even if fetch is public-only", async () => {
    const peer = await listen((url) => {
      expect(url.pathname).toBe("/search");
      expect(url.searchParams.get("q")).toBe("本地搜索");
      expect(url.searchParams.get("format")).toBe("json");
      return {
        status: 200,
        body: { results: [{ title: "本地", url: "https://example.test/local", content: "命中" }] },
      };
    });
    try {
      vi.stubEnv("WEB_SEARCH_URL", `${peer.origin}/search`);
      const provider = createWebProvider("searxng", {
        fetch: async () => {
          throw new Error("public-only fetch must not be used for configured loopback SearXNG");
        },
      });
      expect(await provider.search({ query: "本地搜索" }, context)).toEqual([
        { title: "本地", url: "https://example.test/local", snippet: "命中" },
      ]);
    } finally {
      await peer.close();
    }
  });

  it("refuses a redirect from the loopback search hop to another private address", async () => {
    const peer = await listen(() => ({
      status: 302,
      location: "http://10.0.0.1/search",
    }));
    try {
      vi.stubEnv("WEB_SEARCH_URL", `${peer.origin}/search`);
      await expect(
        createWebProvider("searxng").search({ query: "redirect" }, context),
      ).rejects.toThrow();
    } finally {
      await peer.close();
    }
  });

  it("still accepts an operator-configured public SearXNG hostname", async () => {
    vi.stubEnv("WEB_SEARCH_URL", "http://searxng.test/search");
    const hits = await searxngSearch("q", 3, async (url) => {
      expect(String(url)).toContain("http://searxng.test/search");
      return { results: [{ title: "Hit", url: "https://example.test/page", content: "ok" }] };
    });
    expect(hits).toEqual([
      { title: "Hit", url: "https://example.test/page", content: "ok", snippet: "ok" },
    ]);
  });
});
