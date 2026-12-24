// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import {
  defaultScheduler,
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import type { ReactElement } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import { ConnectedPage } from "./ConnectedPage";
import type { ConnectedSection } from "./model";

const { subscribe } = vi.hoisted(() => ({ subscribe: vi.fn() }));

vi.mock("../../../lib/query/rpc", () => ({
  selectedSpaceId: () => "s1",
  rpc: { notifications: { subscribe } },
  createSpaceRpc: () => ({ notifications: { subscribe } }),
  rpcForSpace: () => ({ notifications: { subscribe } }),
  recheckSessionOnUnauthorized: vi.fn(),
}));

type Account = {
  id: string;
  displayName: string;
  providerLabel: string;
  state: "connected" | "pending" | "expired" | "revoked";
};

const gmail: Account = {
  id: "c1",
  displayName: "工作邮箱",
  providerLabel: "Gmail",
  state: "connected",
};

const outlook: Account = {
  id: "c2",
  displayName: "个人邮箱",
  providerLabel: "Outlook",
  state: "connected",
};

const googleCalendar: Account = {
  id: "cal1",
  displayName: "工作日历",
  providerLabel: "Google 日历",
  state: "connected",
};

let sessionUid = "u1";
const directory = () => ({
  uid: sessionUid,
  admin: false,
  people: [],
  publicBots: [],
  bots: [],
  spaces: [
    { id: "project", kind: "project", name: "项目" },
    { id: "s1", name: "私人空间", kind: "private" },
  ],
});

function accountsBody(input: {
  section?: ConnectedSection;
  accounts: Account[];
  content?: { available: boolean; reason?: string };
  uid?: string;
}) {
  return {
    uid: input.uid ?? sessionUid,
    spaceId: "s1",
    section: input.section ?? "mail",
    accounts: input.accounts,
    content: input.content ?? { available: false, reason: "no_safe_read_channel" },
  };
}

const request = vi.fn<typeof fetch>();

/** The notification stream yields nothing and stays open until the page stops following it. */
function openUntilStopped(signal: AbortSignal): Promise<AsyncIterable<never>> {
  return Promise.resolve(
    (async function* () {
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
      });
    })(),
  );
}

function serve(extra: (url: string) => Response | undefined) {
  request.mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/api/v1/torchling/workspaces") return Response.json(directory());
    const response = extra(url);
    if (!response) throw new Error(`unexpected fetch ${url}`);
    return response;
  });
}

function accountsFetches() {
  return request.mock.calls.filter(([input]) =>
    String(input).startsWith("/api/v1/torchling/connected/accounts"),
  ).length;
}

