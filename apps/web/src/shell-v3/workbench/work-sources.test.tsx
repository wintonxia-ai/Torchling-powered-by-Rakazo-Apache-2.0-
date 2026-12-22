// @vitest-environment jsdom
import type { Bot, ThreadSnapshot } from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import { act } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider, queryClient } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { TasksPage } from "../../pages/torchling/tasks";
import type { Snapshot } from "../../pages/torchling/tasks/workbench-source";
import { WorkspaceContextProvider } from "../workspace-context";
import { WorkbenchDetails, WorkbenchList } from "./panels";

vi.mock("@rakazo/chat-ui/hooks", () => ({ useNow: () => Date.now() }));
// No notification transport on the task detail route. The workspace and query defaults are real.
vi.mock("../../lib/query/follow-stream", () => ({ followStream: () => () => {} }));

let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;
let hidden: boolean;
const request = vi.fn<typeof fetch>();
beforeEach(() => {
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
    hidden ? "hidden" : "visible",
  );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", request);
  request.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createQueryRoot(
    host,
    new QueryClient({ defaultOptions: queryClient.getDefaultOptions() }),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
// Directory, task pages and source reads notify in successive asynchronous turns.
async function interact(action: () => void) {
  await act(async () => action());
  await act(flush);
  await act(flush);
  await act(flush);
}
function button(label: string) {
  return [...host.querySelectorAll("button")].find((b) => b.textContent === label);
}
async function press(label: string) {
  const target = button(label);
  expect(target, label).toBeDefined();
  await interact(() => target!.click());
}
function link(id: number) {
  return host.querySelector<HTMLAnchorElement>(`a[title="私有任务 ${id}"]`);
}
function signal(type: string) {
  if (type === "visibilitychange") document.dispatchEvent(new Event(type));
  else if (type === "pageshow")
    window.dispatchEvent(new PageTransitionEvent(type, { persisted: true }));
  else window.dispatchEvent(new Event(type));
}
async function background() {
  hidden = true;
  await interact(() => signal("visibilitychange"));
}
async function resume(...types: string[]) {
  hidden = false;
  await interact(() => {
    for (const type of types) signal(type);
  });
}
function render(uid = "u1", withDetails = false) {
  const bot = { id: "main", name: "助手", threadId: "t", createdAt: "2026-12-14T06:00:00Z" } as Bot;
  const snapshot: ThreadSnapshot = {
    cursor: 0,
    run: null,
    botId: bot.id,
    threadId: "t",
    messages: [],
    olderCursor: null,
  };
  root.render(
    <QueryUserProvider value={uid}>
      <MemoryRouter initialEntries={["/app/main?spaceId=home"]}>
        <WorkspaceContextProvider uid={uid}>
          <Link to="/app/main?spaceId=project">换空间</Link>
          <Routes>
            <Route
              path="/app/main"
              element={
                <>
                  <WorkbenchList bots={[]} mobileOpen={false} close={() => {}} />
                  {withDetails && (
                    <WorkbenchDetails
                      bot={bot}
                      snapshot={snapshot}
                      peers={[]}
                      openPeer={() => {}}
                      openProfile={() => {}}
                    />
                  )}
                </>
              }
            />
            <Route path="/w/tasks" element={<TasksPage />} />
          </Routes>
        </WorkspaceContextProvider>
      </MemoryRouter>
    </QueryUserProvider>,
  );
}
function emptyCounts() {
  return { directory: 0, list: 0, detail: 0, peak: 0 };
}
async function fixture(size = 1, withDetails = false, initiallyLinked = true) {
  const access = {
    uid: "u1",
    list: true,
    source: true,
    targetLinked: initiallyLinked,
    denyList: 0,
    denyDetail: 0,
    mismatch: "" as "" | "uid" | "space" | "work",
    reviewCode: 200,
    reviews: 0,
    pauseList: undefined as Promise<void> | undefined,
    pauseDetail: undefined as Promise<void> | undefined,
  };
  let counts = emptyCounts(),
    active = 0;
  const take = () => {
    const result = counts;
    counts = emptyCounts();
    return result;
  };
  const calls = new Map<string, number>();
  const items = Array.from({ length: size }, (_, i) => ({
    id: `w${i + 1}`,
    title: `私有任务 ${i + 1}`,
    objective: "核对任务来源",
    criteria: "完成核对",
    creator: { id: "u1", name: "小乔" },
    reviewer: { id: "u1", name: "小乔" },
    leadBot: { id: "main", name: "助手" },
    state: i < 11 ? "open" : "pending_review",
    revision: 2,
    criteriaVersion: 1,
    currentDeliveryId: i < 11 ? null : "v2",
    createdAt: "2026-12-14T06:00:00Z",
    updatedAt: "2026-12-14T07:00:00Z",
  }));
  // The reverse case needs an unlinked yet visible shortcut in the first three pending tasks.
  if (!initiallyLinked) items.splice(11, 0, items.pop()!);
  request.mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    const uid = access.uid;
    if (url.pathname === "/api/v1/torchling/workspaces") {
      counts.directory++;
      return Response.json({
        uid,
        admin: false,
        people: [],
        publicBots: [],
        bots: withDetails ? [{ id: "main", name: "助手", isMain: true }] : [],
        spaces: [
          { id: "home", name: "私人空间", kind: "private" },
          { id: "project", name: "项目空间", kind: "project" },
        ],
      });
    }
    const spaceId = new Headers(init?.headers).get("x-rakazo-space-id");
    const envelope = { me: { id: uid, name: "小乔" }, space: { id: spaceId, name: "当前空间" } };
    if (url.pathname === "/api/torchling/work") {
      counts.list++;
      const state = url.searchParams.get("state");
      const rows =
        access.list && uid === "u1" && spaceId === "home"
          ? items.filter((item) => !state || item.state === state)
          : [];
      const offset = Number(url.searchParams.get("offset")),
        limit = Number(url.searchParams.get("limit"));
      const reply = access.denyList
        ? Response.json({}, { status: access.denyList })
        : Response.json({
            ...envelope,
            items: rows.slice(offset, offset + limit),
            total: rows.length,
            hasMore: offset + limit < rows.length,
          });
      await access.pauseList;
      return reply;
    }
    if (url.pathname === "/api/torchling/work/w112/review" && init?.method === "POST") {
      access.reviews++;
      const row = items.find((item) => item.id === "w112")!;
      if (access.reviewCode !== 200)
        return Response.json({ error: "任务状态已变更" }, { status: access.reviewCode });
      row.state = "approved";
      row.revision++;
      access.targetLinked = false;
      return Response.json({
        workId: row.id,
        revision: row.revision,
        state: row.state,
        action: "approve",
        deliveryId: "v2",
        replayed: false,
      });
    }
    const work = items.find((row) => url.pathname === `/api/torchling/work/${row.id}`);
    if (!work) throw Error(url.pathname);
    calls.set(work.id, (calls.get(work.id) ?? 0) + 1);
    counts.detail++;
    counts.peak = Math.max(counts.peak, ++active);
    const source =
      access.source &&
      (work.id === (size === 1 ? "w1" : "w11") || (work.id === "w112" && access.targetLinked))
        ? { threadId: "tlt_private", messageId: "tlm_private" }
        : null;
    const reply = access.denyDetail
      ? Response.json({}, { status: access.denyDetail })
      : Response.json({
          ...envelope,
          me: access.mismatch === "uid" ? { id: "other" } : envelope.me,
          space: access.mismatch === "space" ? { id: "other" } : envelope.space,
          work: {
            ...work,
            id: access.mismatch === "work" ? "other" : work.id,
            source,
            reviewerActive: true,
          },
          permissions: {
            canSubmit: false,
            canSetReviewer: false,
            canReview: work.state === "pending_review",
          },
          events: [],
          deliveries: [
            {
              id: "v2",
              criteriaVersion: 1,
              batchNo: 1,
              submitter: envelope.me,
              submittedAt: "2026-12-14T06:00:00Z",
              summary: "仅详情可见",
              version: "1",
              evidence: "附件",
              review: null,
            },
          ],
        });
    await access.pauseDetail;
    active--;
    return reply;
  });
  await interact(() => render("u1", withDetails));
  return { access, take, calls, items };
}
async function selected() {
  const f = await fixture();
  await press("核对群消息来源");
  await press("群消息");
  expect(link(1)).toBeTruthy();
  f.take();
  return f;
}
it.each(["focus", "visibilitychange", "pageshow"])(
  "revokes work on %s even when the workspace remains visible",
  async (type) => {
    const { access, take } = await selected();
    await background();
    access.list = false;
    await resume(type);
    const result = { ...take(), title: !!link(1), source: !!button("群消息") };
    expect(result).toMatchObject({ list: 1, detail: 0, title: false, source: false });
    expect(host.textContent).not.toContain("私有任务");
  },
);
it.each(["focus", "visibilitychange", "pageshow"])(
  "revokes only the group relationship on %s",
  async (type) => {
    const { access, take } = await selected();
    await background();
    access.source = false;
    await resume(type);
    expect({ ...take(), title: !!link(1), source: !!button("群消息") }).toMatchObject({
      list: 1,
      detail: 1,
      title: false,
      source: false,
    });
    await press("全部");
    expect(link(1)).toBeTruthy();
    expect(button("群消息")).toBeUndefined();
  },
);
it("hides old shortcuts immediately, coalesces resume events and rejects late results", async () => {
  const { access, take } = await selected();
  const blocked = deferred<void>();
  access.pauseDetail = blocked.promise;
  await background();
  expect(link(1)).toBeNull();
  expect(button("群消息")).toBeUndefined();
  await resume("focus", "visibilitychange", "pageshow");
  expect(take()).toMatchObject({ list: 1, detail: 1, peak: 1 });
  expect(link(1)).toBeNull();
  expect(button("群消息")).toBeUndefined();
  await background();
  access.list = false;
  access.pauseDetail = undefined;
  await resume("visibilitychange", "pageshow", "focus");
  await interact(() => blocked.resolve());
  expect(take()).toMatchObject({ list: 1, detail: 0 });
  expect(link(1)).toBeNull();
  expect(button("群消息")).toBeUndefined();
});
it.each([
  ["denyList", 403],
  ["denyDetail", 403],
  ["denyDetail", 500],
] as const)("fails closed when %s returns %i on focus", async (field, status) => {
  const { access } = await selected();
  access[field] = status;
  await resume("focus");
  expect(link(1)).toBeNull();
  expect(button("群消息")).toBeUndefined();
  expect(host.textContent).toContain("暂时无法读取任务");
});
it("measures 112 rows from initial load through status, direct open, return and reset", async () => {
  const { take } = await fixture(112);
  const counts = [take()];
  await press("核对群消息来源");
  counts.push(take());
  await press("群消息");
  expect(link(11)).toBeTruthy();
  expect(link(112)).toBeTruthy();
  await press("待验收");
  counts.push(take());
  expect(link(11)).toBeNull();
  expect(link(112)).toBeTruthy();
  await interact(() => link(112)!.click());
  counts.push(take());
  await press("返回工作台");
  counts.push(take());
  expect(link(112)).toBeTruthy();
  expect(button("群消息")?.getAttribute("aria-pressed")).toBe("true");
  await press("全部");
  await press("最近更新");
  counts.push(take());
  await press("核对群消息来源");
  counts.push(take());
  expect(host.textContent).not.toContain("仅详情可见");
  const cached = JSON.stringify(
    root.queryClient
      .getQueryCache()
      .getAll()
      .map((q) => q.state.data),
  );
  expect(cached).not.toMatch(/仅详情可见|tlm_private|tlt_private|deliveries/);
  expect(counts.map(({ list, detail, peak }) => [list, detail, peak])).toEqual([
    [3, 0, 0],
    [0, 112, 4],
    [0, 0, 0],
    [0, 1, 1],
    [2, 0, 0],
    [3, 0, 0],
    [0, 0, 0],
  ]);
});

