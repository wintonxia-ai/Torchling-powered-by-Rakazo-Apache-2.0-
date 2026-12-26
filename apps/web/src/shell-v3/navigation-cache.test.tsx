// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { QueryObserver } from "@tanstack/react-query";
import { act } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sharedChunk } from "../lib/platform/preload-recovery";
import { queryClient, setQueryUser, spaceQueries } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { useBoundSpaceId } from "../lib/query/space-rpc";
import { announce } from "../stage-a/live/transport";
import {
  archivePrivateBot,
  authorizedList,
  bindNavigationSession,
  clearNavigationQueries,
  guardWorkspaceRequests,
  invalidateNavigation,
  keepScopedData,
  navigationAccess,
  navigationKey,
  navigationSignal,
  pageMemory,
  reportNavigationStatus,
  trackPreview,
  useNavigationAccess,
  usePageScroll,
} from "./navigation-cache";
import { navigation } from "./registry";
import { sectionLoaders, warmSections } from "./section-loaders";
import { ActiveSpace, useWorkspace, WorkspaceContextProvider } from "./workspace-context";

const prime = vi.hoisted(() =>
  vi.fn(async (spaceId: string) => ({ me: { userId: "a", spaceId } })),
);
vi.mock("../lib/bootstrap", () => ({
  primeSpaceBootstrap: prime,
  applyAccountCapabilities: vi.fn(),
  discardPrimedBootstrap: vi.fn(),
}));
vi.mock("../lib/query/follow-stream", () => ({ followStream: () => () => {} }));

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  setQueryUser("a", "org", 1);
  root = createQueryRoot(host, queryClient);
});
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root.unmount());
  host.remove();
  document.body.removeAttribute("data-navigation-reset");
  setQueryUser(null);
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  prime.mockClear();
});

it("shares imports across intents and retries a rejected preload", async () => {
  const module = deferred<string>();
  const factory = vi.fn(() => module.promise).mockRejectedValueOnce(Error("offline"));
  const load = sharedChunk(factory);
  await expect(load()).rejects.toThrow("offline");
  const retry = load();
  expect(load()).toBe(retry);
  module.resolve("ready");
  expect(await retry).toBe("ready");
  expect(load.ready()).toBe("ready");
  expect(factory).toHaveBeenCalledTimes(2);
});

it("warms visible modules after the deep link, sharing two pairs with at most two idle imports", async () => {
  expect(sectionLoaders.tasks).toBe(sectionLoaders.capability);
  expect(sectionLoaders.mail).toBe(sectionLoaders.calendar);
  expect(Object.keys(sectionLoaders)).toHaveLength(10);
  const current = deferred<never>();
  const background = deferred<never>();
  const idle: (() => void)[] = [];
  vi.stubGlobal("requestIdleCallback", (task: () => void) => idle.push(task));
  vi.stubGlobal("navigator", { onLine: true });
  const calls: string[] = [];
  for (const [id] of navigation) {
    vi.spyOn(sectionLoaders, id).mockImplementation(async () => {
      calls.push(id);
      return id === "org" ? current.promise : background.promise;
    });
  }
  // Preserve module aliases across the property spies.
  sectionLoaders.capability = sectionLoaders.tasks;
  sectionLoaders.mail = sectionLoaders.calendar;
  const cancel = warmSections("org/ai-orgs", false);
  expect(calls).toEqual(["org"]);
  expect(idle).toHaveLength(0);
  current.resolve(undefined as never);
  await flush();
  idle.shift()?.();
  expect(calls).toHaveLength(3);
  background.resolve(undefined as never);
  await flush();
  idle.shift()?.();
  await flush();
  idle.shift()?.();
  await flush();
  cancel();
  expect(calls).toEqual(["org", "messages", "workbench", "tasks", "calendar", "space"]);
});

it("defers work without idle callbacks and suppresses speculative imports on save-data", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestIdleCallback", undefined);
  vi.stubGlobal("navigator", { onLine: true, connection: { saveData: true } });
  const spy = vi.spyOn(sectionLoaders, "messages").mockResolvedValue(() => null as never);
  const cancel = warmSections("settings", true);
  await vi.advanceTimersByTimeAsync(5000);
  expect(spy).not.toHaveBeenCalled();
  cancel();
  vi.stubGlobal("navigator", { onLine: true });
  const stop = warmSections("settings", false);
  stop();
  await vi.advanceTimersByTimeAsync(200);
  expect(spy).not.toHaveBeenCalled();
});