function mailContentFetches() {
  return request.mock.calls.filter(([input]) =>
    String(input).startsWith("/api/v1/torchling/connected/mail"),
  ).length;
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: QueryClient;

async function renderPage(section: ConnectedSection, uid = "u1") {
  const page: ReactElement = (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ConnectedPage section={section} uid={uid} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  await act(async () => {
    root.render(page);
  });
}

async function appears(text: string) {
  await vi.waitFor(() => expect(container.textContent).toContain(text));
}

beforeEach(() => {
  notifyManager.setScheduler((callback) => callback());
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  request.mockReset();
  vi.mocked(recheckSessionOnUnauthorized).mockClear();
  vi.stubGlobal("fetch", request);
  subscribe.mockReset();
  subscribe.mockImplementation((_input: unknown, options: { signal: AbortSignal }) =>
    openUntilStopped(options.signal),
  );
  sessionUid = "u1";
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  container.remove();
  client.clear();
  notifyManager.setScheduler(defaultScheduler);
  vi.unstubAllGlobals();
});

it("offers the existing connect entry when no account is connected", async () => {
  serve(() => Response.json(accountsBody({ accounts: [] })));
  await renderPage("mail");
  await appears("未连接邮箱");
  const connect = container.querySelector<HTMLAnchorElement>('a[href="/w/capability/apps"]');
  expect(connect?.textContent).toBe("连接账号");
});

it("shows the real account and does not probe a closed content channel", async () => {
  serve(() => Response.json(accountsBody({ accounts: [gmail] })));
  await renderPage("mail");
  await appears("暂时无法读取邮件");
  expect(container.textContent).toContain("工作邮箱");
  expect(container.textContent).toContain("Gmail");
  expect(container.textContent).not.toContain("V2.1");
  expect(mailContentFetches()).toBe(0);
  expect(accountsFetches()).toBe(1);
  expect(container.querySelector("select")).toBeNull();
});

it("renders the read-only list and detail once the server declares a safe channel", async () => {
  serve((url) => {
    if (url.startsWith("/api/v1/torchling/connected/accounts")) {
      return Response.json(
        accountsBody({
          accounts: [gmail],
          content: { available: true },
        }),
      );
    }
    if (url === "/api/v1/torchling/connected/mail?accountId=c1&folder=inbox&limit=50") {
      return Response.json({
        items: [
          {
            id: "m1",
            from: "李明",
            subject: "V2.1 版需求文档",
            preview: "请按权限变化场景核对",
            receivedAt: new Date(2026, 11, 13, 10, 16).toISOString(),
            unread: true,
          },
        ],
      });
    }
    if (url === "/api/v1/torchling/connected/mail/m1?accountId=c1") {
      return Response.json({
        id: "m1",
        from: "李明",
        to: "我",
        subject: "V2.1 版需求文档",
        receivedAt: new Date(2026, 11, 13, 10, 16).toISOString(),
        body: "夏总好，请核对权限变化场景。",
      });
    }
    return undefined;
  });
  await renderPage("mail");
  await appears("请按权限变化场景核对");
  const item = Array.from(container.querySelectorAll("button")).find((button) =>
    button.textContent?.includes("V2.1 版需求文档"),
  );
  expect(item).toBeDefined();
  await act(async () => {
    item?.click();
  });
  await appears("夏总好，请核对权限变化场景。");
  expectPrivateRequests("/connected/mail", 2);
});

it("drops a switched-out account's mail instead of keeping it on screen", async () => {
  serve((url) => {
    if (url.startsWith("/api/v1/torchling/connected/accounts")) {
      return Response.json(
        accountsBody({
          accounts: [gmail, outlook],
          content: { available: true },
        }),
      );
    }
    if (url === "/api/v1/torchling/connected/mail?accountId=c1&folder=inbox&limit=50") {
      return Response.json({
        items: [
          {
            id: "m1",
            from: "李明",
            subject: "只有第一个账号可见的邮件",
            preview: "旧账号内容",
            receivedAt: new Date().toISOString(),
            unread: false,
          },
        ],
      });
    }
    if (url.startsWith("/api/v1/torchling/connected/mail")) {
      return new Response(null, { status: 404 });
    }
    return undefined;
  });
  await renderPage("mail");
  await appears("只有第一个账号可见的邮件");
  const picker = container.querySelector<HTMLElement>('[role="combobox"][aria-label="邮箱账号"]');
  expect(picker).not.toBeNull();
  await act(async () => picker!.click());
  const next = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => item.textContent === "个人邮箱",
  );
  expect(next).toBeDefined();
  await act(async () => next!.click());
  await appears("暂时无法读取邮件");
  expect(container.textContent).not.toContain("只有第一个账号可见的邮件");
});

it("keeps nothing when the signed-in account changes", async () => {
  let first = true;
  serve((url) => {
    if (url.startsWith("/api/v1/torchling/connected/accounts")) {
      const body = first
        ? accountsBody({ accounts: [gmail] })
        : accountsBody({ accounts: [], uid: "u2" });
      first = false;
      return Response.json(body);
    }
    return undefined;
  });
  await renderPage("mail");
  await appears("工作邮箱");
  sessionUid = "u2";
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ConnectedPage section="mail" uid="u2" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await appears("未连接邮箱");
  expect(container.textContent).not.toContain("工作邮箱");
});

it("shows the account-switched screen when the accounts answer belongs to another account", async () => {
  serve(() => Response.json(accountsBody({ accounts: [gmail], uid: "u2" })));
  await renderPage("mail");
  await appears("账号已切换");
  expect(container.textContent).not.toContain("工作邮箱");
});

it("shows the workspace-denied screen for a cross-space refusal", async () => {
  serve(() => new Response(JSON.stringify({ code: "SPACE_NOT_ALLOWED" }), { status: 403 }));
  await renderPage("mail");
  await appears("无权读取邮件");
});

it("shows the account-switched screen when the session is refused", async () => {
  serve(() => new Response(JSON.stringify({ code: "UNAUTHENTICATED" }), { status: 401 }));
  await renderPage("mail");
  await appears("账号已切换");
});

it("tells the reader an expired authorization needs reconnecting and reads no content", async () => {
  serve(() => Response.json(accountsBody({ accounts: [{ ...gmail, state: "expired" as const }] })));
  await renderPage("mail");
  await appears("授权已过期或连接异常，需要重新连接。");
  expect(
    container.querySelector<HTMLAnchorElement>('a[href="/w/capability/apps"]')?.textContent,
  ).toBe("重新连接");
  expect(mailContentFetches()).toBe(0);
});

it("tells the reader a rejected authorization was revoked", async () => {
  serve(() => Response.json(accountsBody({ accounts: [{ ...gmail, state: "revoked" as const }] })));
  await renderPage("mail");
  await appears("连接已断开，之前的授权不再可用。");
});

it("shows a permission-denied content screen once a channel exists", async () => {
  serve((url) => {
    if (url.startsWith("/api/v1/torchling/connected/accounts")) {
      return Response.json(accountsBody({ accounts: [gmail], content: { available: true } }));
    }
    if (url.startsWith("/api/v1/torchling/connected/mail")) {
      return new Response(null, { status: 403 });
    }
    return undefined;
  });
  await renderPage("mail");
  await appears("无权读取该账号的邮件。");
  expect(recheckSessionOnUnauthorized).not.toHaveBeenCalled();
});

it("shows a read failure with a retry", async () => {
  serve(() => new Response(null, { status: 500 }));
  await renderPage("mail");
  await appears("无法读取连接状态。");
  expect(
    Array.from(container.querySelectorAll("button")).some(
      (button) => button.textContent === "重试",
    ),
  ).toBe(true);
});

it("re-reads the accounts when the connection change signal arrives", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  subscribe.mockImplementation(async function* () {
    yield { type: "integrations" };
  });
  serve(() => Response.json(accountsBody({ accounts: [gmail] })));
  await renderPage("mail");
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(container.textContent).toContain("工作邮箱");
  expect(accountsFetches()).toBe(2);
});