it("deduplicates outstanding checks including negative results across status changes", async () => {
  const { access, take, calls } = await fixture(112);
  const blocked = deferred<void>();
  access.pauseDetail = blocked.promise;
  take();
  await press("核对群消息来源");
  await press("待验收");
  await press("最近更新");
  await press("待验收");
  expect(take()).toMatchObject({ list: 0, detail: 4, peak: 4 });
  await interact(() => blocked.resolve());
  expect(take()).toMatchObject({ list: 0, detail: 108, peak: 4 });
  await press("群消息");
  expect(link(112)).toBeTruthy();
  await press("全部");
  await press("最近更新");
  await press("核对群消息来源");
  expect(take()).toMatchObject({ list: 0, detail: 0 });
  expect([...calls.values()]).toEqual(Array(112).fill(1));
});
it("discards remembered origins if the workspace revalidated on the detail route", async () => {
  const { access, take } = await selected();
  await interact(() => link(1)!.click());
  const saved = root.queryClient.getQueryData<{ checked: Map<string, unknown> }>([
    "torchling",
    "workbench-return",
  ]);
  expect([...saved!.checked.entries()]).toEqual([["w1", { revision: 2, origin: "群消息" }]]);
  access.source = false;
  await resume("focus");
  expect(take().directory).toBeGreaterThan(0);
  await press("返回工作台");
  expect(take()).toMatchObject({ list: 1, detail: 1 });
  expect(button("群消息")).toBeUndefined();
  expect(link(1)).toBeNull();
});
it.each(["account", "space"])(
  "never restores an old list after changing %s during revalidation",
  async (change) => {
    const { access, take } = await selected();
    const blocked = deferred<void>();
    access.pauseList = blocked.promise;
    await resume("focus");
    expect(link(1)).toBeNull();
    expect(button("群消息")).toBeUndefined();
    expect(take().list).toBe(1);
    access.pauseList = undefined;
    if (change === "space") {
      await interact(() =>
        host.querySelector<HTMLAnchorElement>('a[href*="spaceId=project"]')!.click(),
      );
    } else {
      access.uid = "u2";
      await interact(() => render("u2"));
    }
    await interact(() => blocked.resolve());
    expect(take()).toMatchObject({ list: 1, detail: 0 });
    expect(host.textContent).not.toContain("私有任务");
    expect(link(1)).toBeNull();
    expect(button("群消息")).toBeUndefined();
  },
);
it("rechecks previously missing relationships and does not duplicate separated resume signals", async () => {
  const { access, take } = await selected();
  access.source = false;
  await interact(() => signal("pagehide"));
  expect(link(1)).toBeNull();
  await resume("pageshow");
  await resume("visibilitychange");
  await resume("focus");
  expect(take()).toMatchObject({ list: 1, detail: 1 });
  expect(button("群消息")).toBeUndefined();
  access.source = true;
  await background();
  await resume("focus");
  expect(take()).toMatchObject({ list: 1, detail: 1 });
  expect(link(1)).toBeTruthy();
  expect(button("群消息")?.getAttribute("aria-pressed")).toBe("true");
});
it("retries with new authorization after a rejected detail check and does not recycle a prior group label", async () => {
  const { access, take } = await selected();
  access.denyDetail = 403;
  await resume("focus");
  expect(link(1)).toBeNull();
  expect(take()).toMatchObject({ list: 1, detail: 1 });
  access.denyDetail = 0;
  access.source = false;
  await press("重试");
  expect(take()).toMatchObject({ list: 1, detail: 1 });
  expect(link(1)).toBeNull();
  expect(button("群消息")).toBeUndefined();
});

