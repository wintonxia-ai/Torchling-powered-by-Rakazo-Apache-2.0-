// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { defaultScheduler, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { EventEditor } from "./EventEditor";
import type { NativeEvent } from "./model";

const event: NativeEvent = {
  id: crypto.randomUUID(),
  own: true,
  revision: 1,
  title: "设计评审",
  notes: "",
  startAt: "2027-01-04T02:00:00Z",
  endAt: "2027-01-04T03:00:00Z",
  timeZone: "Asia/Shanghai",
  allDay: false,
  seriesId: null,
  occurrenceKey: null,
  meetingId: null,
  response: null,
  reminded: false,
};
const people = [
  { email: "planner@example.invalid", isExternal: false },
  { email: "guest@example.org", isExternal: true },
];
const preview = {
  title: event.title,
  method: "REQUEST",
  attendees: people,
  startIso: event.startAt,
  endIso: event.endAt,
  tzid: event.timeZone,
  previewDigest: "b".repeat(64),
  proof: "a".repeat(64),
  expiresAt: Date.now() + 60000,
};
const record = (replied = false) => ({
  pending: null,
  delivery: {
    method: "REQUEST",
    status: "sent",
    revision: 1,
    attendees: people.map((a, i) => ({
      ...a,
      deliveryStatus: "sent",
      partstat: replied ? (i ? "TENTATIVE" : "ACCEPTED") : "NEEDS-ACTION",
    })),
  },
});
const send = vi.fn<typeof fetch>();
let host: HTMLDivElement, root: ReturnType<typeof createQueryRoot>;
beforeEach(() => {
  notifyManager.setScheduler((fn) => fn());
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", send.mockReset());
  host = document.createElement("div");
  document.body.append(host);
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  notifyManager.setScheduler(defaultScheduler);
  vi.unstubAllGlobals();
});
async function show(extra: Partial<NativeEvent> = {}, close = () => {}) {
  await act(async () =>
    root.render(
      <QueryUserProvider value="owner">
        <EventEditor
          event={{ ...event, ...extra }}
          scope={{ uid: "owner", spaceId: "space" }}
          close={close}
        />
      </QueryUserProvider>,
    ),
  );
}
async function click(label: string) {
  const item = [...host.querySelectorAll<HTMLElement>("button,summary")].find((e) =>
    e.textContent?.includes(label),
  );
  expect(item).toBeDefined();
  await act(async () => {
    item!.click();
    await flush();
  });
}
async function waitText(text: string) {
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain(text);
  });
}
async function input() {
  await show();
  await click("邮件邀请与回执");
  await waitText("预览邮件邀请");
  const field = host.querySelector<HTMLInputElement>("#invitation-emails")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      field,
      people.map((a) => a.email).join("，"),
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("预览邮件邀请");
}
it("binds a separate confirmation to the isolated recipient preview and refreshes RSVP without another send", async () => {
  send
    .mockResolvedValueOnce(Response.json({ pending: null, delivery: null }))
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json(record()))
    .mockResolvedValueOnce(Response.json(record(true)));
  await input();
  await waitText("名单已隔离");
  expect(host.textContent).toContain("外部 · guest@example.org");
  expect(host.textContent).toContain("内部 · planner@example.invalid");
  expect(host.textContent).not.toContain(preview.previewDigest);
  expect(send).toHaveBeenCalledTimes(2);

  await click("确认发送邀请");
  await waitText("待回复");
  expect(JSON.parse(String(send.mock.calls[2]?.[1]?.body))).toEqual({
    ...JSON.parse(String(send.mock.calls[1]?.[1]?.body)),
    previewDigest: preview.previewDigest,
    proof: preview.proof,
    expiresAt: preview.expiresAt,
    confirmed: true,
  });
  await click("刷新回执");
  await waitText("已接受");
  expect(host.textContent).toContain("暂定");
  expect(send.mock.calls.filter(([url]) => String(url).endsWith("/confirm"))).toHaveLength(1);
});
it("keeps the recipient draft and explains a missing mailbox", async () => {
  send
    .mockResolvedValueOnce(Response.json({ pending: null, delivery: null }))
    .mockResolvedValueOnce(
      Response.json({ ok: false, code: "MAILBOX_UNAVAILABLE" }, { status: 422 }),
    );
  await input();
  await waitText("企业邮箱尚未开通");
  expect(host.querySelector<HTMLInputElement>("#invitation-emails")?.value).toContain(
    "guest@example.org",
  );
  expect(host.textContent).not.toContain("确认发送邀请");
});
it("never offers invitation controls for attendees or external mail", async () => {
  await show({ own: false });
  expect(host.textContent).not.toContain("邮件邀请");
  await show({ source: "external_mail", tainted: true });
  expect(host.textContent).not.toContain("邮件邀请");
  expect(send).not.toHaveBeenCalled();
});
it("allows only explicit reconciliation for uncertain deliveries", async () => {
  send
    .mockResolvedValueOnce(
      Response.json({
        pending: {
          method: "REQUEST",
          previewDigest: preview.previewDigest,
          recipients: people.map((p) => p.email),
        },
        delivery: null,
      }),
    )
    .mockResolvedValueOnce(Response.json(record()));
  await show();
  await click("邮件邀请与回执");
  await waitText("按原请求对账");
  expect(host.textContent).not.toContain("预览邮件邀请");
  expect(send).toHaveBeenCalledOnce();
  await click("按原请求对账");
  await waitText("待回复");
  expect(send.mock.calls[1]?.[0]).toBe("/api/torchling/schedule/events/invite/reconcile");
  expect(JSON.parse(String(send.mock.calls[1]?.[1]?.body))).toEqual({
    eventId: event.id,
    scope: "single",
    confirmed: true,
    previewDigest: preview.previewDigest,
  });
});

