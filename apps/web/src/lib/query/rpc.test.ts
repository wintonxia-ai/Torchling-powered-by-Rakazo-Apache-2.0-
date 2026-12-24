import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bindNavigationSession,
  gatewayRejection,
  navigationAccess,
  navigationSignal,
} from "../../shell-v3/navigation-cache.js";
import {
  clearSpaceSelection,
  createSpaceRpc,
  leaveUnavailableSpace,
  recheckSessionOnUnauthorized,
  rpc,
  rpcForSpace,
  SPACE_SELECTED_EVENT,
  selectedSpaceId,
  selectSpace,
} from "./rpc.js";

const notify = vi.hoisted(() => vi.fn());
vi.mock("../auth/auth", () => ({ authClient: { $store: { notify } } }));

afterEach(() => {
  vi.unstubAllGlobals();
  notify.mockClear();
});

describe("signed-out responses", () => {
  it("rechecks the session when the server answers 401, and only then", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ json: { code: "UNAUTHORIZED", status: 401 } }, { status: 401 }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(rpc.me()).rejects.toMatchObject({ status: 401 });
    expect(notify).toHaveBeenCalledWith("$sessionSignal");

    notify.mockClear();
    fetch.mockImplementation(async () =>
      Response.json({ json: { code: "INTERNAL_SERVER_ERROR", status: 500 } }, { status: 500 }),
    );
    await expect(rpc.me()).rejects.toMatchObject({ status: 500 });
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("unavailable space", () => {
  function browser(selected: string, spaces: string[] | null) {
    const items = new Map([["rakazo:space-id", selected]]);
    const reload = vi.fn();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => items.set(key, value),
        removeItem: (key: string) => items.delete(key),
      },
      location: { origin: "http://app.example", reload },
    });
    const fetch = vi.fn(async (_request: Request, init?: RequestInit) => {
      if (!spaces)
        return Response.json({ json: { code: "UNAUTHORIZED", status: 401 } }, { status: 401 });
      expect(new Headers(init?.headers).has("x-rakazo-space-id")).toBe(false);
      return Response.json({
        json: {
          activeOrganizationId: "personal",
          organizations: [
            {
              id: "personal",
              name: "Personal",
              defaultSpaceId: "home",
              spaceIds: spaces,
              canManage: true,
              role: "owner",
              memberCount: 1,
            },
            {
              id: "work",
              name: "Work",
              defaultSpaceId: "work-home",
              spaceIds: ["work-home"],
              canManage: true,
              role: "owner",
              memberCount: 1,
            },
            {
              id: "team",
              name: "Team",
              defaultSpaceId: "team-home",
              spaceIds: ["team-home"],
              canManage: false,
              role: "member",
              memberCount: 2,
            },
          ],
        },
      });
    });
    vi.stubGlobal("fetch", fetch);
    return { items, reload };
  }

  it("drops a space the user is no longer in and reloads", async () => {
    const { items, reload } = browser("space-gone", ["home"]);
    items.set("rakazo:org-spaces", JSON.stringify({ work: "work-home" }));
    await leaveUnavailableSpace("space-gone");
    expect(items.has("rakazo:space-id")).toBe(false);
    expect(items.get("rakazo:org-spaces")).toBe(JSON.stringify({ work: "work-home" }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("recovers from a 401 on the shell's space-bound client", async () => {
    const { items, reload } = browser("space-gone", ["home"]);
    const fetch = vi.mocked(globalThis.fetch);
    const list = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (request, init) =>
      new Headers(init?.headers).get("x-rakazo-space-id") === "space-gone"
        ? Response.json({ json: { code: "UNAUTHORIZED", status: 401 } }, { status: 401 })
        : list(request, init),
    );
    await expect(createSpaceRpc("space-gone").me()).rejects.toMatchObject({ status: 401 });
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(items.has("rakazo:space-id")).toBe(false);
  });

  it("keeps a space the user still has, and keeps it when signed out", async () => {
    for (const spaces of [["home", "space-a"], null]) {
      const { items, reload } = browser("space-a", spaces);
      await leaveUnavailableSpace("space-a");
      expect(items.get("rakazo:space-id")).toBe("space-a");
      expect(reload).not.toHaveBeenCalled();
    }
  });

  it("keeps a space in an organization the user is only a member of", async () => {
    const { items, reload } = browser("team-home", ["home"]);
    await leaveUnavailableSpace("team-home");
    expect(items.get("rakazo:space-id")).toBe("team-home");
    expect(reload).not.toHaveBeenCalled();
  });

  it("keeps a space that belongs to another of the user's organizations", async () => {
    const { items, reload } = browser("work-home", ["home"]);
    await leaveUnavailableSpace("work-home");
    expect(items.get("rakazo:space-id")).toBe("work-home");
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("space selection storage", () => {
  it("reports localStorage write failures without throwing", () => {
    const localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota exceeded");
      },
      removeItem: () => {
        throw new Error("quota exceeded");
      },
    };
    vi.stubGlobal("window", { localStorage, dispatchEvent: () => true });
    vi.stubGlobal("localStorage", localStorage);

    expect(selectSpace("space-support")).toBe(false);
    expect(() => clearSpaceSelection()).not.toThrow();
    expect(selectedSpaceId()).toBeNull();
  });

  it("announces a new selection so per-organization state reloads", () => {
    const items = new Map<string, string>();
    const dispatchEvent = vi.fn(() => true);
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => items.set(key, value),
        removeItem: (key: string) => items.delete(key),
      },
      dispatchEvent,
    });

    expect(selectSpace("space-support")).toBe(true);
    expect(dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: SPACE_SELECTED_EVENT }),
    );
  });

  it("treats an already-persisted selection as success when writes fail", () => {
    const localStorage = {
      getItem: (key: string) => (key === "rakazo:space-id" ? "space-support" : null),
      setItem: () => {
        throw new Error("quota exceeded");
      },
      removeItem: vi.fn(),
    };
    vi.stubGlobal("window", { localStorage, dispatchEvent: () => true });
    vi.stubGlobal("localStorage", localStorage);

    expect(selectSpace("space-support")).toBe(true);
    expect(selectSpace("space-other")).toBe(false);
  });

  it("reports when a space selection was persisted", () => {
    const setItem = vi.fn();
    const localStorage = { getItem: () => null, setItem, removeItem: vi.fn() };
    vi.stubGlobal("window", { localStorage, dispatchEvent: () => true });
    vi.stubGlobal("localStorage", localStorage);

    expect(selectSpace("space-support")).toBe(true);
    expect(setItem).toHaveBeenCalledWith("rakazo:space-id", "space-support");
  });
});