it("rechecks only changed work revisions on a same-round return", async () => {
  const { items, take, access } = await fixture(11);
  await press("核对群消息来源");
  await press("群消息");
  await interact(() => link(11)!.click());
  take();
  items[10]!.revision++;
  access.source = false;
  await press("返回工作台");
  expect(take()).toMatchObject({ list: 2, detail: 1, peak: 1 });
  expect(link(11)).toBeNull();
  expect(button("群消息")).toBeUndefined();
});
it("does not show an older round even before the focus read resolves", async () => {
  const { access, take } = await selected();
  const gate = deferred<void>();
  access.pauseList = gate.promise;
  access.list = false;
  await resume("focus");
  expect(link(1)).toBeNull();
  expect(button("群消息")).toBeUndefined();
  expect(take().list).toBe(1);
  await interact(() => gate.resolve());
  expect(link(1)).toBeNull();
  expect(button("群消息")).toBeUndefined();
});
it("starts a fresh bounded verification batch on return to the foreground", async () => {
  const { access, take, calls } = await fixture(112);
  await press("核对群消息来源");
  await press("群消息");
  take();
  await background();
  access.source = false;
  await resume("focus", "visibilitychange", "pageshow");
  expect(take()).toMatchObject({ list: 3, detail: 112, peak: 4 });
  expect([...calls.values()]).toEqual(Array(112).fill(2));
  expect(button("群消息")).toBeUndefined();
  expect(link(11)).toBeNull();
  expect(link(112)).toBeNull();
});