it("keeps cancellation above a late invitation result and closes after one confirmed write", async () => {
  const pending = deferred<Response>(),
    close = vi.fn();
  send
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(Response.json({ ok: true, cancelled: true, event }));
  await show({}, close);
  const toggle = host.querySelector<HTMLButtonElement>('[data-testid="event-reschedule-toggle"]')!;
  const cancel = host.querySelector<HTMLButtonElement>('[data-testid="event-cancel-btn"]')!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(cancel.disabled).toBe(false);
  await click("邮件邀请与回执");
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  await click("调整时间或取消");
  await click("取消日程");
  const confirm = host.querySelector<HTMLButtonElement>(
    '[data-testid="event-cancel-confirm-btn"]',
  )!;
  await act(async () => {
    pending.resolve(Response.json(record()));
    await flush();
  });
  await waitText("planner@example.invalid");
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(confirm.isConnected).toBe(true);
  expect(
    confirm.compareDocumentPosition(host.querySelector("summary")!) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  await click("确认仅取消本地日程");
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  const writes = send.mock.calls.filter(([url]) => String(url).endsWith("/cancel"));
  expect(writes).toHaveLength(1);
  expect(writes[0]?.[1]?.method).toBe("POST");
  expect(new Headers(writes[0]?.[1]?.headers).get("x-rakazo-space-id")).toBe("space");
  expect(JSON.parse(String(writes[0]?.[1]?.body))).toMatchObject({
    eventId: event.id,
    baseRevision: 1,
    scope: "single",
  });
});
it("offers reversible two-step cancel confirmation and renders save.error visibly on failure", async () => {
  send.mockResolvedValueOnce(Response.json({ ok: false, error: "版本已冲突" }, { status: 409 }));
  await show();
  await click("调整时间或取消");
  await click("取消日程");
  expect(host.textContent).toContain("确认仅取消本地日程");
  expect(host.textContent).toContain("请再点一次确认取消本地日程");
  expect(host.textContent).toContain("放弃");
  expect(send).not.toHaveBeenCalled();

  await click("放弃");
  expect(host.textContent).toContain("取消日程");
  expect(host.textContent).not.toContain("确认仅取消本地日程");
  expect(send).not.toHaveBeenCalled();

  await click("取消日程");
  await click("确认仅取消本地日程");
  await waitText("版本或影响已变化，请重新核对。");
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]?.[0]).toBe("/api/torchling/schedule/events/cancel");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "版本或影响已变化，请重新核对。",
  );
});