it("shows only the same key while refreshing, even when an older space finishes last", async () => {
  const a = deferred<string>(),
    b = deferred<string>();
  const key = (space: string) => ["rows", navigationKey("a", space), "open"];
  queryClient.setQueryData(key("x"), "cached x");
  const observer = new QueryObserver(queryClient, {
    ...authorizedList,
    queryKey: key("x"),
    queryFn: () => a.promise,
  });
  const frames: (string | undefined)[] = [];
  const unwatch = observer.subscribe((r) => frames.push(r.data));
  expect(observer.getCurrentResult().data).toBe("cached x");
  observer.setOptions({ ...authorizedList, queryKey: key("y"), queryFn: () => b.promise });
  expect(observer.getCurrentResult().data).toBeUndefined();
  frames.length = 0;
  b.resolve("fresh y");
  await flush();
  a.resolve("late x");
  await flush();
  expect(frames).toEqual(["fresh y"]);
  unwatch();
});

it("keeps previous list data when the same space changes filter or page", async () => {
  const pending = deferred<string>();
  const key = (filter: string, page: number) => ["rows", "space-a", filter, page];
  queryClient.setQueryData(key("open", 1), "cached page");
  const observer = new QueryObserver(queryClient, {
    ...authorizedList,
    queryKey: key("open", 1),
    queryFn: () => pending.promise,
    placeholderData: keepScopedData("space-a"),
  });
  const unwatch = observer.subscribe(() => {});
  expect(observer.getCurrentResult().data).toBe("cached page");
  observer.setOptions({
    ...authorizedList,
    queryKey: key("done", 2),
    queryFn: () => pending.promise,
    placeholderData: keepScopedData("space-a"),
  });
  expect(observer.getCurrentResult().data).toBe("cached page");
  pending.resolve("fresh page");
  await flush();
  expect(observer.getCurrentResult().data).toBe("fresh page");
  unwatch();
});

it("never flashes previous-space data when keepScopedData changes scope", async () => {
  const pending = deferred<string>();
  queryClient.setQueryData(["rows", "space-a", "open"], "cached a");
  const observer = new QueryObserver(queryClient, {
    ...authorizedList,
    queryKey: ["rows", "space-a", "open"],
    queryFn: () => pending.promise,
    placeholderData: keepScopedData("space-a"),
  });
  const frames: (string | undefined)[] = [];
  const unwatch = observer.subscribe((r) => frames.push(r.data));
  expect(observer.getCurrentResult().data).toBe("cached a");
  observer.setOptions({
    ...authorizedList,
    queryKey: ["rows", "space-b", "open"],
    queryFn: () => pending.promise,
    placeholderData: keepScopedData("space-b"),
  });
  expect(observer.getCurrentResult().data).toBeUndefined();
  expect(frames.slice(1)).not.toContain("cached a");
  expect(
    keepScopedData("space-b")("cached a", { queryKey: ["rows", "space-a", "open"] }),
  ).toBeUndefined();
  pending.resolve("fresh b");
  await flush();
  expect(observer.getCurrentResult().data).toBe("fresh b");
  unwatch();
});

it("drops keepScopedData placeholders as soon as navigation is blocked", () => {
  const keep = keepScopedData("space-a");
  expect(keep("cached a", { queryKey: ["rows", "space-a"] })).toBe("cached a");
  reportNavigationStatus(401);
  expect(navigationAccess().blocked).toBe(401);
  expect(keep("cached a", { queryKey: ["rows", "space-a"] })).toBeUndefined();
  expect(keepScopedData(null)("cached a", { queryKey: ["rows", "space-a"] })).toBeUndefined();
});

it("rejects empty-string keepScopedData scopes", () => {
  expect(keepScopedData("")("cached a", { queryKey: ["rows", ""] })).toBeUndefined();
  expect(
    keepScopedData("space-a", "")("cached a", { queryKey: ["rows", "space-a", ""] }),
  ).toBeUndefined();
  expect(keepScopedData()("cached a", { queryKey: ["rows", "space-a"] })).toBeUndefined();
});