describe("shell RPC space isolation", () => {
  it.each([rpc, createSpaceRpc("space-a")])(
    "passes the caller's cancellation signal directly to fetch",
    async (client) => {
      const controller = new AbortController();
      const fetch = vi.fn(async (_request: Request, _init: RequestInit) =>
        Response.json({ json: {} }),
      );
      vi.stubGlobal("fetch", fetch);

      await client.me(undefined, { signal: controller.signal });

      const signal = fetch.mock.calls[0]?.[1].signal;
      expect(signal).toBe(controller.signal);
      controller.abort("thread retired");
      expect(signal?.aborted).toBe(true);
      expect(signal?.reason).toBe("thread retired");
    },
  );

  it.each(["space-a", null])(
    "keeps async follow-up requests in the original space %s after selection changes",
    async (originalSpace) => {
      let selected = originalSpace;
      vi.stubGlobal("window", {
        location: { origin: "https://example.test", pathname: "/app" },
        localStorage: { getItem: () => selected },
      });
      const fetch = vi.fn(async (_input: Request, _init: RequestInit) =>
        Response.json({ json: {} }),
      );
      vi.stubGlobal("fetch", fetch);
      const shellRpc = createSpaceRpc(selectedSpaceId());
      await shellRpc.me();
      selected = "space-b";
      // For example, an upload continues after reading a file or awaiting another RPC.
      await shellRpc.artifacts.create({
        botId: "bot-a",
        name: "example.txt",
        mimeType: "text/plain",
        contentBase64: "ZXhhbXBsZQ==",
      });
      await rpc.me();
      const headers = fetch.mock.calls.map((call) => {
        const init = call[1];
        return new Headers(init.headers).get("x-rakazo-space-id");
      });
      expect(headers).toEqual([originalSpace, originalSpace, "space-b"]);
    },
  );

  it.each([createSpaceRpc, rpcForSpace])(
    "honours a space a call names explicitly with %s",
    async (clientForSpace) => {
      vi.stubGlobal("window", {
        location: { origin: "https://example.test", pathname: "/app" },
        localStorage: { getItem: () => "space-a" },
      });
      const fetch = vi.fn(async (_input: Request, _init: RequestInit) =>
        Response.json({ json: {} }),
      );
      vi.stubGlobal("fetch", fetch);
      const shellRpc = clientForSpace("space-a");
      await shellRpc.me(undefined, { context: { spaceId: "space-b" } });
      await shellRpc.me(undefined, { context: { spaceId: null } });
      await shellRpc.me();
      const headers = fetch.mock.calls.map((call) =>
        new Headers(call[1].headers).get("x-rakazo-space-id"),
      );
      expect(headers).toEqual(["space-b", null, "space-a"]);
    },
  );
});