it("shares the list across shortcut and context columns and clears both during foreground checks", async () => {
  const { access, take } = await fixture(1, true);
  await press("上下文");
  const related = () => host.querySelector('[aria-label="工作台详情"] a[href*="workId=w1"]');
  expect(related()).toBeTruthy();
  expect(take()).toMatchObject({ list: 1, detail: 0 });
  await press("核对群消息来源");
  await press("群消息");
  expect(take()).toMatchObject({ list: 0, detail: 1 });
  const paused = deferred<void>();
  access.pauseList = paused.promise;
  access.list = false;
  await background();
  await resume("pageshow", "visibilitychange", "focus");
  expect(related()).toBeNull();
  expect(link(1)).toBeNull();
  expect(button("群消息")).toBeUndefined();
  await interact(() => paused.resolve());
  expect(take()).toMatchObject({ list: 1, detail: 0 });
  expect(host.textContent).not.toContain("私有任务");
});
it("shares in-flight source checks when broadening a previously filtered scope after resume", async () => {
  const { access, take, calls } = await fixture(112);
  await press("核对群消息来源");
  await press("群消息");
  await press("待验收");
  await background();
  const blocked = deferred<void>();
  access.pauseDetail = blocked.promise;
  take();
  calls.clear();
  await resume("focus");
  await press("最近更新");
  await interact(() => blocked.resolve());
  expect(take()).toMatchObject({ detail: 112, peak: 4 });
  expect([...calls.values()]).toEqual(Array(112).fill(1));
  expect(link(11)).toBeTruthy();
  expect(link(112)).toBeTruthy();
});