it("never flashes previous-space data when multi-scope keepScopedData changes space", async () => {
  const pending = deferred<string>();
  queryClient.setQueryData(["rows", "a", "space-a", "open"], "cached a");
  const observer = new QueryObserver(queryClient, {
    ...authorizedList,
    queryKey: ["rows", "a", "space-a", "open"],
    queryFn: () => pending.promise,
    placeholderData: keepScopedData("a", "space-a"),
  });
  const frames: (string | undefined)[] = [];
  const unwatch = observer.subscribe((r) => frames.push(r.data));
  expect(observer.getCurrentResult().data).toBe("cached a");
  observer.setOptions({
    ...authorizedList,
    queryKey: ["rows", "a", "space-b", "open"],
    queryFn: () => pending.promise,
    placeholderData: keepScopedData("a", "space-b"),
  });
  expect(observer.getCurrentResult().data).toBeUndefined();
  expect(frames.slice(1)).not.toContain("cached a");
  expect(
    keepScopedData("a", "space-b")("cached a", { queryKey: ["rows", "a", "space-a", "open"] }),
  ).toBeUndefined();
  pending.resolve("fresh b");
  await flush();
  expect(observer.getCurrentResult().data).toBe("fresh b");
  unwatch();
});

it.each([
  ["account switch", () => bindNavigationSession("b", "org", 2)],
  ["401", () => reportNavigationStatus(401)],
  ["403", () => reportNavigationStatus(403)],
] as const)("zeros authorizedList cache within milliseconds on %s", (_label, revoke) => {
  queryClient.setQueryData(["torchling", "groups", "a", "space-a"], { items: ["secret"] });
  queryClient.setQueryData(["torchling", "goals", "a", "space-a", "list"], { goals: ["secret"] });
  expect(queryClient.getQueryCache().getAll().length).toBeGreaterThan(0);
  revoke();
  expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  expect(queryClient.getQueryData(["torchling", "groups", "a", "space-a"])).toBeUndefined();
  expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
  if (navigationAccess().uid === "a") expect(navigationAccess().blocked).not.toBeNull();
});

it("clears the cache through clearNavigationQueries even when no observer remains", () => {
  queryClient.setQueryData(["authorized-list", "space-a"], "cached");
  expect(queryClient.getQueryCache().getAll()).toHaveLength(1);
  clearNavigationQueries(queryClient);
  expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
});

it("purges in-flight queries, previews and snapshots before a new user can read them", async () => {
  const previous = navigationAccess();
  const old = pageMemory("a", "x", "workbench");
  old.save({ filter: "private", top: 42 });
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override revokeObjectURL = revoke;
    },
  );
  trackPreview("blob:fixture");
  const late = deferred<string>();
  const pending = queryClient.fetchQuery({ queryKey: ["late"], queryFn: () => late.promise });
  const signal = navigationSignal();
  setQueryUser("b", "org", 2);
  expect(signal?.aborted).toBe(true);
  expect(revoke).toHaveBeenCalledWith("blob:fixture");
  expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  late.resolve("hidden");
  await expect(pending).rejects.toThrow();
  reportNavigationStatus(401, previous.sessionEpoch);
  expect(navigationAccess().blocked).toBeNull();
  expect(queryClient.getQueryData(["late"])).toBeUndefined();
  setQueryUser("a", "org", 3);
  old.save({ filter: "late" });
  expect(pageMemory("a", "x", "workbench").read()).toBeUndefined();
});

it("partitions same-user org changes, revocation, logout and new sessions", () => {
  const key = () => navigationKey("a", "x");
  const first = key();
  setQueryUser("a", "other", 1);
  expect(key().org).toBe("other");
  const next = key();
  invalidateNavigation();
  expect(key().permissionEpoch).toBeGreaterThan(next.permissionEpoch);
  setQueryUser(null);
  expect(navigationAccess().uid).toBeNull();
  setQueryUser("a", "org", 2);
  expect(key().sessionEpoch).toBeGreaterThan(first.sessionEpoch);
});

