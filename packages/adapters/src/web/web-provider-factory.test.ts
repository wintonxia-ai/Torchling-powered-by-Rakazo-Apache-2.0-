import type { AdapterContext } from "@rakazo/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWebProvider, resolveWebProviderKind } from "./web-provider-factory.js";

const context: AdapterContext = {
  operationId: "operation",
  traceId: "trace",
  spaceId: "space",
  userId: "user",
  signal: new AbortController().signal,
};

afterEach(() => vi.unstubAllEnvs());

describe("web provider factory fallbacks", () => {
  it("resolves ark to volcengine-ark and keeps comma fallbacks", async () => {
    expect(resolveWebProviderKind({ WEB_PROVIDER: "ark" })).toBe("volcengine-ark");
    vi.stubEnv("WEB_SEARCH_ARK_API_KEY", "ark-key");
    vi.stubEnv("WEB_SEARCH_ARK_MODEL", "ep-search");
    vi.stubEnv("WEB_SEARCH_DASHSCOPE_API_KEY", "dashscope-key");
    const calls: string[] = [];
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("volces.com")) return new Response("busy", { status: 503 });
      if (url.includes("dashscope.aliyuncs.com")) {
        return Response.json({
          search_info: {
            search_results: [
              { title: "备用", url: "https://example.test/fallback", snippet: "ok" },
            ],
          },
        });
      }
      throw new Error(`unexpected ${url}`);
    };
    const provider = createWebProvider("volcengine-ark,dashscope", { fetch: fetchMock });
    expect(provider.describe().id).toBe("volcengine-ark");
    expect(await provider.search({ query: "q" }, context)).toEqual([
      { title: "备用", url: "https://example.test/fallback", snippet: "ok" },
    ]);
    expect(calls[0]).toContain("volces.com");
    expect(calls[1]).toContain("dashscope.aliyuncs.com");
  });

  it("reports dashscope and volcengine-ark as keyed and not sharing WEB_SEARCH_API_KEY", () => {
    expect(createWebProvider("dashscope").describe().capabilities.keyless).toBe(false);
    expect(createWebProvider("volcengine-ark").describe().capabilities.keyless).toBe(false);
    expect(createWebProvider("searxng").describe().capabilities.keyless).toBe(true);
    expect(() => createWebProvider("dashscope,brave")).not.toThrow();
    expect(() => createWebProvider("volcengine-ark,exa")).not.toThrow();
    expect(() => createWebProvider("brave,exa")).toThrow("WEB_SEARCH_API_KEY");
  });
});