describe("space-bound clients", () => {
  function stubSelection(selected: string) {
    const localStorage = {
      getItem: (key: string) => (key === "rakazo:space-id" ? selected : null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    const sent: Array<string | null> = [];
    vi.stubGlobal("window", {
      localStorage,
      location: { origin: "http://test", pathname: "/app" },
    });
    vi.stubGlobal("localStorage", localStorage);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (request: Request, init?: RequestInit) => {
        sent.push(new Headers(init?.headers ?? request.headers).get("x-rakazo-space-id"));
        return Response.json({ json: null });
      }),
    );
    return sent;
  }

  it("sends its own space whichever space is selected", async () => {
    const sent = stubSelection("space-selected");
    await rpcForSpace("space-other").usage.summary();
    await rpc.usage.summary();
    expect(sent).toEqual(["space-other", "space-selected"]);
  });

  it("reuses one client per space", () => {
    expect(rpcForSpace("space-a")).toBe(rpcForSpace("space-a"));
    expect(rpcForSpace("space-a")).not.toBe(rpcForSpace("space-b"));
  });
});

it.each([401, 403, 404])(
  "isolates favicon HTTP %i without resetting the active space",
  async (status) => {
    bindNavigationSession("member", "org");
    try {
      const before = navigationAccess();
      const signal = navigationSignal();
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ json: {} }, { status })),
      );
      await expect(rpc.links.favicon({ origin: "https://example.org" })).resolves.toEqual({
        icon: null,
      });
      // The client is a dynamic oRPC proxy. This baseline only types favicon.
      const links = rpc.links as typeof rpc.links & {
        preview: (input: { url: string }) => Promise<unknown>;
      };
      await expect(links.preview({ url: "https://example.org" })).resolves.toBeNull();
      expect(navigationAccess()).toBe(before);
      expect(signal?.aborted).toBe(false);
      expect(notify).not.toHaveBeenCalled();
    } finally {
      bindNavigationSession(null, null);
    }
  },
);
for (const [label, call] of [
  ["session", () => rpc.me()],
  ["workspace", () => rpc.spaces.list()],
  ["bot", () => rpc.bots.get({ botId: "bot" })],
  ["thread", () => rpc.threads.get({ botId: "bot" })],
  ["members", () => rpc.organizations.members.list({ organizationId: "org" })],
] as const) {
  it.each([401, 403])("still clears authorized data for " + label + " HTTP %i", async (status) => {
    bindNavigationSession("member", "org");
    try {
      const signal = navigationSignal();
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ json: { code: "SESSION_REVOKED", status } }, { status })),
      );
      await expect(call()).rejects.toMatchObject({ status });
      expect(navigationAccess().blocked).toBe(status);
      expect(signal?.aborted).toBe(true);
    } finally {
      bindNavigationSession(null, null);
    }
  });
}

it("keeps a gateway refusal local and exposes only safe copy to the composer", async () => {
  bindNavigationSession("member", "org");
  try {
    const before = navigationAccess();
    recheckSessionOnUnauthorized(403);
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response("<html>blocked</html>", {
          status: 403,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    );
    await expect(rpc.threads.send({ botId: "bot", text: "500kW/1MWh" })).rejects.toMatchObject({
      status: 403,
      message: gatewayRejection,
    });
    await expect(rpc.me()).rejects.toMatchObject({ status: 403, message: gatewayRejection });
    expect(navigationAccess()).toBe(before);
  } finally {
    bindNavigationSession(null, null);
  }
});
it("keeps send and archived object 403 local while a session probe can revoke access", async () => {
  bindNavigationSession("member", "org");
  try {
    vi.stubGlobal("fetch", async () =>
      Response.json({ json: { status: 403, code: "FORBIDDEN" } }, { status: 403 }),
    );
    await expect(rpc.threads.send({ botId: "bot", text: "hello" })).rejects.toMatchObject({
      status: 403,
    });
    await expect(rpc.threads.get({ botId: "old" })).rejects.toMatchObject({ status: 403 });
    await expect(rpc.bots.get({ botId: "old" })).rejects.toMatchObject({ status: 403 });
    expect(navigationAccess().blocked).toBeNull();
    await expect(rpc.me()).rejects.toMatchObject({ status: 403 });
    expect(navigationAccess().blocked).toBe(403);
  } finally {
    bindNavigationSession(null, null);
  }
});