it.each([true, false])(
  "uses the newly opened detail for work 112 at the same revision (initial association %s)",
  async (initial) => {
    const { access, take, calls } = await fixture(112, false, initial);
    expect(take()).toMatchObject({ list: 3, detail: 0 });
    await press("核对群消息来源");
    expect(take()).toMatchObject({ list: 0, detail: 112, peak: 4 });
    if (initial) await press("群消息");
    await press("待验收");
    expect(link(112)).toBeTruthy();
    expect(take()).toMatchObject({ list: 0, detail: 0 });
    access.targetLinked = !initial;
    await interact(() => link(112)!.click());
    expect(host.textContent).toContain(initial ? "无可见关联来源" : "群消息");
    expect(take()).toMatchObject({ list: 0, detail: 1, peak: 1 });
    await press("返回工作台");
    expect(take()).toMatchObject({ list: 2, detail: 0 });
    expect(button("待验收")?.getAttribute("aria-pressed")).toBe("true");
    const returned = !!button("群消息");
    const inFilter = initial ? !!link(112) : undefined;
    await press("全部");
    await press("核对群消息来源");
    const repeated = !!button("群消息");
    await press("最近更新");
    await press("群消息");
    expect(link(11)).toBeTruthy();
    expect(calls.get("w11")).toBe(1);
    expect(calls.get("w112")).toBe(2);
    expect(take()).toMatchObject({ list: 3, detail: 0 });
    expect({ returned, inFilter, repeated, afterReset: !!link(112) }).toEqual({
      returned: !initial,
      inFilter: initial ? false : undefined,
      repeated: !initial,
      afterReset: !initial,
    });
  },
);

