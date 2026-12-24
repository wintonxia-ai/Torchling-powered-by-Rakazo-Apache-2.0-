import { randomUUID } from "node:crypto";
import { createPool } from "@rakazo/db";
import { expect, it } from "vitest";
import { bindSpace } from "../../routes/torchling-work/access.js";
import { eventBusy } from "./event-busy.js";
import { changeEvent, saveEvent } from "./native-events.js";

// scripts/stage-a/v112/fusion-tenant.test.mjs --services creates this disposable tenant.
const port = process.env.FUSION_PG_TEST_PORT;
it.runIf(port)(
  "projects only requested bounds across private and accepted project occurrences under FORCE RLS",
  async () => {
    expect(Number(port)).toBeGreaterThan(1024);
    const pool = createPool(`postgresql://rakazo_app@127.0.0.1:${Number(port)}/postgres`);
    const tx = await pool.connect();
    async function asUser(userId: string, spaceId = "s", org = "o") {
      const ctx = {
        tx,
        userId,
        spaceId,
        org,
        me: { id: userId, name: userId },
        space: { id: spaceId, name: spaceId },
        ring: undefined,
      };
      await bindSpace(tx, ctx);
      return ctx;
    }
    const details = {
      title: "私人预约",
      notes: "仅本人可读",
      timeZone: "Asia/Shanghai",
      startAt: "2026-12-25T14:00",
      endAt: "2026-12-25T15:00",
      allDay: false,
    };
    const probe = {
      userRefs: ["v"],
      start: "2026-12-25T14:20:00+08:00",
      end: "2026-12-25T14:40:00+08:00",
    };
    try {
      await tx.query("BEGIN");
      const { event } = await saveEvent(await asUser("v", "p"), {
        ...details,
        requestId: randomUUID(),
        repeat: { frequency: "daily", count: 2 },
      });
      const viewer = await asUser("u");
      const rows = await eventBusy(viewer, {
        ...probe,
        userRefs: ["v", "x", "disabled", "w", "v"],
      });
      expect(rows).toEqual(
        ["busy", "unknown", "unknown", "free"].map((status, index) => ({
          userRef: ["v", "x", "disabled", "w"][index],
          start: new Date(probe.start),
          end: new Date(probe.end),
          status,
        })),
      );
      expect((await tx.query("SELECT * FROM torchling_planner.native_events")).rows).toEqual([]);
      expect((await tx.query("SELECT * FROM torchling_planner.event_busy_v1")).rows).toEqual([]);
      for (const edge of [
        { start: "2026-12-25T05:00:00Z", end: event.startAt },
        { start: event.endAt, end: "2026-12-25T08:00:00Z" },
      ])
        expect((await eventBusy(viewer, { ...probe, ...edge }))[0]?.status).toBe("free");
      const cancel = {
        requestId: randomUUID(),
        eventId: event.id,
        scope: "single" as const,
        occurrenceKey: event.occurrenceKey,
        baseRevision: 1,
      };
      await changeEvent(await asUser("v", "p"), "cancel", cancel);
      expect((await eventBusy(await asUser("u"), probe))[0]?.status).toBe("free");
      expect(
        (
          await eventBusy(viewer, {
            ...probe,
            start: "2026-12-26T06:00:00Z",
            end: "2026-12-26T07:00:00Z",
          })
        )[0]?.status,
      ).toBe("busy");

      const meeting = await saveEvent(await asUser("w", "q"), {
        ...details,
        requestId: randomUUID(),
        attendees: ["v"],
      });
      expect((await eventBusy(await asUser("u"), probe))[0]?.status).toBe("free");
      const response = { eventId: meeting.event.id, scope: "single" as const, baseRevision: 1 };
      await changeEvent(await asUser("v", "q"), "respond", {
        ...response,
        requestId: randomUUID(),
        response: "accepted",
      });
      expect((await eventBusy(await asUser("u"), probe))[0]?.status).toBe("busy");
      expect((await tx.query("SELECT * FROM torchling_planner.event_attendees")).rows).toEqual([]);
      expect((await eventBusy(await asUser("disabled"), probe))[0]?.status).toBe("unknown");
      expect((await eventBusy(await asUser("x", "t", "other"), probe))[0]?.status).toBe("unknown");
      expect((await eventBusy(viewer, probe))[0]?.status).toBe("unknown");
      await asUser("u");
      await tx.query("SET LOCAL app.rls_bypass='on'");
      expect((await eventBusy(viewer, probe))[0]?.status).toBe("unknown");
    } finally {
      await tx.query("ROLLBACK");
      tx.release();
      await pool.end();
    }
  },
);
