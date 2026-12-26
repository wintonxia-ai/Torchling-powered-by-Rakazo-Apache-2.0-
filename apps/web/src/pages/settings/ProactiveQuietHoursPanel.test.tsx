// @vitest-environment jsdom
import { effectiveProactiveLimits, proactiveDefaults, proactiveOrgDefaults } from "@rakazo/core";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { EnterpriseAccess } from "../../shell-v3/enterprise-access";
import {
  bindNavigationSession,
  navigationAccess,
  navigationKey,
} from "../../shell-v3/navigation-cache";
import { announce } from "../../stage-a/live/transport";
import { ProactiveQuietHoursPanel } from "./ProactiveQuietHoursPanel";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: QueryClient;
let settings: typeof proactiveDefaults;
let policy: typeof proactiveOrgDefaults;
let user: { costCny: number; tokens: number };
const writes = vi.fn();
const read = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  bindNavigationSession("u", "org");
  client = new QueryClient();
  settings = { ...proactiveDefaults };
  policy = { ...proactiveOrgDefaults };
  user = { costCny: 3.75, tokens: 150000 };
  writes.mockReset();
  read.mockReset().mockImplementation(async (path: string, init: RequestInit) => {
    const name = path.split("/").at(-1);
    if (init.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      writes(path, body);
      Object.assign(name === "settings" ? settings : policy, body);
    }
    const limits = effectiveProactiveLimits(settings, policy);
    if (name === "settings") return Response.json({ ...settings, ...limits });
    if (name === "org-policy") return Response.json(policy);
    if (name === "usage")
      return Response.json({ month: "2026-12", user, org: { costCny: 6, tokens: 400000 }, limits });
    throw new Error(path);
  });
  vi.stubGlobal("fetch", read);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  bindNavigationSession(null, null);
});
async function render(admin = false) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="u">
          <EnterpriseAccess.Provider value={{ uid: "u", admin }}>
            <ProactiveQuietHoursPanel />
          </EnterpriseAccess.Provider>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await act(flush);
}
async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent === label);
  expect(button, label).toBeDefined();
  await act(async () => button?.click());
}
async function change(label: string, value: string) {
  const input = [...host.querySelectorAll("label")].find((l) => l.textContent === label)?.control;
  expect(input, label).toBeInstanceOf(HTMLInputElement);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const bars = () =>
  [...host.querySelectorAll('[role="progressbar"]')].map((el) => el.getAttribute("aria-valuenow"));

it("scopes the read and shows the two effective monthly limits without enterprise controls", async () => {
  await render();
  const [q] = client.getQueryCache().getAll();
  expect(q?.queryKey).toContainEqual(navigationKey("u", null));
  expect(q?.gcTime).toBe(0);
  expect(host.textContent).toContain("30 万 Token");
  expect(host.textContent).toContain("3.75");
  expect(host.textContent).toContain("150,000 / 300,000");
  expect(bars()).toEqual(["37.5", "50"]);
  expect(host.textContent).not.toContain("企业主动巡检预算");
  expect(host.textContent).not.toContain("调整企业策略");
});

it("patches overnight hours, weekends and both briefing windows without overwriting inherited budgets", async () => {
  await render();
  await click("调整个人设置");
  await change("开始勿扰", "23:15");
  await change("结束勿扰", "07:00");
  await change("早报时间", "08:05");
  await change("晚报时间", "19:40");
  await act(async () => host.querySelectorAll<HTMLElement>('[role="switch"]')[1]?.click());
  await click("保存个人设置");
  await act(flush);
  expect(writes).toHaveBeenCalledWith("/api/torchling/proactive/settings", {
    quietStartMin: 1395,
    quietEndMin: 420,
    quietWeekends: false,
    morningDigestMin: 485,
    eveningDigestMin: 1180,
  });
  expect(host.textContent).toContain("23:15 – 07:00");
  expect(host.textContent).not.toContain("周末全天静默");
});

it("enforces company caps and refreshes the personal budget on save and live usage changes", async () => {
  await render();
  await click("调整个人设置");
  await change("每个助手每日主动提醒次数", "3");
  expect(host.querySelector("form")?.checkValidity()).toBe(false);
  await change("每个助手每日主动提醒次数", "1");
  await change("个人每月金额（元）", "7.5");
  await change("个人每月 Token", "200000");
  await click("保存个人设置");
  await act(flush);
  expect(writes).toHaveBeenCalledWith("/api/torchling/proactive/settings", {
    botDailyProactiveCap: 1,
    monthlyProactiveCapCny: 7.5,
    monthlyProactiveTokenCap: 200000,
  });
  expect(bars()).toEqual(["50", "75"]);
  user.tokens = 250000;
  await act(async () => {
    announce("refresh", "execution");
    await flush();
  });
  await act(flush);
  expect(bars()).toEqual(["50", "100"]);
  expect(host.textContent).toContain("已达上限");
});

it("updates enterprise policy separately and handles a zero token cap", async () => {
  await render(true);
  await click("调整企业策略");
  await change("企业每月金额（元）", "120");
  await change("每人每月 Token 上限", "0");
  await click("保存企业策略");
  await act(flush);
  expect(writes).toHaveBeenCalledWith("/api/torchling/proactive/org-policy", {
    monthlyProactiveCapCny: 120,
    defaultUserMonthlyTokenCap: 0,
  });
  expect(bars()).toEqual(["37.5", "100", "5", "8"]);
});

it("hides the panel without retrying when the proactive tables are absent", async () => {
  read.mockImplementation(async () =>
    Response.json({ code: "PROACTIVE_UNAVAILABLE" }, { status: 503 }),
  );
  await render();
  expect(client.getQueryCache().getAll()[0]?.state.data).toBeNull();
  expect(host.childElementCount).toBe(0);
  expect(read).toHaveBeenCalledTimes(3);
});

it("hides the panel if a settings write hits an unavailable rollout", async () => {
  await render();
  await click("调整个人设置");
  await change("开始勿扰", "23:30");
  read.mockResolvedValueOnce(Response.json({ code: "PROACTIVE_UNAVAILABLE" }, { status: 503 }));
  await click("保存个人设置");
  await act(flush);
  expect(host.childElementCount).toBe(0);
});

it("can switch off both schedules without discarding the configured times", async () => {
  await render();
  await click("调整个人设置");
  const [quiet, , digest] = host.querySelectorAll<HTMLElement>('[role="switch"]');
  await act(async () => quiet?.click());
  await act(async () => digest?.click());
  expect(host.querySelector('input[type="time"]')).toBeNull();
  await click("保存个人设置");
  expect(writes).toHaveBeenCalledWith("/api/torchling/proactive/settings", {
    quietEnabled: false,
    digestEnabled: false,
  });
});
it.each([401, 403])("reports a %i and removes stale data on refetch", async (status) => {
  await render();
  expect(host.textContent).toContain("勿扰时段");
  read.mockImplementation(async () => Response.json({}, { status }));
  await act(async () => {
    await client.refetchQueries();
  });
  expect(navigationAccess().blocked).toBe(status);
  expect(host.childElementCount).toBe(0);
});