it("joins both opening frames on the private stream without cancelling a space and trails a later change once", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const change = deferred();
  const hold = deferred();
  const jobs: AbortSignal[] = [];
  let directoryReads = 0;
  subscribe.mockImplementation(async function* (_input, { signal }) {
    yield { type: "roster" };
    yield { type: "integrations" };
    await change.promise;
    yield { type: "integrations" };
    yield* await openUntilStopped(signal);
  });
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/workspaces")) {
      const data = directory();
      if (directoryReads++ > 0) data.spaces.reverse();
      return Response.json(data);
    }
    if (url.includes("/connected/accounts"))
      return Response.json(accountsBody({ section: "calendar", accounts: [googleCalendar] }));
    if (url.includes("/work-items")) {
      jobs.push(init!.signal!);
      await hold.promise;
      return Response.json({
        ok: true,
        uid: "u1",
        layers: {},
        viewerTz: new URL(url, "https://example.invalid").searchParams.get("viewerTz"),
      });
    }
    return Response.json({ configured: false });
  });
  await renderPage("calendar");
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(subscribe.mock.calls[0]?.[1].context.spaceId).toBe("s1");
  expect(directoryReads).toBe(2);
  expect(jobs).toHaveLength(2);
  expect(jobs.every((signal) => !signal.aborted)).toBe(true);
  await act(async () => change.resolve());
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(jobs).toHaveLength(2);
  expect(jobs.every((signal) => !signal.aborted)).toBe(true);
  await act(async () => hold.resolve());
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(jobs).toHaveLength(4);
});

it("evicts the previous scope's work rows when the directory revokes a space", async () => {
  let revoked = false;
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/workspaces")) {
      const data = directory();
      if (revoked) data.spaces = data.spaces.filter((space) => space.id !== "project");
      return Response.json(data);
    }
    if (url.includes("/connected/accounts"))
      return Response.json(accountsBody({ section: "calendar", accounts: [] }));
    if (url.includes("/work-items")) {
      const spaceId = new Headers(init?.headers).get("x-rakazo-space-id");
      const params = new URL(url, "https://example.invalid").searchParams;
      return Response.json({
        ok: true,
        uid: "u1",
        viewerTz: params.get("viewerTz"),
        layers: {
          taskDue: [
            {
              spaceId,
              workId: "task",
              dateVersion: 1,
              dueLocalDate: params.get("from"),
              title: spaceId === "project" ? "项目样品验收" : "个人计划",
            },
          ],
        },
      });
    }
    return Response.json({ configured: false });
  });
  await renderPage("calendar");
  await appears("项目样品验收");
  revoked = true;
  await act(async () => {
    await client.invalidateQueries({ queryKey: ["torchling", "directory", "u1"] });
  });
  await appears("个人计划");
  expect(container.textContent).not.toContain("项目样品验收");
  await vi.waitFor(() =>
    expect(
      JSON.stringify(client.getQueriesData({ queryKey: ["torchling", "work-schedule", "u1"] })),
    ).not.toContain("项目样品验收"),
  );
});

