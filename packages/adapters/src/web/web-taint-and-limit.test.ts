import type { AdapterContext } from "@rakazo/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeWebProvider } from "../providers/web/fake/fake-web.js";
import {
  clearWebSearchSlot,
  hasTrackedWebSearchRun,
  MAX_TRACKED_RUNS as MAX_TRACKED_SEARCH_RUNS,
  MAX_WEB_SEARCH_CALLS_PER_RUN,
  resetWebSearchTracking,
  takeWebSearchSlot,
  trackedWebSearchRunCount,
  WEB_SEARCH_LIMIT_MESSAGE,
} from "./web-search-limit.js";
import { assertSafeWebUrl } from "./web-ssrf.js";
import {
  clearWebTaint,
  isWebTainted,
  MAX_TRACKED_RUNS as MAX_TRACKED_TAINT_RUNS,
  markWebTaint,
  resetWebTaintTracking,
  trackedWebTaintRunCount,
} from "./web-taint.js";
import { webFetchFromTool, webSearchFromTool } from "./web-tools.js";

const RUN_ID = "run-web";

afterEach(() => {
  clearWebTaint(RUN_ID);
  clearWebSearchSlot(RUN_ID);
  resetWebSearchTracking();
  resetWebTaintTracking();
  vi.unstubAllEnvs();
});

function webContext(runId = RUN_ID): AdapterContext {
  return {
    operationId: runId,
    traceId: runId,
    spaceId: "space",
    userId: "user",
    runId,
    signal: new AbortController().signal,
  };
}

function fakeSearchProvider() {
  const provider = new FakeWebProvider();
  provider.searchHits = [{ title: "Hit", url: "https://example.test/page", snippet: "ok" }];
  return provider;
}

describe("web taint, rate limit, and SSRF", () => {
  it("records source web after search or fetch without reading Stage-A policy files", async () => {
    const searchProvider = fakeSearchProvider();
    const search = vi.spyOn(searchProvider, "search");
    expect(await webSearchFromTool(searchProvider, webContext(), { query: "政策" })).toEqual({
      results: [{ title: "Hit", url: "https://example.test/page", snippet: "ok" }],
    });
    expect(search).toHaveBeenCalledTimes(1);
    expect(isWebTainted(RUN_ID)).toBe(true);

    clearWebTaint(RUN_ID);
    const fetchProvider = fakeSearchProvider();
    await webFetchFromTool(fetchProvider, webContext(), { url: "https://example.test/page" });
    expect(isWebTainted(RUN_ID)).toBe(true);
  });

  it("caps web_search at five calls per run", async () => {
    const provider = fakeSearchProvider();
    const search = vi.spyOn(provider, "search");
    const context = webContext();
    for (let i = 0; i < MAX_WEB_SEARCH_CALLS_PER_RUN; i += 1) {
      const result = await webSearchFromTool(provider, context, { query: `q${i}` });
      expect(result).toMatchObject({ results: expect.any(Array) });
    }
    const blocked = await webSearchFromTool(provider, context, { query: "again" });
    expect(blocked).toEqual({ error: WEB_SEARCH_LIMIT_MESSAGE });
    expect(search).toHaveBeenCalledTimes(MAX_WEB_SEARCH_CALLS_PER_RUN);
  });

  it("evicts the oldest tracked run once search and taint maps exceed 4096", () => {
    expect(MAX_TRACKED_SEARCH_RUNS).toBe(4096);
    expect(MAX_TRACKED_TAINT_RUNS).toBe(4096);
    for (let i = 0; i < MAX_TRACKED_SEARCH_RUNS; i += 1) {
      takeWebSearchSlot(webContext(`run-${i}`));
      markWebTaint(`run-${i}`);
    }
    expect(trackedWebSearchRunCount()).toBe(MAX_TRACKED_SEARCH_RUNS);
    expect(trackedWebTaintRunCount()).toBe(MAX_TRACKED_TAINT_RUNS);
    takeWebSearchSlot(webContext(`run-${MAX_TRACKED_SEARCH_RUNS}`));
    markWebTaint(`run-${MAX_TRACKED_TAINT_RUNS}`);
    expect(trackedWebSearchRunCount()).toBe(MAX_TRACKED_SEARCH_RUNS);
    expect(trackedWebTaintRunCount()).toBe(MAX_TRACKED_TAINT_RUNS);
    expect(hasTrackedWebSearchRun("run-0")).toBe(false);
    expect(isWebTainted("run-0")).toBe(false);
    expect(hasTrackedWebSearchRun("run-1")).toBe(true);
    expect(isWebTainted("run-1")).toBe(true);
    expect(hasTrackedWebSearchRun(`run-${MAX_TRACKED_SEARCH_RUNS}`)).toBe(true);
    expect(isWebTainted(`run-${MAX_TRACKED_TAINT_RUNS}`)).toBe(true);
  });

  it("keeps web_fetch SSRF refusing loopback, RFC1918, and metadata", async () => {
    const resolve = async () => [{ address: "203.0.113.10", family: 4 as const }];
    await expect(assertSafeWebUrl("https://127.0.0.1/x", resolve)).rejects.toThrow();
    await expect(assertSafeWebUrl("http://10.0.0.1/x", resolve)).rejects.toThrow();
    await expect(
      assertSafeWebUrl("http://169.254.169.254/latest/meta-data", resolve),
    ).rejects.toThrow();
  });
});
