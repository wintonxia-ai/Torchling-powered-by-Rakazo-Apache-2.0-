import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountTorchlingWork } from "../../routes/torchling-work/index.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { bindWavePool, registerWavePool } from "./pool-role.js";
import { mountWave5P2 } from "./routes-p2.js";
import { backfillWorkSchedules, workItems } from "./schedule-projection.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

it("omits archived tasks with or without a projection and preserves active unscheduled work", async () => {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("work_orders.title")) {
      expect(sql).toContain("work_orders.showcase_archived_at IS NULL");
      return { rows: [{ id: "missing", title: "草稿", creator_id: "u" }] };
    }
    if (sql.includes("display_title"))
      return {
        rows: ["active", "old"].map((work_id) => ({
          work_id,
          creator_id: "u",
          work_status: "open",
          display_title: work_id,
          date_version: 1,
        })),
      };
    if (sql.includes("showcase_archived_at IS NOT NULL")) return { rows: [{ id: "old" }] };
    if (sql.includes("FROM unnest")) return { rows: [{ id: "active" }, { id: "old" }] };
    return { rows: [] };
  });
  const ctx = { tx: { query }, org: "o", spaceId: "s", userId: "u" } as unknown as Context;
  const pool = {};
  registerWavePool(pool, "seal", "tl_w5_base");
  await bindWavePool(pool, ctx.tx);
  const { layers } = await workItems(ctx, { viewerTz: "UTC" }, "UTC");
  expect(layers.unscheduled.map((item) => "workId" in item && item.workId)).toEqual([
    "missing",
    "active",
  ]);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("showcase_archived_at IS NOT NULL"), [
    "o",
    "s",
    ["active", "old"],
  ]);
  expect(await backfillWorkSchedules(ctx)).toEqual({ ok: true, processed: 0 });
  expect(query).toHaveBeenLastCalledWith(
    expect.stringContaining("w.showcase_archived_at IS NULL"),
    ["o", "s", "u"],
  );
});