it("aborts work reads and discards all schedule rows after leaving the calendar", async () => {
  const hold = deferred<Response>();
  const signals: AbortSignal[] = [];
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/workspaces")) return Response.json(directory());
    if (url.includes("/connected/accounts"))
      return Response.json(accountsBody({ section: "calendar", accounts: [] }));
    if (url.includes("/work-items")) {
      signals.push(init!.signal!);
      return hold.promise;
    }
    return Response.json({ configured: false });
  });
  await renderPage("calendar");
  expect(signals).toHaveLength(2);
  await act(async () => root.render(null));
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  await vi.waitFor(() =>
    expect(client.getQueriesData({ queryKey: ["torchling", "work-schedule", "u1"] })).toHaveLength(
      0,
    ),
  );
});

it("keeps the calendar date selection usable while the content channel is closed", async () => {
  serve(() => Response.json(accountsBody({ section: "calendar", accounts: [googleCalendar] })));
  await renderPage("calendar");
  await appears("工作日历");
  expect(container.textContent).toContain("Google 日历");
  await appears("暂时无法读取日程");
  const month = () => container.querySelector('[aria-label="日程月份"]')?.textContent ?? "";
  const before = month();
  expect(before).toMatch(/^\d{4}年\d{1,2}月$/);
  await act(async () => {
    container.querySelector<HTMLButtonElement>('button[aria-label="下个月"]')?.click();
  });
  await vi.waitFor(() => expect(month()).not.toBe(before));
  const target = new Date();
  target.setDate(1);
  target.setMonth(target.getMonth() + 1);
  const label = `${target.getFullYear()}年${target.getMonth() + 1}月15日`;
  const day = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  expect(day).not.toBeNull();
  await act(async () => {
    day?.click();
  });
  expect(day?.getAttribute("aria-pressed")).toBe("true");
  expect(
    request.mock.calls.some(([input]) =>
      String(input).startsWith("/api/v1/torchling/connected/calendar"),
    ),
  ).toBe(false);
});

