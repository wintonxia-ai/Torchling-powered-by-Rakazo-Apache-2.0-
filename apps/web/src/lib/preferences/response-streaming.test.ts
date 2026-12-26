import { RESPONSE_STREAMING_STORAGE_KEY } from "@rakazo/core";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("response streaming preference", () => {
  it("defaults streaming on until a saved choice turns it off", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    });
    const { responseStreamingPreference } = await import("./response-streaming");
    expect(responseStreamingPreference.get()).toBe(true);
    responseStreamingPreference.set(false);
    expect(store.get(RESPONSE_STREAMING_STORAGE_KEY)).toBe("off");
    expect(responseStreamingPreference.get()).toBe(false);
    responseStreamingPreference.set(true);
    expect(store.get(RESPONSE_STREAMING_STORAGE_KEY)).toBe("on");
    expect(responseStreamingPreference.get()).toBe(true);
  });

  it("respects an explicitly saved off choice", async () => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === RESPONSE_STREAMING_STORAGE_KEY ? "off" : null),
      setItem: () => undefined,
    });
    const { responseStreamingPreference } = await import("./response-streaming");
    expect(responseStreamingPreference.get()).toBe(false);
  });

  it("falls back to device streaming default when account streamReplies is null and honors explicit false", async () => {
    const { resolveChatPreferences } = await import("./chat-preferences");
    expect(
      resolveChatPreferences(
        { composerModelPicker: false, streamReplies: null },
        { composerModelPicker: false, streamReplies: true },
      ),
    ).toEqual({ composerModelPicker: false, streamReplies: true });
    expect(
      resolveChatPreferences(
        { composerModelPicker: false, streamReplies: false },
        { composerModelPicker: false, streamReplies: true },
      ),
    ).toEqual({ composerModelPicker: false, streamReplies: false });
    expect(
      resolveChatPreferences(undefined, { composerModelPicker: false, streamReplies: false }),
    ).toEqual({ composerModelPicker: false, streamReplies: false });
  });
});
