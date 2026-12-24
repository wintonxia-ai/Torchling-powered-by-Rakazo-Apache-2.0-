import { randomUUID } from "node:crypto";
import { createPool } from "@rakazo/db";
import { expect, it } from "vitest";
import { bindSpace } from "../../routes/torchling-work/access.js";
import { eventBusy } from "./event-busy.js";
import { upcomingReminders } from "./event-delivery.js";
import { instances, timing } from "./event-series.js";
import {
  changeEvent,
  listEvents,
  previewEvent,
  reconcileEvent,
  saveEvent,
} from "./native-events.js";

const day = {
  timeZone: "America/New_York",
  startAt: "2027-03-13T09:00",
  endAt: "2027-03-13T10:00",
  allDay: false,
};
it("keeps local wall time across DST, rejects gaps and ambiguous hours", () => {
  const events = instances({ ...day, repeat: { count: 2, frequency: "daily" } });
  expect(events.map((x) => x.start)).toEqual([
    "2027-03-13T14:00:00.000Z",
    "2027-03-14T13:00:00.000Z",
  ]);
  expect(() => timing({ ...day, startAt: "2027-03-14T02:30" })).toThrow();
  expect(() =>
    timing({ ...day, startAt: "2027-11-07T01:30", endAt: "2027-11-07T04:00" }),
  ).toThrow();
});
it("uses exclusive ends and skips non-existent monthly dates", () => {
  const x = instances({
    ...day,
    startAt: "2027-01-31T00:00",
    endAt: "2027-02-01T00:00",
    allDay: true,
    repeat: { frequency: "monthly", count: 2 },
  });
  expect(x[1]?.start).toBe("2027-03-31T04:00:00.000Z");
  expect(x[1]?.end).toBe("2027-04-01T04:00:00.000Z");
});
const port = process.env.FUSION_PG_TEST_PORT;
if (port)
  it("executes schedule writes, receipts, CAS, busy, responses, local invitations and revocation under forced RLS", async () => {
    expect(Number(port)).toBeGreaterThan(1024);
    const pool = createPool("postgresql://rakazo_app@127.0.0.1:" + Number(port) + "/postgres");
    const tx = await pool.connect();
    const ctx = {
      tx,
      org: "o",
      spaceId: "s",
      userId: "u",
      ring: undefined,
      space: { id: "s", name: "Space" },
      me: { id: "u", name: "User" },
    };
    const create = {
      ...day,
      title: "confidential",
      notes: "notes",
      requestId: randomUUID(),
      attendees: ["w"],
      repeat: { frequency: "weekly" as const, count: 2 },
    };
    try {
      await tx.query("BEGIN");
      await bindSpace(tx, ctx);
      const { event } = await saveEvent(ctx, create);
      expect(event.revision).toBe(1);
      expect((await saveEvent(ctx, create)).replayed).toBe(true);
      const user = { ...ctx, userId: "w" };
      await bindSpace(tx, user);
      const window = { from: "2027-03-13T13:00:00Z", to: "2027-04-01T14:00:00Z" };
      expect((await listEvents(user, window)).events).toHaveLength(2);
      const change = {
        eventId: event.id,
        requestId: randomUUID(),
        baseRevision: 1,
        scope: "single" as const,
        occurrenceKey: event.occurrenceKey,
      };
      const accepted = await changeEvent(user, "respond", { ...change, response: "accepted" });
      expect(accepted.event.own).toBe(false);
      const busy = await eventBusy(user, {
        userRefs: ["u", "x", "w"],
        start: event.startAt,
        end: event.endAt,
      });
      expect(busy.map((r) => r.status)).toEqual(["busy", "unknown", "busy"]);
      expect(Object.keys(busy[0] ?? {})).toEqual(["userRef", "start", "end", "status"]);
      expect(
        (
          await eventBusy(user, {
            userRefs: ["u"],
            start: event.endAt,
            end: "2027-03-13T18:00:00Z",
          })
        )[0]?.status,
      ).toBe("free");
      await bindSpace(tx, ctx);
      expect(await upcomingReminders(ctx)).toEqual({ count: 0 });
      const invite = { ...change, requestId: randomUUID(), recipients: ["test@example.invalid"] };
      const preview = await previewEvent(ctx, invite);
      expect(preview.sent).toBe(false);
      await changeEvent(ctx, "invite", { ...invite, previewHash: preview.previewHash });
      expect(
        (await tx.query("SELECT state FROM torchling_planner.event_invite_outbox")).rows,
      ).toEqual([{ state: "recorded" }]);
      const next = {
        ...change,
        requestId: randomUUID(),
        ...day,
        startAt: "2027-03-13T10:00",
        endAt: "2027-03-13T11:00",
      };
      const updated = await changeEvent(ctx, "reschedule", next);
      expect(updated.event.revision).toBe(2);
      expect(updated.event.seriesRevision).toBe(3);
      const whole = { ...next, scope: "series" as const, baseRevision: 2, requestId: randomUUID() };
      await expect(
        changeEvent(ctx, "reschedule", { ...whole, seriesRevision: event.seriesRevision }),
      ).rejects.toMatchObject({ status: 409 });
      const changed = await changeEvent(ctx, "reschedule", {
        ...whole,
        seriesRevision: updated.event.seriesRevision,
        startAt: "2027-03-13T10:30",
        endAt: "2027-03-13T11:30",
      });
      expect(changed.event.seriesRevision).toBe(5);
      expect((await listEvents(ctx, window)).events.map((e) => e.revision)).toEqual([3, 2]);
      expect((await reconcileEvent(ctx, next.requestId)).event.revision).toBe(3);
      await expect(
        changeEvent(ctx, "cancel", { ...change, requestId: randomUUID() }),
      ).rejects.toMatchObject({ status: 409 });
      await changeEvent(ctx, "cancel", { ...change, baseRevision: 3, requestId: randomUUID() });
      expect(
        (
          await tx.query("SELECT state FROM torchling_planner.event_reminders WHERE event_id=$1", [
            event.id,
          ])
        ).rows.every((r) => r.state === "revoked"),
      ).toBe(true);
      const now = Date.now();
      const due = await saveEvent(ctx, {
        ...day,
        title: "Reminder",
        requestId: randomUUID(),
        notes: "",
        timeZone: "UTC",
        startAt: new Date(now + 600000).toISOString(),
        endAt: new Date(now + 1200000).toISOString(),
      });
      await tx.query("SELECT torchling_planner.deliver_due_events()");
      expect(await upcomingReminders(ctx)).toEqual({ count: 1 });
      await changeEvent(ctx, "cancel", {
        requestId: randomUUID(),
        eventId: due.event.id,
        scope: "single",
        baseRevision: 1,
      });
      expect(await upcomingReminders(ctx)).toEqual({ count: 0 });
    } finally {
      await tx.query("ROLLBACK");
      tx.release();
      await pool.end();
    }
  });