async function searchFor(label: string, query: string) {
  const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
it("omits unavailable write controls and searches only authorized mail without changing unread status", async () => {
  serve((url) =>
    url.includes("/accounts?")
      ? Response.json(accountsBody({ accounts: [gmail], content: { available: true } }))
      : Response.json({
          items: ["合同", "计划"].map((subject, i) => ({
            id: String(i),
            subject,
            from: "项目组",
            preview: "进度",
            receivedAt: new Date().toISOString(),
            unread: i === 0,
          })),
        }),
  );
  await renderPage("mail");
  await appears("合同");
  expect(container.textContent).toContain("当前邮箱为只读");
  expect([...container.querySelectorAll("button")].map((b) => b.textContent).join(" ")).not.toMatch(
    /新建邮件|彻底删除|拒收|回复|转发/,
  );
  expect(container.querySelector('[data-unread="true"] [aria-label="未读"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="1 封未读"]')).not.toBeNull();
  await searchFor("搜索邮件", "计划");
  expect(container.textContent).not.toContain("合同");
  expect(container.textContent).toContain("计划");
  await searchFor("搜索邮件", "不存在");
  expect(container.textContent).toContain("没有匹配的邮件");
  expect(mailContentFetches()).toBe(1);
});
it.each([404, 501])("shows an actionable card for unavailable mail, HTTP %s", async (status) => {
  serve((url) =>
    url.includes("/accounts?")
      ? Response.json(accountsBody({ accounts: [gmail], content: { available: true } }))
      : new Response(null, { status }),
  );
  await renderPage("mail");
  await appears("读取服务暂不可用");
  expect(container.querySelector('[role="status"]')?.textContent).toContain("暂时无法读取邮件");
  expect(container.textContent).not.toContain(String(status));
  const retry = [...container.querySelectorAll("button")].find((b) => b.textContent === "重试")!;
  await act(async () => retry.click());
  await vi.waitFor(() => expect(mailContentFetches()).toBe(2));
});
it("switches month, week and day with an independent calendar filter and search", async () => {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8);
  serve((url) =>
    url.includes("/accounts?")
      ? Response.json(
          accountsBody({
            section: "calendar",
            accounts: [googleCalendar],
            content: { available: true },
          }),
        )
      : Response.json({
          calendars: [
            { id: "a", name: "个人安排" },
            { id: "b", name: "团队安排" },
          ],
          items: ["个人提醒", "团队同步"].map((title, i) => ({
            id: title,
            title,
            calendarId: i ? "b" : "a",
            startsAt: from.toISOString(),
            endsAt: new Date(+from + 3600000).toISOString(),
          })),
        }),
  );
  await renderPage("calendar");
  await appears("团队同步");
  expect(container.querySelectorAll('[aria-label="迷你月历"] button[aria-pressed]')).toHaveLength(
    42,
  );
  expect(container.querySelectorAll('[aria-label="月视图"] button[aria-pressed]')).toHaveLength(42);
  expect(
    container.querySelectorAll('[aria-label="月视图"] button:not([aria-pressed])'),
  ).toHaveLength(2);
  const choice = container.querySelector<HTMLElement>('[role="checkbox"][aria-label="团队安排"]')!;
  await act(async () => choice.click());
  expect(container.textContent).not.toContain("团队同步");
  expect(container.textContent).toContain("个人提醒");
  for (const [label, count] of [
    ["周", 7],
    ["日", 1],
  ] as const) {
    const tab = [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find(
      (b) => b.textContent === label,
    )!;
    await act(async () => tab.click());
    await appears("个人提醒");
    expect(container.querySelectorAll(`[aria-label="${label}视图"] section`)).toHaveLength(count);
    expect(container.textContent).not.toContain("团队同步");
  }
  await searchFor("搜索日程", "无匹配");
  expect(container.textContent).not.toContain("个人提醒");
  expectPrivateRequests("/connected/calendar?", 3);
  const ranges = request.mock.calls
    .map(([url]) => String(url))
    .filter((url) => url.includes("/calendar?"))
    .map((url) => new URL(url, "https://example.test").searchParams);
  expect(
    ranges.map((params) =>
      Math.round((Date.parse(params.get("to")!) - Date.parse(params.get("from")!)) / 86400000),
    ),
  ).toEqual([42, 7, 1]);
});

function expectPrivateRequests(path: string, count: number) {
  const requests = request.mock.calls.filter(([url]) => String(url).includes(path));
  expect(requests).toHaveLength(count);
  for (const [, options] of requests) {
    expect(new Headers(options?.headers).get("x-rakazo-space-id")).toBe("s1");
    expect(options?.signal).toBeDefined();
  }
}

it.each(["mail", "calendar"] as const)(
  "clears the %s page and rechecks the session on content 401",
  async (section) => {
    serve((url) =>
      url.includes("/accounts?")
        ? Response.json(
            accountsBody({
              section,
              accounts: [section === "mail" ? gmail : googleCalendar],
              content: { available: true },
            }),
          )
        : new Response(null, { status: 401 }),
    );
    await renderPage(section);
    await appears("登录状态已变化");
    expect(container.textContent).not.toMatch(/工作邮箱|工作日历/);
    expect(recheckSessionOnUnauthorized).toHaveBeenCalledWith(401);
    expectPrivateRequests(`/connected/${section}?`, 1);
  },
);

it("drops the authorized mail list too when a detail request gets 401", async () => {
  serve((url) =>
    url.includes("/accounts?")
      ? Response.json(accountsBody({ accounts: [gmail], content: { available: true } }))
      : url.includes("/mail?")
        ? Response.json({
            items: [
              {
                id: "m",
                from: "测试",
                subject: "会话内标题",
                preview: "摘要",
                receivedAt: new Date().toISOString(),
                unread: true,
              },
            ],
          })
        : new Response(null, { status: 401 }),
  );
  await renderPage("mail");
  await appears("会话内标题");
  const item = [...container.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("会话内标题"),
  );
  await act(async () => item!.click());
  await appears("登录状态已变化");
  expect(container.textContent).not.toMatch(/会话内标题|工作邮箱|摘要/);
  expect(recheckSessionOnUnauthorized).toHaveBeenCalledTimes(1);
});

it("retains the three panes without a connection and explains member access in place", async () => {
  serve(() => Response.json(accountsBody({ accounts: [] })));
  await renderPage("mail");
  await appears("未连接邮箱");
  for (const name of ["邮件文件夹", "邮件列表", "邮件详情", "搜索邮件"])
    expect(container.querySelector(`[aria-label="${name}"]`)).toBeTruthy();
  expect(container.querySelector('[aria-label="邮件工具"]')).toBeNull();
  await act(async () => container.querySelector("a")!.click());
  await appears("请联系企业管理员");
  expect(mailContentFetches()).toBe(0);
});
it("keeps a full week of time slots when reading is disabled", async () => {
  serve(() => Response.json(accountsBody({ section: "calendar", accounts: [] })));
  await renderPage("calendar");
  await appears("未连接日历");
  const tab = [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (t) => t.textContent === "周",
  );
  await act(async () => tab!.click());
  expect(container.querySelectorAll('[aria-label="周视图"] section')).toHaveLength(7);
  expect(container.textContent).toContain("09:00");
  expect(container.textContent).not.toContain("暂无日程");
  expect(
    request.mock.calls.filter(([path]) => String(path).includes("connected/calendar")),
  ).toHaveLength(0);
});
it("checks the account and read-only flags on local previews before showing messages", async () => {
  const flags = {
    preview: true,
    readOnly: true,
    canSend: false,
    external: false,
    accountId: gmail.id,
  };
  serve((url) =>
    url.includes("/accounts")
      ? Response.json(accountsBody({ accounts: [gmail], content: { available: true, ...flags } }))
      : Response.json({
          ...flags,
          accountId: outlook.id,
          items: [
            {
              id: "m",
              from: "示例",
              subject: "另一个账号",
              receivedAt: new Date().toISOString(),
              preview: "测试",
              unread: false,
            },
          ],
        }),
  );
  await renderPage("mail");
  await appears("本机只读预览");
  await appears("无权读取该账号的邮件。");
  expect(container.textContent).not.toContain("另一个账号");
});

it("keeps local mail read-only from list to detail with the same account", async () => {
  const flags = {
    preview: true,
    readOnly: true,
    canSend: false,
    external: false,
    accountId: gmail.id,
  };
  const entry = {
    id: "mail-1",
    subject: "项目评审安排",
    receivedAt: new Date().toISOString(),
    from: "测试团队",
  };
  serve((url) =>
    url.includes("/accounts")
      ? Response.json(accountsBody({ accounts: [gmail], content: { available: true, ...flags } }))
      : url.includes("/mail?")
        ? Response.json({ ...flags, items: [{ ...entry, preview: "会议摘要", unread: true }] })
        : Response.json({
            ...flags,
            ...entry,
            preview: "会议摘要",
            to: "小夏",
            body: "请确认评审时间",
          }),
  );
  await renderPage("mail");
  await appears("本机只读预览");
  await appears(entry.subject);
  await act(async () =>
    [...container.querySelectorAll("button")]
      .find((b) => b.textContent?.includes(entry.subject))!
      .click(),
  );
  await appears("请确认评审时间");
  expect(container.querySelector('[aria-label="邮件工具"]')).toBeNull();
  expect(mailContentFetches()).toBe(2);
  expect(
    request.mock.calls.every(([, options]) => !options?.method || options.method === "GET"),
  ).toBe(true);
});
it("filters a local preview by its actual calendar without an external write", async () => {
  const flags = {
    preview: true,
    readOnly: true,
    canSend: false,
    external: false,
    accountId: googleCalendar.id,
  };
  const now = new Date();
  now.setHours(10, 0, 0, 0);
  serve((url) =>
    url.includes("/accounts")
      ? Response.json(
          accountsBody({
            section: "calendar",
            accounts: [googleCalendar],
            content: { available: true, ...flags },
          }),
        )
      : url.includes("/calendar/event-1?")
        ? Response.json({
            ...flags,
            id: "event-1",
            calendarId: "team",
            title: "发布评审",
            description: "核对排期",
            startsAt: now.toISOString(),
            endsAt: new Date(now.getTime() + 3600000).toISOString(),
          })
        : Response.json({
            ...flags,
            calendars: [
              { id: "team", name: "团队协作" },
              { id: "focus", name: "个人专注" },
            ],
            items: [
              {
                id: "event-1",
                calendarId: "team",
                title: "发布评审",
                startsAt: now.toISOString(),
                endsAt: new Date(now.getTime() + 3600000).toISOString(),
              },
            ],
          }),
  );
  await renderPage("calendar");
  await appears("发布评审");
  expect(container.textContent).toContain("个人专注");
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="已选日期"] button')!.click(),
  );
  expect(document.body.textContent).toContain("核对排期");
  expect(String(request.mock.calls.at(-1)?.[0])).toContain("/calendar/event-1?accountId=cal1");
  await act(async () =>
    container.querySelector<HTMLElement>('[role="checkbox"],input[type=checkbox]')!.click(),
  );
  expect(container.textContent).not.toContain("发布评审");
  expect(
    request.mock.calls.every(([, options]) => !options?.method || options.method === "GET"),
  ).toBe(true);
});

