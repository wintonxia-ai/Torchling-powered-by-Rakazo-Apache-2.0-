// @vitest-environment jsdom

import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { sendCustomerMessage } from "./api";
import { CustomerSessionPage } from "./CustomerSessionPage";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const request = vi.fn<typeof fetch>();
const now = Date.parse("2026-12-13T07:00:00Z");
const channel = ["assistant", "customer"].map((speaker, i) => ({
  id: `11111111-1111-4111-8111-11111111111${i}`,
  line: 1,
  speaker,
  createdAt: new Date(now - 2000 + i * 1000).toISOString(),
  expiresAt: new Date(now + 60000).toISOString(),
}));
function records() {
  respond({ records: channel });
  for (const [index, row] of channel.entries())
    respond({ record: { ...row, text: index === 0 ? "助手答复甲" : "客户提问甲" } });
}
let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;

beforeEach(() => {
  vi.setSystemTime(now);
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
  request.mockResolvedValueOnce(Response.json(data, { status }));
}

async function settle() {
  await act(async () => {
    await flush();
  });
}

async function show(onSend?: (body: string) => Promise<void>, route = "/torchling/customer") {
  records();
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[route]}>
        <CustomerSessionPage uid="member" onOpenInternalFeature={() => {}} onSend={onSend} />
      </MemoryRouter>,
    ),
  );
  await settle();
  await settle();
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

function composer() {
  return host.querySelector<HTMLInputElement>("input")!;
}

async function type(value: string) {
  await act(async () => {
    const field = composer();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("renders the sessions, disclaimer lines, chat bubbles and project context from the channel data", async () => {
  await show();
  expect(host.textContent).toContain("NexusOne");
  expect(host.textContent).toContain("项目助手会话");
  expect(host.textContent).toContain("助手答复甲");
  expect(host.textContent).toContain("客户提问甲");
  expect(host.textContent).toContain("当前授权项目");
  expect(host.querySelector('.torchling-customer-portal[data-theme="light"]')).not.toBeNull();
  expect(document.documentElement.classList.contains("torchling-customer-portal")).toBe(false);
});

it("loads only the customer gateway without employee credentials or workspace headers", async () => {
  await show();
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "/api/v1/nexusone/customer/records",
    ...channel.map((r) => `/api/v1/nexusone/customer/records/${r.id}`),
  ]);
  for (const [, options] of request.mock.calls) {
    expect(options).toMatchObject({ credentials: "omit", cache: "no-store", redirect: "error" });
    expect(new Headers(options?.headers).has("x-rakazo-space-id")).toBe(false);
  }
});

it("exposes no internal controls even for hostile query params", async () => {
  await show(undefined, "/portal/customer/p?view=internal&reason=replay&admin=1");
  expect(host.textContent).not.toMatch(
    /双线|线一|线二|回放|人工接管|调试|默认禁导出|上海当日有效|场景/,
  );
  expect(
    request.mock.calls.every(([url]) =>
      String(url).startsWith("/api/v1/nexusone/customer/records"),
    ),
  ).toBe(true);
});

it("sends the composer draft through onSend and clears the draft", async () => {
  const sent: string[] = [];
  const work = deferred<void>();
  await show((body) => {
    sent.push(body);
    return work.promise;
  });
  await type("需要帮助");
  await click("发送");
  expect(sent).toEqual(["需要帮助"]);
  records();
  await act(async () => work.resolve(undefined));
  await settle();
  expect(composer().value).toBe("");
});

it("disables the send button when no send handler is given", async () => {
  await show();
  await type("需要帮助");
  expect(button("发送").disabled).toBe(true);
});

it("rejects a line-two detail and never shows the previous content again", async () => {
  await show();
  respond({ records: channel });
  respond({ record: { ...channel[0], line: 2, text: "内部正文" } });
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await settle();
  expect(host.textContent).toContain("当前记录不可用。");
  expect(host.textContent).not.toMatch(/助手答复甲|内部正文/);
});
it("posts only the text and idempotency key to the isolated gateway", async () => {
  const requestId = crypto.randomUUID();
  respond({ id: channel[0]!.id, expiresAt: channel[0]!.expiresAt, replayed: false });
  await sendCustomerMessage("查询进度", requestId);
  expect(request.mock.calls[0]?.[0]).toBe("/api/v1/nexusone/customer/records");
  const options = request.mock.calls[0]?.[1];
  expect(options).toMatchObject({ credentials: "omit", method: "POST" });
  expect(JSON.parse(String(options?.body))).toEqual({ requestId, text: "查询进度" });
});

it("clears the portal at the authorization deadline without a timed network request", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  records();
  await act(async () => root.render(<CustomerSessionPage uid="scope" />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(host.textContent).toContain("助手答复甲");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(59990);
  });
  expect(request).toHaveBeenCalledTimes(3);
  expect(host.textContent).not.toContain("助手答复甲");
});

it("keeps fresh server-authorized messages when the browser clock is behind", async () => {
  vi.setSystemTime(now - 1500);
  await show();
  expect(request).toHaveBeenCalledTimes(3);
  expect(host.textContent).toContain("客户提问甲");
  expect(host.textContent).toContain("助手答复甲");
  expect(host.textContent).not.toContain("记录已失效");
});

it("still clears the channel on a server refusal with a slow browser clock", async () => {
  vi.setSystemTime(now - 1500);
  await show();
  respond({ records: channel });
  respond({ record: { ...channel[0], text: "先前正文" } });
  respond({ code: "FORBIDDEN" }, 403);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await settle();
  expect(host.textContent).toContain("客户通道暂不可用");
  expect(host.textContent).not.toMatch(/客户提问甲|先前正文|助手答复甲/);
});

it("uses the server record day when a slow client has not crossed Shanghai midnight yet", async () => {
  vi.setSystemTime(Date.parse("2026-12-13T15:59:59.900Z"));
  const fresh = {
    ...channel[0],
    createdAt: "2026-12-13T16:00:00.010Z",
    expiresAt: "2026-12-13T16:01:00.000Z",
  };
  respond({
    records: [
      { ...channel[1], createdAt: "2026-12-12T15:59:59.000Z", expiresAt: fresh.expiresAt },
      fresh,
    ],
  });
  respond({ record: { ...fresh, text: "新一天的答复" } });
  await act(async () => root.render(<CustomerSessionPage uid="scope" />));
  await settle();
  expect(host.textContent).toContain("新一天的答复");
  expect(request).toHaveBeenCalledTimes(2);
});