async function openPending() {
  const f = await fixture(112);
  await press("核对群消息来源");
  await press("群消息");
  await press("待验收");
  await interact(() => link(112)!.click());
  expect(button("验收通过")?.disabled).toBe(false);
  f.take();
  return f;
}
function cachedSource() {
  const saved = root.queryClient.getQueryData<{ checked: Map<string, unknown> }>([
    "torchling",
    "workbench-return",
  ]);
  expect(saved?.checked.get("w11")).toEqual({ revision: 2, origin: "群消息" });
  return saved?.checked.get("w112");
}
it.each(["uid", "space", "work", "denied"] as const)(
  "discards only the target on an invalid detail read (%s)",
  async (failure) => {
    const { access, take } = await fixture(112);
    await press("核对群消息来源");
    await press("群消息");
    await press("待验收");
    take();
    if (failure === "denied") access.denyDetail = 403;
    else access.mismatch = failure;
    await interact(() => link(112)!.click());
    expect(host.textContent).not.toContain("仅详情可见");
    expect(cachedSource()).toBeNull();
    expect(take()).toMatchObject({ list: 0, detail: 1 });
    await press("返回工作台");
    expect(link(112)).toBeNull();
    expect(button("群消息")).toBeUndefined();
    await press("全部");
    await press("最近更新");
    await press("核对群消息来源");
    await press("群消息");
    expect(link(11)).toBeTruthy();
    expect(link(112)).toBeNull();
    expect(take()).toMatchObject({ list: 5, detail: 0 });
  },
);
it("replaces the single origin after an accepted action and uses its new revision", async () => {
  const { access, take } = await openPending();
  await press("验收通过");
  expect(access.reviews).toBe(1);
  expect(host.textContent).toContain("无可见关联来源");
  expect(cachedSource()).toEqual({ revision: 3, origin: "" });
  expect(take()).toMatchObject({ list: 0, detail: 1 });
  await press("返回工作台");
  expect(take()).toMatchObject({ list: 2, detail: 0 });
  await press("最近更新");
  expect(link(11)).toBeTruthy();
  expect(link(112)).toBeNull();
  expect(take()).toMatchObject({ list: 3, detail: 0 });
});
it("does not keep the last successful entry on an action denial", async () => {
  const { access, take } = await openPending();
  access.reviewCode = 403;
  await press("验收通过");
  expect(cachedSource()).toBeNull();
  expect(host.textContent).not.toContain("仅详情可见");
  await press("返回工作台");
  expect(link(112)).toBeNull();
  expect(button("群消息")).toBeUndefined();
  expect(take()).toMatchObject({ list: 2, detail: 0 });
});
it("rejects a delayed positive refresh after a newer negative refresh at the same revision", async () => {
  const { access, take } = await openPending();
  access.reviewCode = 409;
  await press("验收通过");
  const blocked = deferred<void>();
  access.pauseDetail = blocked.promise;
  await press("刷新");
  expect(cachedSource()).toBeNull();
  access.pauseDetail = undefined;
  access.targetLinked = false;
  await press("刷新");
  expect(cachedSource()).toEqual({ revision: 2, origin: "" });
  await interact(() => blocked.resolve());
  expect(host.textContent).toContain("无可见关联来源");
  expect(cachedSource()).toEqual({ revision: 2, origin: "" });
  expect(take()).toMatchObject({ list: 0, detail: 2 });
  await press("返回工作台");
  expect(link(112)).toBeNull();
  expect(button("群消息")).toBeUndefined();
  expect(take()).toMatchObject({ list: 2, detail: 0 });
});
it("does not re-create a consumed return snapshot when an older refresh finishes after leaving", async () => {
  const { access, take } = await openPending();
  access.reviewCode = 409;
  await press("验收通过");
  const blocked = deferred<void>();
  access.pauseDetail = blocked.promise;
  await press("刷新");
  await press("返回工作台");
  expect(link(112)).toBeNull();
  await interact(() => blocked.resolve());
  expect(root.queryClient.getQueryData(["torchling", "workbench-return"])).toBeUndefined();
  expect(button("群消息")).toBeUndefined();
  expect(link(112)).toBeNull();
  expect(take()).toMatchObject({ list: 2, detail: 1 });
});

