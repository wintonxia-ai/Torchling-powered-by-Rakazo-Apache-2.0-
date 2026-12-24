import { afterEach, expect, it, vi } from "vitest";
import { localInput, slot, writeEvent } from "./EventGrid";

afterEach(() => vi.unstubAllGlobals());
it("sets quick-create and reverse selected slots in local time", () => {
  const date = new Date(2027, 0, 5);
  expect(localInput(slot(date, 0).start)).toBe("2027-01-05T00:00");
  expect(localInput(slot(date, 23).end)).toBe("2027-01-06T00:00");
  expect(localInput(slot(date, 16, 14).start)).toBe("2027-01-05T14:00");
  expect(localInput(slot(date, 16, 14).end)).toBe("2027-01-05T17:00");
  expect(slot(date, -1).allDay).toBe(true);
});
it("looks up an uncertain mutation by requestId without repeating the write", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(Error("timeout"))
    .mockResolvedValueOnce(Response.json({ ok: true, event: { revision: 2 } }));
  vi.stubGlobal("fetch", send);
  const scope = { uid: "user", spaceId: "space" };
  expect((await writeEvent(scope, "/reschedule", { requestId: "request" })).event.revision).toBe(2);
  expect(send.mock.calls[1]?.[0]).toBe("/api/torchling/schedule/events/receipt");
  expect(send.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ requestId: "request" }));
});
