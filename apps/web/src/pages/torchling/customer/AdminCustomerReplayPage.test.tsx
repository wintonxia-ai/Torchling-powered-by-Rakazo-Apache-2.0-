// @vitest-environment jsdom

import { flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { AdminCustomerReplayPage } from "./AdminCustomerReplayPage";
import type { ReplayList } from "./types";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const request = vi.fn<typeof fetch>();
const nowMs = 1_765_000_000_000;
const atToday = new Date(nowMs - 3_600_000).toISOString();
const atTodayLate = new Date(nowMs - 1_800_000).toISOString();
const atTodayEarly = new Date(nowMs - 7_200_000).toISOString();
const atYesterday = new Date(nowMs - 86_400_000).toISOString();
const kept = {
  id: "r-kept",
  customer: "客户甲",
  user: "u-10001",
  project: "项目甲",
  scenario: "场景甲",
  assistant: "助手甲",
  at: atToday,
  authorizedUntil: null,
};
const stillAuthorized = {
  id: "r-future",
  customer: "客户乙",
  user: "u-10002",
  project: "项目乙",
  scenario: "场景乙",
  assistant: "助手乙",
  at: atTodayLate,
  authorizedUntil: new Date(nowMs + 3_600_000).toISOString(),
};
const staleDay = {
  id: "r-yesterday",
  customer: "客户丙",
  user: "u-10003",
  project: "项目丙",
  scenario: "场景丙",
  assistant: "助手丙",
  at: atYesterday,
  authorizedUntil: null,
};
const expired = {
  id: "r-expired",
  customer: "客户丁",
  user: "u-10004",
  project: "项目丁",
  scenario: "场景丁",
  assistant: "助手丁",
  at: atTodayEarly,
  authorizedUntil: new Date(nowMs - 60_000).toISOString(),
};
const list: ReplayList = {
  records: [kept, stillAuthorized, staleDay, expired],
  dualLine1: [{ id: "d1-1", at: atToday, user: "u-10001", bot: "助手甲", summary: "摘要甲" }],
  dualLine2: [{ id: "d2-1", at: atToday, sender: "内部成员甲", body: "线二内容甲" }],
  permissions: { canReplay: true, canDualLine: true },
};
let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;

beforeEach(() => {
  vi.setSystemTime(nowMs);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset().mockRejectedValue(new Error("Unexpected request")));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function respond(data: unknown, status = 200) {
  const send = (body: unknown, code = 200) =>
    request.mockResolvedValueOnce(Response.json(body, { status: code }));
  if (status !== 200) {
    send(data, status);
    return;
  }
  const value = data as ReplayList;
  if (!value.permissions.canReplay) {
    send({ code: "FORBIDDEN", error: "无权访问" }, 403);
    return;
  }
  const records = wireRows(value);
  send({ records });
  const [one] = records;
  if (!value.permissions.canDualLine) send({ code: "FORBIDDEN", error: "无权访问" }, 403);
  else send({ records: [one] });
  send({ records: [secondLine()] });
}

function secondLine() {
  return {
    ...wireRows(list)[0],
    id: "22222222-2222-4222-a222-222222222222",
    line: 2,
    speaker: "admin",
  };
}
function wireRows(value: ReplayList) {
  return value.records.map((item, i) => ({
    id: `11111111-1111-4111-a111-11111111111${i}`,
    createdAt: item.at,
    expiresAt: item.authorizedUntil ?? new Date(nowMs + 3600000).toISOString(),
    line: 1,
    speaker: "customer",
    customerKey: item.customer,
    userKey: item.user,
    projectId: item.project,
    botId: item.assistant,
    purpose: item.scenario,
  }));
}

function detail(row: object | undefined, text: string) {
  request.mockResolvedValueOnce(Response.json({ record: { ...row, text } }));
}

async function settle() {
  await act(async () => {
    await flush();
  });
}

async function show(data: unknown = list, status = 200) {
  respond(data, status);
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <AdminCustomerReplayPage uid="member" spaceId="inside" />
      </QueryUserProvider>,
    ),
  );
  await settle();
  await settle();
}

async function refetchWith(data: unknown, status = 200) {
  respond(data, status);
  await act(async () => {
    await root.queryClient.refetchQueries({ queryKey: ["torchling", "customer-replay"] });
  });
  await settle();
}

function replayRows() {
  return document.querySelectorAll('table[aria-label="客户回放列表"] tbody tr');
}

function button(name: string) {
  const found = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.textContent === name,
  );
  if (!found) throw new Error(`Missing ${name}: ${document.body.textContent}`);
  return found;
}

async function click(name: string) {
  await act(async () => button(name).click());
  await settle();
}

it("keeps only records that are valid for the current Shanghai day and still authorized", async () => {
  await show();
  expect(replayRows()).toHaveLength(2);
  expect(host.textContent).toContain("客户甲");
  expect(host.textContent).toContain("客户乙");
  expect(host.textContent).not.toContain("客户丙");
  expect(host.textContent).not.toContain("客户丁");
});