it("rejects an in-flight refresh from the preceding authorization round", async () => {
  const { access, take } = await openPending();
  access.reviewCode = 409;
  await press("验收通过");
  const blocked = deferred<void>();
  access.pauseDetail = blocked.promise;
  await press("刷新");
  access.pauseDetail = undefined;
  access.targetLinked = false;
  await resume("focus");
  await interact(() => blocked.resolve());
  expect(cachedSource()).toBeNull();
  expect(host.textContent).not.toContain("仅详情可见");
  expect(take()).toMatchObject({ directory: 1, list: 0, detail: 1 });
  await press("返回工作台");
  expect(take()).toMatchObject({ list: 2, detail: 101, peak: 4 });
  expect(link(112)).toBeNull();
  expect(button("群消息")).toBeUndefined();
});

it("shows a group origin learned from one direct detail without opting into bulk verification", async () => {
  const { access, take } = await fixture(112, false, false);
  take();
  await press("待验收");
  access.targetLinked = true;
  await interact(() => link(112)!.click());
  const saved = root.queryClient.getQueryData<Snapshot>(["torchling", "workbench-return"]);
  expect([...saved!.checked]).toEqual([["w112", { revision: 2, origin: "群消息" }]]);
  expect(take()).toMatchObject({ list: 0, detail: 1 });
  await press("返回工作台");
  expect(take()).toMatchObject({ list: 2, detail: 0 });
  expect(button("群消息")).toBeTruthy();
  expect(button("核对群消息来源")).toBeTruthy();
});
it("does not overwrite a newer snapshot for the same user, entry, task and directory", async () => {
  const { access, take } = await openPending();
  access.reviewCode = 409;
  await press("验收通过");
  const blocked = deferred<void>();
  access.pauseDetail = blocked.promise;
  await press("刷新");
  const key = ["torchling", "workbench-return"];
  const saved = root.queryClient.getQueryData<Snapshot>(key)!;
  const updated = root.queryClient.setQueryData<Snapshot>(key, {
    ...saved,
    checked: new Map(saved.checked).set("w112", { revision: 2, origin: "" }),
  });
  await interact(() => blocked.resolve());
  expect(root.queryClient.getQueryData(key)).toBe(updated);
  expect(cachedSource()).toEqual({ revision: 2, origin: "" });
  await press("返回工作台");
  expect(link(112)).toBeNull();
  expect(button("群消息")).toBeUndefined();
  expect(take()).toMatchObject({ list: 2, detail: 1 });
});