function Protected() {
  const access = useNavigationAccess();
  return <span>{access.blocked ? "denied" : "authorized"}</span>;
}
it.each([401, 403])("synchronously covers the protected tree on HTTP %i", async (status) => {
  vi.stubGlobal("fetch", async () => Response.json({ code: "FORBIDDEN" }, { status }));
  const restore = guardWorkspaceRequests(reportNavigationStatus);
  try {
    await act(async () => root.render(<Protected />));
    const epoch = navigationAccess().sessionEpoch;
    const signal = navigationSignal();
    await act(async () => {
      await window.fetch("/api/v1/torchling/workspaces");
      expect(document.body.hasAttribute("data-navigation-reset")).toBe(true);
      expect(navigationAccess().sessionEpoch).toBeGreaterThan(epoch);
      expect(signal?.aborted).toBe(true);
    });
    expect(host.textContent).toBe("denied");
  } finally {
    restore();
  }
});

it("fences a logout before the request completes and ignores unrelated origins", async () => {
  const signedOut = deferred<Response>();
  vi.stubGlobal("fetch", (input: string) =>
    input.startsWith("https:")
      ? Promise.resolve(new Response(null, { status: 403 }))
      : signedOut.promise,
  );
  const restore = guardWorkspaceRequests(reportNavigationStatus);
  try {
    await window.fetch("https://example.invalid/api/torchling/work");
    expect(navigationAccess().blocked).toBeNull();
    const sent = window.fetch("/api/auth/sign-out", { method: "POST" });
    expect(navigationAccess().blocked).toBe(401);
    signedOut.resolve(new Response());
    await sent;
  } finally {
    restore();
  }
});

it("drops late independent fetches even when the transport ignores cancellation", async () => {
  const response = deferred<Response>();
  vi.stubGlobal("fetch", () => response.promise);
  const restore = guardWorkspaceRequests(reportNavigationStatus);
  try {
    const request = window.fetch("/api/torchling/work");
    setQueryUser("b", "org", 2);
    response.resolve(new Response(null, { status: 403 }));
    await expect(request).rejects.toMatchObject({ name: "AbortError" });
    expect(navigationAccess().blocked).toBeNull();
  } finally {
    restore();
  }
});

it("keeps three recently used pages and restores position only after rows are ready", async () => {
  const memory = (page: string) => pageMemory("a", "home", page);
  memory("first").save({ selection: "node", filter: "open", top: 50 });
  memory("second").save({ top: 20 });
  memory("third").save({ top: 30 });
  expect(memory("first").read()?.filter).toBe("open");
  memory("fourth").save({ top: 40 });
  expect(memory("second").read()).toBeUndefined();
  expect(pageMemory("a", "other", "first").read()).toBeUndefined();
  function Page({ ready }: { ready: boolean }) {
    return <div ref={usePageScroll("a", "home", "first", ready)} />;
  }
  await act(async () => root.render(<Page ready={false} />));
  const row = host.firstElementChild as HTMLElement;
  Object.defineProperty(row, "scrollHeight", { value: 200 });
  expect(row.scrollTop).toBe(0);
  await act(async () => root.render(<Page ready />));
  expect(row.scrollTop).toBe(50);
});

function Scope() {
  const { activeSpaceId } = useWorkspace();
  const rpc = useBoundSpaceId();
  const { search } = useLocation();
  return <span>{JSON.stringify([activeSpaceId, rpc, search])}</span>;
}
async function open(path: string) {
  vi.stubGlobal("fetch", async () =>
    Response.json({
      uid: "a",
      admin: false,
      bots: [],
      people: [],
      publicBots: [],
      spaces: [
        { kind: "private", id: "home", name: "私人" },
        { kind: "project", id: "p", name: "项目" },
        { kind: "shared", id: "shared", name: "企业", manager: false },
      ],
    }),
  );
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <WorkspaceContextProvider uid="a">
          <ActiveSpace>
            <Scope />
          </ActiveSpace>
        </WorkspaceContextProvider>
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).not.toBe("");
  });
}
it("resolves a verified shared group link without binding a general RPC space", async () => {
  await open("/w/messages?group=g&spaceId=shared");
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toBe(JSON.stringify(["shared", null, "?group=g&spaceId=shared"]));
  });
  expect(prime).not.toHaveBeenCalled();
  await act(async () => announce("revoked"));
  expect(navigationAccess().blocked).toBe(403);
});
it("clears stale directory grants before a removed space can be reopened", async () => {
  await open("/w/messages?group=g&spaceId=shared");
  const key = ["torchling", "directory", "a"];
  await act(async () => {
    queryClient.setQueryData(key, {
      uid: "a",
      admin: false,
      bots: [],
      publicBots: [],
      people: [],
      spaces: [],
    });
    expect(navigationAccess().blocked).toBe(403);
    expect(queryClient.getQueryData(key)).toBeUndefined();
  });
});

