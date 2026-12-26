import type { AdapterContext } from "@rakazo/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWebProvider, resolveWebProviderKind } from "../../../web/web-provider-factory.js";
import { webSearchFromTool } from "../../../web/web-tools.js";
import { dashscopeSearch, dashscopeSearchHits } from "./dashscope-web.js";

const context: AdapterContext = {
  operationId: "operation",
  traceId: "trace",
  spaceId: "space",
  userId: "user",
  botId: "bot",
  signal: new AbortController().signal,
};

afterEach(() => vi.unstubAllEnvs());

describe("DashScope web search", () => {
  it("maps search_info.search_results and never invents a URL", () => {
    expect(
      dashscopeSearchHits({
        search_info: {
          search_results: [
            { title: "必应", url: "https://cn.bing.com", snippet: "搜索" },
            { title: "无链接", snippet: "只有文字" },
          ],
        },
      }),
    ).toEqual([{ url: "https://cn.bing.com/", title: "必应", snippet: "搜索" }]);
    expect(
      dashscopeSearchHits({ choices: [{ message: { content: "see https://evil.test" } }] }),
    ).toEqual([]);
    expect(
      dashscopeSearchHits({
        choices: [
          {
            message: {
              annotations: [{ title: "必应", url: "https://cn.bing.com", snippet: "搜索" }],
              citations: [{ url: "https://example.test/cite", title: "引用" }],
              content: "参见 [新闻](https://example.test/news) 与 https://evil.test",
            },
          },
        ],
      }),
    ).toEqual([
      { url: "https://cn.bing.com/", title: "必应", snippet: "搜索" },
      { url: "https://example.test/cite", title: "引用", snippet: "" },
      { url: "https://example.test/news", title: "新闻", snippet: "" },
    ]);
  });

  it("calls the compatible-mode endpoint with enable_search and the dedicated key", async () => {
    vi.stubEnv("WEB_SEARCH_DASHSCOPE_API_KEY", " dashscope-key ");
    vi.stubEnv("WEB_SEARCH_DASHSCOPE_MODEL", "qwen-plus");
    const fetchMock: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      expect(request.url).toBe(
        "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
      );
      expect(request.headers.get("authorization")).toBe("Bearer dashscope-key");
      expect(await request.json()).toEqual({
        model: "qwen-plus",
        messages: [{ role: "user", content: "今日新闻" }],
        enable_search: true,
        search_options: { enable_source: true, search_strategy: "standard" },
        extra_body: {
          enable_search: true,
          search_options: { enable_source: true, search_strategy: "standard" },
        },
      });
      return Response.json({
        search_info: {
          search_results: [{ title: "新闻", url: "https://example.test/news", snippet: "摘要" }],
        },
      });
    };
    const provider = createWebProvider(resolveWebProviderKind({ WEB_PROVIDER: "dashscope" }), {
      fetch: fetchMock,
    });
    expect(provider.describe().id).toBe("dashscope");
    expect(await webSearchFromTool(provider, context, { query: "今日新闻" })).toEqual({
      results: [{ title: "新闻", url: "https://example.test/news", snippet: "摘要" }],
    });
  });

  it("reuses DASHSCOPE_API_KEY when the search-specific key is unset", async () => {
    vi.stubEnv("WEB_SEARCH_DASHSCOPE_API_KEY", "");
    vi.stubEnv("DASHSCOPE_API_KEY", "shared-dashscope");
    const fetchMock: typeof fetch = async (_input, init) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer shared-dashscope");
      return Response.json({
        search_info: { search_results: [{ title: "A", url: "https://example.test/a" }] },
      });
    };
    await createWebProvider("dashscope", { fetch: fetchMock }).search({ query: "q" }, context);
  });

  it("accepts a call-level memory key without writing process.env", async () => {
    vi.stubEnv("WEB_SEARCH_DASHSCOPE_API_KEY", "");
    vi.stubEnv("DASHSCOPE_API_KEY", "");
    vi.stubEnv("WEB_SEARCH_API_KEY", "");
    const hits = await dashscopeSearch(
      "q",
      3,
      async (_url, init) => {
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer memory-dashscope");
        expect(process.env.DASHSCOPE_API_KEY ?? "").toBe("");
        return {
          search_info: { search_results: [{ title: "A", url: "https://example.test/a" }] },
        };
      },
      { apiKey: "memory-dashscope", model: "qwen-plus" },
    );
    expect(hits[0]?.url).toBe("https://example.test/a");
  });

  it("prefers the environment key over a call-level memory key", async () => {
    vi.stubEnv("DASHSCOPE_API_KEY", "env-dashscope");
    await dashscopeSearch(
      "q",
      3,
      async (_url, init) => {
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer env-dashscope");
        return { search_info: { search_results: [{ title: "A", url: "https://example.test/a" }] } };
      },
      { apiKey: "memory-dashscope" },
    );
  });
});
