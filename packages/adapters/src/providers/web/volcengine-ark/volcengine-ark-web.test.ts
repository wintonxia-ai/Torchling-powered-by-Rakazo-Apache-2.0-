import type { AdapterContext } from "@rakazo/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWebProvider, resolveWebProviderKind } from "../../../web/web-provider-factory.js";
import { webSearchFromTool } from "../../../web/web-tools.js";
import { arkSearchHits, volcengineArkSearch } from "./volcengine-ark-web.js";

const context: AdapterContext = {
  operationId: "operation",
  traceId: "trace",
  spaceId: "space",
  userId: "user",
  botId: "bot",
  signal: new AbortController().signal,
};

afterEach(() => vi.unstubAllEnvs());

describe("Volcengine Ark web search", () => {
  it("parses url_citation sources and never invents a URL", () => {
    expect(
      arkSearchHits({
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: "see the page",
                annotations: [
                  { type: "url_citation", title: "公示", url: "https://www.gsxt.gov.cn" },
                  { type: "url_citation", title: "无地址" },
                ],
              },
            ],
          },
        ],
      }),
    ).toEqual([{ url: "https://www.gsxt.gov.cn/", title: "公示", snippet: "" }]);
    expect(arkSearchHits({ output_text: "visit https://evil.test now" })).toEqual([]);
    expect(
      arkSearchHits({
        output: [
          {
            type: "web_search_call",
            action: { sources: [{ title: "企查查", url: "https://www.qcc.com" }] },
          },
        ],
        references: [{ uri: "https://example.test/ref", title: "参考" }],
      }),
    ).toEqual([
      { url: "https://example.test/ref", title: "参考", snippet: "" },
      { url: "https://www.qcc.com/", title: "企查查", snippet: "" },
    ]);
    expect(
      arkSearchHits({
        choices: [
          {
            message: {
              citations: [{ url: "https://example.test/cite", title: "引用" }],
              content: "见 [公示](https://www.gsxt.gov.cn) 与 https://evil.test",
            },
          },
        ],
      }),
    ).toEqual([
      { url: "https://example.test/cite", title: "引用", snippet: "" },
      { url: "https://www.gsxt.gov.cn/", title: "公示", snippet: "" },
    ]);
  });

  it("visits nested citation lists once and keeps the first source for the URL", () => {
    const source = { url: "https://example.test/article", title: "Original" };
    const visit = vi.fn(() => [source]);
    const references = {
      get citations() {
        return visit();
      },
    };
    const hits = arkSearchHits({
      message: { annotations: [references] },
      output: [{ ...source, title: "Duplicate" }],
    });
    expect(hits).toEqual([{ ...source, snippet: "" }]);
    expect(visit).toHaveBeenCalledOnce();
  });

  it("calls the Responses API with web_search and the Ark alias", async () => {
    vi.stubEnv("WEB_SEARCH_ARK_API_KEY", " ark-key ");
    vi.stubEnv("WEB_SEARCH_ARK_MODEL", "ep-search");
    const fetchMock: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      expect(request.url).toBe("https://ark.cn-beijing.volces.com/api/v3/responses");
      expect(request.headers.get("authorization")).toBe("Bearer ark-key");
      expect(await request.json()).toEqual({
        model: "ep-search",
        input: [{ role: "user", content: "企查查" }],
        tools: [{ type: "web_search" }],
        tool_choice: { type: "web_search" },
      });
      return Response.json({
        output: [
          {
            type: "web_search_call",
            action: {
              sources: [{ title: "企查查", url: "https://www.qcc.com", snippet: "企业查询" }],
            },
          },
        ],
      });
    };
    const provider = createWebProvider(resolveWebProviderKind({ WEB_PROVIDER: "ark" }), {
      fetch: fetchMock,
    });
    expect(provider.describe().id).toBe("volcengine-ark");
    expect(await webSearchFromTool(provider, context, { query: "企查查" })).toEqual({
      results: [{ title: "企查查", url: "https://www.qcc.com/", snippet: "企业查询" }],
    });
  });

  it("reuses ARK_API_KEY when the search-specific key is unset", async () => {
    vi.stubEnv("WEB_SEARCH_ARK_API_KEY", "");
    vi.stubEnv("ARK_API_KEY", "shared-ark");
    vi.stubEnv("WEB_SEARCH_MODEL", "ep-fallback");
    const fetchMock: typeof fetch = async (_input, init) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer shared-ark");
      return Response.json({
        output: [
          { annotations: [{ type: "url_citation", url: "https://example.test/a", title: "A" }] },
        ],
      });
    };
    await createWebProvider("volcengine-ark", { fetch: fetchMock }).search({ query: "q" }, context);
  });

  it("strips a trailing /chat/completions and URL noise before appending /responses", async () => {
    vi.stubEnv("WEB_SEARCH_ARK_API_KEY", "");
    vi.stubEnv("ARK_API_KEY", "");
    vi.stubEnv("WEB_SEARCH_ARK_MODEL", "");
    vi.stubEnv("WEB_SEARCH_MODEL", "");
    vi.stubEnv("WEB_SEARCH_ARK_URL", "");
    const hits = await volcengineArkSearch(
      "q",
      3,
      async (url) => {
        expect(String(url)).toBe("https://ark.cn-beijing.volces.com/api/v3/responses");
        return {
          output: [{ annotations: [{ type: "url_citation", url: "https://example.test/a" }] }],
        };
      },
      {
        apiKey: "memory-ark",
        model: "ep-memory",
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3/chat/completions?foo=1#bar",
      },
    );
    expect(hits[0]?.url).toBe("https://example.test/a");
  });

  it("accepts a call-level memory key and model without writing process.env", async () => {
    vi.stubEnv("WEB_SEARCH_ARK_API_KEY", "");
    vi.stubEnv("ARK_API_KEY", "");
    vi.stubEnv("WEB_SEARCH_ARK_MODEL", "");
    vi.stubEnv("WEB_SEARCH_MODEL", "");
    const hits = await volcengineArkSearch(
      "q",
      3,
      async (_url, init) => {
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer memory-ark");
        expect(JSON.parse(String(init?.body)).model).toBe("ep-memory");
        expect(process.env.ARK_API_KEY ?? "").toBe("");
        return {
          output: [{ annotations: [{ type: "url_citation", url: "https://example.test/a" }] }],
        };
      },
      { apiKey: "memory-ark", model: "ep-memory" },
    );
    expect(hits[0]?.url).toBe("https://example.test/a");
  });
});