function demoButton() {
  return [...container.querySelectorAll("button")].find(
    (button) => button.textContent === "体验示例",
  );
}

it.each(["mail", "calendar"] as const)(
  "isolates the opt-in %s tutorial from an empty account list and never sends example reads",
  async (section) => {
    serve(() => Response.json(accountsBody({ section, accounts: [] })));
    await renderPage(section);
    const notice = section === "mail" ? "未连接邮箱" : "未连接日历";
    await appears(notice);
    expect(container.textContent).not.toMatch(/读书会邀请|示例小组讨论|本机只读预览/);
    const calls = request.mock.calls.length;
    await act(async () => demoButton()!.click());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toMatch(/本地演示.*只读预览.*离线教学示例/);
    if (section === "mail") {
      expect(dialog.querySelectorAll('[aria-label="邮件文件夹"] button')).toHaveLength(6);
      expect(dialog.querySelector('[aria-label="邮件工具"]')).toBeNull();
      const letter = [...dialog.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("读书会邀请"),
      )!;
      await act(async () => letter.click());
      expect(dialog.querySelector('[aria-label="邮件详情"]')?.textContent).toMatch(
        /此前沟通.*示例书目.pdf/s,
      );
      expect(dialog.querySelector("a[download]")).toBeNull();
      await act(async () =>
        [...dialog.querySelectorAll("button")].find((b) => b.textContent === "草稿箱")!.click(),
      );
      expect(dialog.textContent).toContain("邀请草稿");
      expect(dialog.textContent).not.toContain("读书会邀请");
    } else {
      expect(dialog.querySelectorAll('[role="checkbox"]')).toHaveLength(2);
      expect(dialog.querySelectorAll('[aria-label="月视图"] button[aria-pressed]')).toHaveLength(
        42,
      );
      expect(dialog.textContent).toContain("示例跨日交流会");
      expect(dialog.textContent).toContain("示例小组讨论");
      await act(async () =>
        dialog.querySelector<HTMLElement>('[role="checkbox"][aria-label="示例协作日历"]')!.click(),
      );
      expect(dialog.textContent).not.toContain("示例小组讨论");
      expect(dialog.textContent).toContain("示例阅读时间");
      const tab = [...dialog.querySelectorAll<HTMLElement>('[role="tab"]')].find(
        (t) => t.textContent === "日",
      )!;
      await act(async () => tab.click());
      expect(dialog.querySelector('[aria-label="日视图"]')?.textContent).toContain("示例阅读时间");
      expect(dialog.textContent).not.toMatch(/预定会议|新建日程/);
      expect(dialog.textContent).toContain("当前仅支持查看");
    }
    await act(async () =>
      [...dialog.querySelectorAll("button")].find((b) => b.textContent === "退出示例")!.click(),
    );
    expect(container.textContent).toContain(notice);
    expect(container.textContent).not.toMatch(/示例阅读时间|示例书目.pdf/);
    expect(
      client
        .getQueryCache()
        .getAll()
        .some((q) => JSON.stringify(q.state.data ?? null).includes("示例")),
    ).toBe(false);
    expect(request).toHaveBeenCalledTimes(calls);
    expect(
      request.mock.calls.every(([path]) => !String(path).match(/connected\/(mail|calendar)/)),
    ).toBe(true);
  },
);
it.each([401, 403])(
  "closes the tutorial and clears all examples immediately after a %s recheck",
  async (status) => {
    let denied = false;
    serve(() =>
      denied ? new Response(null, { status }) : Response.json(accountsBody({ accounts: [] })),
    );
    await renderPage("mail");
    await appears("未连接邮箱");
    await act(async () => demoButton()!.click());
    expect(document.body.textContent).toContain("读书会邀请");
    denied = true;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["torchling", "u1", "connected", "mail"] });
    });
    expect(demoButton()).toBeUndefined();
    expect(document.body.textContent).not.toMatch(/读书会邀请|体验示例|本地演示/);
    expect(container.textContent).toMatch(/账号已切换|无权读取邮件/);
    expect(mailContentFetches()).toBe(0);
  },
);
it.each(["revoked", "expired", "pending", "connected"] as const)(
  "does not fill %s accounts with offline examples when the read channel is closed",
  async (state) => {
    serve(() => Response.json(accountsBody({ accounts: [{ ...gmail, state }] })));
    await renderPage("mail");
    await appears("工作邮箱");
    expect(demoButton()).toBeUndefined();
    expect(container.textContent).not.toMatch(/本地演示|读书会邀请/);
    expect(mailContentFetches()).toBe(0);
  },
);
it("does not infer example access when the channel state is unknown", async () => {
  serve(() => Response.json(accountsBody({ accounts: [], content: { available: false } })));
  await renderPage("mail");
  await appears("未连接邮箱");
  expect(demoButton()).toBeUndefined();
  expect(mailContentFetches()).toBe(0);
});
it.each(["mail", "calendar"] as const)(
  "reads %s only through the explicitly authorized local account even without external sync",
  async (section) => {
    const account = {
      id: `tl34-local-${section}`,
      displayName: "已获权的本机账号",
      providerLabel: "已连接应用",
      state: "connected" as const,
    };
    const flags = {
      preview: true,
      canSend: false,
      readOnly: true,
      external: false,
      accountId: account.id,
    };
    serve((url) =>
      url.includes("/accounts?")
        ? Response.json(
            accountsBody({ section, accounts: [account], content: { available: true, ...flags } }),
          )
        : Response.json({ ...flags, items: [] }),
    );
    await renderPage(section);
    await appears("本机只读预览");
    await appears("本地演示");
    expect(demoButton()).toBeUndefined();
    expect(
      request.mock.calls.filter(([url]) =>
        String(url).includes(`/connected/${section}?accountId=${account.id}`),
      ),
    ).toHaveLength(1);
    expect(
      request.mock.calls.every(([, options]) => !options?.method || options.method === "GET"),
    ).toBe(true);
  },
);