it.each(["?spaceId=shared", "?group=g&spaceId=absent", "?group=g&spaceId=shared&person=p"])(
  "does not grant a shared exception for %s",
  async (search) => {
    await open("/w/messages" + search);
    await vi.waitFor(async () => {
      await act(flush);
      expect(host.textContent).toContain("当前空间不可用");
    });
    expect(prime).not.toHaveBeenCalled();
  },
);

it("does not fence a login for gateway or operation-level denials on workspace endpoints", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response("gateway", { status: 403, headers: { "content-type": "text/html" } }),
      )
      .mockResolvedValueOnce(Response.json({ code: "ADMIN_REQUIRED" }, { status: 403 }))
      .mockResolvedValueOnce(
        new Response("broken", { status: 403, headers: { "content-type": "application/json" } }),
      ),
  );
  const restore = guardWorkspaceRequests(reportNavigationStatus);
  try {
    for (const method of ["GET", "POST", "GET"])
      await window.fetch("/api/v1/torchling/workspaces", { method });
    expect(navigationAccess().blocked).toBeNull();
  } finally {
    restore();
  }
});
it("cancels only the archived Bot, tolerates a racing roster update and keeps real revocations", async () => {
  await open("/w/workbench?spaceId=home");
  const key = ["torchling", "directory", "a"];
  const directory = queryClient.getQueryData<Record<string, unknown>>(key)!;
  const main = { id: "main", isMain: true },
    old = { id: "old", isMain: false };
  const target = (botId: string) =>
    spaceQueries("a", "home").threads.get.queryKey({ input: { botId } });
  const pending = deferred<never>();
  let aborted = false;
  await act(async () => {
    queryClient.setQueryData(key, { ...directory, bots: [main, old] });
    queryClient.setQueryData(target("main") as readonly unknown[], "kept");
    const loading = queryClient
      .fetchQuery({
        queryKey: target("old") as readonly unknown[],
        queryFn: ({ signal }) => {
          signal.addEventListener("abort", () => {
            aborted = true;
          });
          return pending.promise;
        },
      })
      .catch(() => null);
    const switched = vi.fn();
    await archivePrivateBot(
      queryClient,
      "a",
      "home",
      "old",
      async () => {
        expect(aborted).toBe(true);
        queryClient.setQueryData(key, { ...directory, bots: [main] });
      },
      switched,
    );
    expect(switched).toHaveBeenCalledWith("main");
    await loading;
    expect(queryClient.getQueryState(target("old"))).toBeUndefined();
    expect(queryClient.getQueryData(target("main"))).toBe("kept");
    expect(navigationAccess().blocked).toBeNull();
    queryClient.setQueryData(key, { ...directory, bots: [] });
    expect(navigationAccess().blocked).toBe(403);
  });
});

it("routes to an empty workbench only when no other private Bot remains", async () => {
  const key = ["torchling", "directory", "a"];
  const after = vi.fn();
  const old = { id: "old", isMain: false },
    other = { id: "other", isMain: false };
  queryClient.setQueryData(key, { bots: [old, other] });
  await archivePrivateBot(queryClient, "a", "home", "old", async () => {}, after);
  expect(after).toHaveBeenLastCalledWith("other");
  await archivePrivateBot(queryClient, "a", "home", "other", async () => {}, after);
  expect(after).toHaveBeenLastCalledWith(undefined);
});