it("shows the list scope and export-off status hints", async () => {
  await show();
  expect(host.textContent).toContain("上海当日有效");
  expect(host.textContent).toContain("默认禁导出");
});

it("opens the replay panel with the isolation key for the selected record", async () => {
  await show();
  detail(wireRows(list)[0], "独立回放正文");
  await click("回放");
  expect(request.mock.calls[3]?.[0]).toBe(
    `/api/v1/torchling/customer/replays/${wireRows(list)[0]?.id}`,
  );
  expect(new Headers(request.mock.calls[3]?.[1]?.headers).get("x-rakazo-space-id")).toBe("inside");
  expect(host.textContent).toContain("独立回放正文");
  expect(host.textContent).toContain("回放面板");
  expect(host.textContent).toContain("客户甲 / u-10001 / 项目甲 / 场景甲");
  expect(host.textContent).toContain("仅内部管理员");
});

it("renders zero rows and a denied notice when the caller may not replay", async () => {
  await show({ ...list, permissions: { canReplay: false, canDualLine: true } });
  expect(replayRows()).toHaveLength(0);
  expect(document.querySelectorAll("tbody tr")).toHaveLength(0);
  expect(host.textContent).toContain("无权访问客户回放，请核对登录状态与权限。");
  expect(host.textContent).not.toContain("客户甲");
});

it("clears loaded rows at once when a refetch reports replay is not allowed", async () => {
  await show();
  expect(replayRows()).toHaveLength(2);
  await refetchWith({ ...list, permissions: { canReplay: false, canDualLine: false } });
  expect(replayRows()).toHaveLength(0);
  expect(document.querySelectorAll("tbody tr")).toHaveLength(0);
  expect(host.textContent).toContain("无权访问客户回放，请核对登录状态与权限。");
  expect(host.textContent).not.toContain("客户甲");
});

it("renders zero rows when the replay list fetch is refused", async () => {
  await show({ code: "FORBIDDEN", error: "无权访问" }, 403);
  expect(replayRows()).toHaveLength(0);
  expect(document.querySelectorAll("tbody tr")).toHaveLength(0);
  expect(host.textContent).toContain("无权访问");
  expect(host.textContent).not.toContain("客户甲");
});

it("clears loaded rows at once when a refetch is refused", async () => {
  await show();
  expect(replayRows()).toHaveLength(2);
  await refetchWith({ code: "FORBIDDEN", error: "无权访问" }, 403);
  expect(replayRows()).toHaveLength(0);
  expect(document.querySelectorAll("tbody tr")).toHaveLength(0);
  expect(host.textContent).toContain("无权访问");
  expect(host.textContent).not.toContain("客户甲");
});

it("renders the dual-line blocks when dual-line is allowed", async () => {
  await show();
  expect(host.textContent).toContain("线一");
  expect(host.textContent).toContain("线二");
  expect(request).toHaveBeenCalledTimes(3);
  expect(host.textContent).not.toMatch(/摘要甲|线二内容甲/);
  detail(wireRows(list)[0], "摘要甲");
  await click("查看摘要");
  expect(host.textContent).toContain("摘要甲");
  detail(secondLine(), "线二内容甲");
  await click("查看正文");
  expect(request.mock.calls.map(([path]) => path)).toEqual(
    [
      "/replays",
      "/lines/1",
      "/lines/2",
      "/lines/1/11111111-1111-4111-a111-111111111110",
      "/lines/2/22222222-2222-4222-a222-222222222222",
    ].map((s) => `/api/v1/torchling/customer${s}`),
  );
  expect(host.querySelector(".torchling-customer-portal")).toBeNull();
  expect(host.textContent).toContain("线二内容甲");
});

it("renders no dual-line blocks when dual-line is not allowed", async () => {
  await show({ ...list, permissions: { canReplay: true, canDualLine: false } });
  expect(replayRows()).toHaveLength(2);
  expect(host.textContent).not.toMatch(/线一|线二|无权访问/);
  detail(wireRows(list)[0], "回放仍可读");
  await click("回放");
  expect(host.textContent).toContain("回放仍可读");
  expect(host.textContent).not.toContain("摘要甲");
  expect(host.textContent).not.toContain("线二内容甲");
});

it("isolates a missing detail from other replay rows", async () => {
  await show();
  request.mockResolvedValueOnce(Response.json({}, { status: 404 }));
  await click("回放");
  expect(host.textContent).toContain("当前记录不可用");
  expect(replayRows()).toHaveLength(2);
});

it("discards the page if a replay detail is returned for another scope", async () => {
  await show();
  detail({ ...wireRows(list)[0], projectId: "other" }, "其他项目正文");
  await click("回放");
  expect(host.textContent).not.toContain("其他项目正文");
  expect(replayRows()).toHaveLength(0);
});

it("retires the dual-line section on a detail refusal without clearing the independent list", async () => {
  await show();
  request.mockResolvedValueOnce(Response.json({ code: "FORBIDDEN" }, { status: 403 }));
  await click("查看正文");
  expect(replayRows()).toHaveLength(2);
  expect(host.textContent).not.toMatch(/线一|线二|查看摘要/);
});