it("removes an open example when the server reports a revoked connection", async () => {
  let revoked = false;
  serve(() =>
    Response.json(
      accountsBody({
        section: "calendar",
        accounts: revoked ? [{ ...googleCalendar, state: "revoked" }] : [],
      }),
    ),
  );
  await renderPage("calendar");
  await appears("未连接日历");
  await act(async () => demoButton()!.click());
  expect(document.body.textContent).toContain("示例小组讨论");
  revoked = true;
  await act(async () => {
    await client.invalidateQueries({ queryKey: ["torchling", "u1", "connected", "calendar"] });
  });
  await appears("之前的授权不再可用");
  expect(document.body.textContent).not.toMatch(/示例小组讨论|本地演示|体验示例/);
  expect(request.mock.calls.some(([url]) => String(url).includes("/connected/calendar"))).toBe(
    false,
  );
});

it("only requests work in actionable spaces, including explicitly managed shared spaces", async () => {
  const seen: string[] = [];
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/workspaces"))
      return Response.json({
        ...directory(),
        spaces: [
          ...directory().spaces,
          { id: "ai", kind: "ai-organization" },
          { id: "allowed", kind: "shared", manager: true },
          { id: "missing", kind: "shared" },
          { id: "denied", kind: "shared", manager: false },
          { id: "unknown", kind: "other", manager: true },
        ],
      });
    if (url.includes("/connected/accounts"))
      return Response.json(accountsBody({ section: "calendar", accounts: [] }));
    if (url.includes("/work-items")) {
      seen.push(new Headers(init?.headers).get("x-rakazo-space-id")!);
      return Response.json({
        ok: true,
        uid: "u1",
        layers: {},
        viewerTz: new URL(url, "https://example.invalid").searchParams.get("viewerTz"),
      });
    }
    return Response.json({ configured: false });
  });
  await renderPage("calendar");
  await vi.waitFor(() => expect(seen.sort()).toEqual(["ai", "allowed", "project", "s1"]));
});