describe("REST DELETE schedule events routes", () => {
  const origin = "https://example.test";
  const org = "org-schedule";
  const spaceId = "space-private";
  const userId = "user-owner";

  function setupScheduleApp(actor: Actor | null) {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
    const events = new Map<
      string,
      {
        id: string;
        title: string;
        notes: string;
        start_at: Date;
        end_at: Date;
        time_zone: string;
        all_day: boolean;
        own: boolean;
        revision: number;
        series_id: string | null;
        series_revision: string | null;
        occurrence_key: Date | null;
        meeting_id: string | null;
        response: string | null;
        reminded: boolean;
        external_mail: boolean;
        cancelled_at: Date | null;
      }
    >();
    const mutations: unknown[][] = [];
    const addEvent = (id = randomUUID()) => {
      events.set(id, {
        id,
        title: "周会",
        notes: "",
        start_at: new Date("2027-01-05T02:00:00Z"),
        end_at: new Date("2027-01-05T03:00:00Z"),
        time_zone: "Asia/Shanghai",
        all_day: false,
        own: true,
        revision: 1,
        series_id: null,
        series_revision: null,
        occurrence_key: null,
        meeting_id: null,
        response: null,
        reminded: false,
        external_mail: false,
        cancelled_at: null,
      });
      return id;
    };
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL|SELECT pg_advisory_xact_lock)/i.test(sql))
        return { rows: [], rowCount: 0 };
      if (sql.includes("torchling_governance.work_people")) {
        return { rows: [{ id: userId, name: "张三", space_name: "私人空间" }], rowCount: 1 };
      }
      if (sql.includes("FROM torchling_planner.event_mutations")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("FROM torchling_planner.event_invite_outbox")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("FROM torchling_planner.native_events e")) {
        const eventId = String(params[3] ?? "");
        const row = params[1] === spaceId && events.get(eventId);
        return row ? { rows: [{ ...row }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      if (sql.includes("UPDATE torchling_planner.native_events SET")) {
        const eventId = String(params[3] ?? "");
        const baseRevision = Number(params[4] ?? 0);
        const cancel = Boolean(params[8]);
        const row = events.get(eventId);
        if (!row || row.revision !== baseRevision || row.cancelled_at)
          return { rows: [], rowCount: 0 };
        row.revision += 1;
        if (cancel) row.cancelled_at = new Date("2027-01-04T00:00:00Z");
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("torchling_planner.event_exceptions")) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("torchling_planner.event_reminders")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("INSERT INTO torchling_planner.event_mutations")) {
        mutations.push(params);
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const pool = {
      connect: vi.fn(async () => ({ query, release: vi.fn() })),
    } as unknown as Pool;
    const sealPool = {
      connect: vi.fn(async () => ({ query, release: vi.fn() })),
    } as unknown as Pool;
    registerWavePool(sealPool, "seal", "tl_w5_base");
    const app = new Hono();
    mountTorchlingWork(
      app,
      pool,
      origin,
      {} as PrismaClient,
      async () => (actor ? { actor } : null),
      undefined,
      undefined,
      undefined,
      sealPool,
    );
    mountWave5P2(app, {
      pool: sealPool,
      signingKey: new Uint8Array(32).fill(7),
    });
    return { app, addEvent, events, mutations };
  }

  const ownerActor: Actor = {
    userId,
    spaceId,
    email: "owner@example.test",
    isDeploymentOwner: false,
  };

  it("supports empty-body REST DELETE on both unversioned and /v1 /:id routes", async () => {
    const { app, addEvent, events, mutations } = setupScheduleApp(ownerActor);
    const id1 = addEvent();
    const id2 = addEvent();

    const res1 = await app.request(`/api/torchling/schedule/events/${id1}`, {
      method: "DELETE",
      headers: { origin, "x-rakazo-space-id": spaceId, "content-length": "0" },
    });
    expect(res1.status).toBe(200);
    expect(await res1.json()).toMatchObject({
      ok: true,
      cancelled: true,
      event: { id: id1, revision: 2 },
    });
    expect(events.get(id1)?.cancelled_at).not.toBeNull();

    const res2 = await app.request(`/api/v1/torchling/schedule/events/${id2}`, {
      method: "DELETE",
      headers: { origin, "x-rakazo-space-id": spaceId },
    });
    expect(res2.status).toBe(200);
    expect(await res2.json()).toMatchObject({
      ok: true,
      cancelled: true,
      event: { id: id2, revision: 2 },
    });
    expect(events.get(id2)?.cancelled_at).not.toBeNull();
    expect(mutations).toHaveLength(2);
  });

  it("requires the origin and the owning space even for a member of both spaces", async () => {
    const actor = { ...ownerActor, spaceId: "project-space" };
    const { app, addEvent, events, mutations } = setupScheduleApp(actor);
    const id = addEvent();
    const event = events.get(id)!;
    event.external_mail = true;
    const remove = (headers: Record<string, string>) =>
      app.request(`/api/torchling/schedule/events/${id}`, { method: "DELETE", headers });
    const correct = { origin, "x-rakazo-space-id": spaceId };
    // A valid project session still cannot see an event in the owner's private space.
    expect((await remove({ origin, "x-rakazo-space-id": actor.spaceId })).status).toBe(403);
    actor.spaceId = spaceId;
    expect((await remove({ origin, "x-rakazo-space-id": "project-space" })).status).toBe(403);
    expect((await remove({ origin })).status).toBe(403);
    const noOrigin = await remove({ "x-rakazo-space-id": spaceId });
    expect(noOrigin.status).toBe(403);
    expect(await noOrigin.json()).toMatchObject({ code: "INVALID_ORIGIN" });
    expect(mutations).toHaveLength(0);
    expect(event.cancelled_at).toBeNull();
    const response = await remove(correct);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      cancelled: true,
      event: { id, source: "external_mail", tainted: true },
    });
    expect(mutations).toHaveLength(1);
  });

  it("cancels only the selected recurring occurrence through the unversioned alias", async () => {
    const { app, addEvent, events } = setupScheduleApp(ownerActor);
    const series_id = randomUUID();
    const first = events.get(addEvent())!;
    const next = events.get(addEvent())!;
    Object.assign(first, { series_id, occurrence_key: first.start_at });
    Object.assign(next, { series_id, occurrence_key: new Date("2027-01-12T02:00:00Z") });
    const response = await app.request(`/api/torchling/schedule/events/${first.id}`, {
      method: "DELETE",
      headers: { origin, "x-rakazo-space-id": spaceId },
    });
    expect(response.status).toBe(200);
    expect(first.cancelled_at).not.toBeNull();
    expect(next.cancelled_at).toBeNull();
  });

  it("keeps body-based DELETE compatible on both unversioned and /v1 collection routes", async () => {
    const { app, addEvent } = setupScheduleApp(ownerActor);
    const id1 = addEvent();
    const id2 = addEvent();

    for (const [path, eventId] of [
      ["/api/torchling/schedule/events", id1],
      ["/api/v1/torchling/schedule/events", id2],
    ] as const) {
      const res = await app.request(path, {
        method: "DELETE",
        headers: {
          origin,
          "content-type": "application/json",
          "x-rakazo-space-id": spaceId,
        },
        body: JSON.stringify({ id: eventId }),
      });
      expect(res.status, path).toBe(200);
      expect(await res.json()).toMatchObject({
        ok: true,
        cancelled: true,
        event: { id: eventId, revision: 2 },
      });
    }
  });

  it.each(["/api/torchling", "/api/v1/torchling"])(
    "shares the event routes and checks scope before mutation on %s",
    async (base) => {
      const { app, addEvent, events, mutations } = setupScheduleApp(ownerActor);
      const path = base + "/schedule/events";
      const id = addEvent();
      const headers = { origin, "x-rakazo-space-id": spaceId, "content-type": "application/json" };
      expect(
        (
          await app.request(path + "/?from=2027-01-01T00:00:00Z&to=2027-02-01T00:00:00Z", {
            headers,
          })
        ).status,
      ).toBe(200);
      for (const suffix of ["", "/cancel", "/reschedule"]) {
        expect(
          (await app.request(path + suffix, { method: "POST", headers, body: "{}" })).status,
        ).toBe(400);
      }
      expect(
        (
          await app.request(path + "/" + id, {
            method: "DELETE",
            headers: { "x-rakazo-space-id": spaceId },
          })
        ).status,
      ).toBe(403);
      events.get(id)!.own = false;
      expect((await app.request(path + "/" + id, { method: "DELETE", headers })).status).toBe(403);
      expect(mutations).toHaveLength(0);
      expect(events.get(id)?.cancelled_at).toBeNull();
      events.get(id)!.own = true;
      const body = JSON.stringify({ eventId: id, baseRevision: 1, requestId: randomUUID() });
      expect(
        (
          await app.request(path + "/" + randomUUID() + "/cancel", {
            method: "POST",
            headers,
            body,
          })
        ).status,
      ).toBe(400);
      expect((await app.request(path + "/cancel", { method: "POST", headers, body })).status).toBe(
        200,
      );
      expect(mutations).toHaveLength(1);
      const another = addEvent();
      expect(
        (
          await app.request(`${path}/${another}/`, {
            method: "DELETE",
            headers: { origin, "x-rakazo-space-id": spaceId },
          })
        ).status,
      ).toBe(200);
      expect(mutations).toHaveLength(2);
    },
  );

  it("enforces UUID validation, origin CSRF protection, space header match, content-type and session auth", async () => {
    const { app, addEvent } = setupScheduleApp(ownerActor);
    const eventId = addEvent();

    // Non-UUID path param -> 400
    const badUuid = await app.request("/api/v1/torchling/schedule/events/not-a-uuid", {
      method: "DELETE",
      headers: { origin, "x-rakazo-space-id": spaceId },
    });
    expect(badUuid.status).toBe(400);

    // Invalid Origin -> 403 INVALID_ORIGIN
    const badOrigin = await app.request(`/api/v1/torchling/schedule/events/${eventId}`, {
      method: "DELETE",
      headers: { origin: "https://evil.example.test", "x-rakazo-space-id": spaceId },
    });
    expect(badOrigin.status).toBe(403);
    expect(await badOrigin.json()).toMatchObject({ code: "INVALID_ORIGIN" });

    // Missing x-rakazo-space-id -> 403
    const missingSpace = await app.request(`/api/torchling/schedule/events/${eventId}`, {
      method: "DELETE",
      headers: { origin },
    });
    expect(missingSpace.status).toBe(403);

    // Mismatched x-rakazo-space-id -> 403
    const wrongSpace = await app.request(`/api/v1/torchling/schedule/events/${eventId}`, {
      method: "DELETE",
      headers: { origin, "x-rakazo-space-id": "other-space" },
    });
    expect(wrongSpace.status).toBe(403);

    // Non-JSON content-type -> 403
    const badMedia = await app.request(`/api/v1/torchling/schedule/events/${eventId}`, {
      method: "DELETE",
      headers: { origin, "x-rakazo-space-id": spaceId, "content-type": "text/plain" },
    });
    expect(badMedia.status).toBe(403);

    // Unauthenticated caller -> 401
    const unauth = setupScheduleApp(null);
    const res401 = await unauth.app.request(`/api/v1/torchling/schedule/events/${eventId}`, {
      method: "DELETE",
      headers: { origin, "x-rakazo-space-id": spaceId },
    });
    expect(res401.status).toBe(401);
  });
});
