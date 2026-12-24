import { generateKeyPairSync, randomBytes, randomUUID, verify } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  eventConfirm,
  eventInvite,
} from "../../../../../packages/contracts/src/stage-a/torchling-wave5-schedule.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { requireSettled } from "./event-delivery.js";
import { confirmEvent, eventStatus, previewEvent, reconcileInvite } from "./native-events.js";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const key = randomBytes(32);
const endpoint = "https://bff.invalid/api/v1/calendar/invitations/";
const digest = "a".repeat(64);
const uid = randomUUID();
const base = eventInvite.parse({
  requestId: randomUUID(),
  eventId: uid,
  baseRevision: 1,
  recipients: ["B@example.invalid", "a@example.invalid", "A@example.invalid"],
});
const ref = { eventId: uid, scope: "single" as const };
const request = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubGlobal("fetch", request.mockReset());
  vi.stubEnv("TORCHLINK_BFF_BASE_URL", "https://bff.invalid");
  vi.stubEnv("TORCHLINK_ASSERTION_ISSUER", "torchling-test");
  vi.stubEnv(
    "TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM",
    privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function fixture() {
  const row = {
    id: uid,
    title: "设计评审",
    notes: "never send notes",
    start_at: new Date("2027-01-04T10:00Z"),
    end_at: new Date("2027-01-04T11:00Z"),
    time_zone: "Asia/Shanghai",
    all_day: false,
    own: true,
    revision: 1,
    series_id: null as string | null,
    series_revision: null as string | null,
    occurrence_key: null as Date | null,
    meeting_id: null,
    response: null,
    reminded: false,
    external_mail: false,
    cancelled_at: null,
  };
  const log: { uid: string; recipient: string; preview_hash: string }[] = [];
  const member = { active: true };
  const query = vi.fn(async (sql: string, args: string[]) => {
    if (sql.includes("SELECT e.*")) {
      if (sql.includes("ORDER BY e.occurrence_key"))
        return {
          rows: [
            row,
            {
              ...row,
              id: randomUUID(),
              start_at: new Date("2027-01-11T10:00Z"),
              end_at: new Date("2027-01-11T11:00Z"),
            },
          ],
        };
      return { rows: [row] };
    }
    if (sql.includes("event_series WHERE"))
      return { rows: [{ frequency: "weekly", occurrences: 2 }] };
    if (sql.startsWith("SELECT pg_advisory")) return { rows: [] };
    if (sql.includes("JOIN public.session")) {
      expect(sql).toContain('u."deactivatedAt" IS NULL');
      expect(sql).toContain("event_scope");
      expect(args).toEqual(["org", "space", "owner", "session"]);
      return { rows: member.active ? [{ email: "owner@example.invalid", role: "member" }] : [] };
    }
    if (sql.startsWith("SELECT DISTINCT ON")) return { rows: log.slice(-1) };
    if (sql.startsWith("SELECT uid,recipient,preview_hash"))
      return { rows: log.filter((r) => r.recipient.startsWith(args[4]!.slice(0, -1))).slice(-1) };
    if (sql.startsWith("INSERT INTO torchling_planner.event_invite_outbox")) {
      expect(args.slice(0, 4)).toEqual(["org", "space", "owner", uid]);
      expect(log.some((r) => r.recipient === args[5])).toBe(false);
      log.push({ uid, recipient: args[5]!, preview_hash: args[7]! });
      return { rows: [], rowCount: 1 };
    }
    throw Error(sql);
  });
  const ctx: Context = {
    org: "org",
    spaceId: "space",
    userId: "owner",
    me: { id: "owner", name: "Owner" },
    space: { id: "space", name: "Space" },
    ring: undefined,
    sessionId: "session",
    tx: { query } as unknown as Context["tx"],
    transactAgain: async (fn) => fn(ctx),
  };
  return { ctx, row, log, member };
}
const recipients = ["a@example.invalid", "b@example.invalid"];
const attendees = recipients.map((email, i) => ({
  email,
  isExternal: !!i,
  deliveryStatus: "sent",
  partstat: "NEEDS-ACTION",
  replySequence: -1,
  repliedAt: null,
}));
const record = {
  icalUid: uid,
  method: "REQUEST",
  sequence: 1,
  previewDigest: digest,
  deliveryId: "calinv_test",
  status: "sent",
  attendees,
};
function stubPreview(fields: object = {}) {
  request.mockResolvedValueOnce(
    Response.json({
      ...record,
      attendeeVisibility: "isolated",
      organizerEmail: "sensitive",
      icsPreview: "sensitive",
      ...fields,
    }),
  );
}
async function preview(ctx: Context) {
  stubPreview();
  const { previewDigest, proof, expiresAt } = await previewEvent(ctx, base, key);
  return eventConfirm.parse({ ...base, confirmed: true, previewDigest, proof, expiresAt });
}
async function finish(ctx: Context, x: Awaited<ReturnType<typeof preview>>) {
  const result = await confirmEvent(ctx, x, key);
  return typeof result === "function" ? result() : result;
}
it("signs the current human actor and returns only a scoped, isolated preview from native data", async () => {
  const { ctx, log } = fixture();
  stubPreview();
  const result = await previewEvent(ctx, base, key);
  expect(result.previewDigest).toBe(digest);
  expect(JSON.stringify(result)).not.toMatch(
    /sensitive|never send|icsPreview|deliveryId|organizerEmail/,
  );
  expect(request).toHaveBeenCalledOnce();
  const [url, init] = request.mock.calls[0]!;
  expect(String(url)).toBe(endpoint + "preview");
  expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
  expect(JSON.parse(String(init?.body))).toEqual({
    icalUid: uid,
    sequence: 1,
    title: "设计评审",
    startIso: "2027-01-04T10:00:00.000Z",
    endIso: "2027-01-04T11:00:00.000Z",
    tzid: "Asia/Shanghai",
    rrule: null,
    method: "REQUEST",
    attendeeVisibility: "isolated",
    attendees: recipients.map((email) => ({ email })),
  });
  const headers = new Headers(init?.headers);
  const [head, claims, sig] = headers.get("X-TorchLink-Host-Assertion")!.split(".");
  expect(
    verify(null, Buffer.from(head + "." + claims), publicKey, Buffer.from(sig!, "base64url")),
  ).toBe(true);
  expect(JSON.parse(Buffer.from(head!, "base64url").toString()).alg).toBe("EdDSA");
  expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toMatchObject({
    iss: "torchling-test",
    aud: "torchlink-bff",
    sub: "owner",
    tenantId: "org",
    projectId: "space:space",
    email: "owner@example.invalid",
  });
  expect(log).toHaveLength(0);
});
it("binds the real RRULE and anchor only for a complete native series", async () => {
  const { ctx, row } = fixture();
  const series = randomUUID();
  Object.assign(row, { series_id: series, series_revision: "2", occurrence_key: row.start_at });
  stubPreview({ icalUid: series, sequence: 2 });
  const result = await previewEvent(
    ctx,
    { ...base, scope: "series", occurrenceKey: row.start_at.toISOString(), seriesRevision: 2 },
    key,
  );
  expect(result).toMatchObject({ icalUid: series, sequence: 2, rrule: "FREQ=WEEKLY;COUNT=2" });
});
it("rejects unconfirmed, spoofed, stale, tainted, foreign and disabled contexts before transport", async () => {
  const { ctx, row, member } = fixture();
  for (const extra of [
    { confirmed: false },
    { source: "external_mail" },
    { tainted: true },
    { organizerEmail: "forged" },
    { title: "forged" },
    { attendeeVisibility: "shared" },
  ])
    expect(eventInvite.safeParse({ ...base, ...extra }).success).toBe(false);
  expect(
    eventConfirm.safeParse({
      ...base,
      previewDigest: digest,
      proof: digest,
      expiresAt: Date.now() + 1000,
    }).success,
  ).toBe(false);
  await expect(previewEvent(ctx, { ...base, spaceId: "other" }, key)).rejects.toMatchObject({
    status: 403,
  });
  await expect(previewEvent(ctx, { ...base, baseRevision: 2 }, key)).rejects.toMatchObject({
    status: 409,
  });
  row.own = false;
  await expect(previewEvent(ctx, base, key)).rejects.toMatchObject({ status: 403 });
  await expect(eventStatus(ctx, ref, true)).rejects.toMatchObject({ status: 403 });
  row.own = true;
  row.external_mail = true;
  await expect(previewEvent(ctx, base, key)).rejects.toMatchObject({ status: 403 });
  row.external_mail = false;
  member.active = false;
  await expect(previewEvent(ctx, base, key)).rejects.toMatchObject({ status: 403 });
  member.active = true;
  await expect(
    previewEvent(Object.assign({}, ctx, { tainted: true, source: "external_mail" }), base, key),
  ).rejects.toMatchObject({ status: 403 });
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM", "");
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_SECRET", "s".repeat(40));
  await expect(previewEvent(ctx, base, key)).rejects.toMatchObject({
    status: 422,
    code: "MAIL_NOT_CONFIGURED",
  });
  expect(request).not.toHaveBeenCalled();
});
it("rejects a changed digest, recipients, proof or deadline without dispatch", async () => {
  const { ctx, log } = fixture();
  const x = await preview(ctx);
  for (const change of [
    { previewDigest: "c".repeat(64) },
    { recipients: ["other@example.invalid"] },
    { proof: "d".repeat(64) },
    { expiresAt: Date.now() - 1 },
  ]) {
    await expect(confirmEvent(ctx, { ...x, ...change }, key)).rejects.toMatchObject({
      status: 409,
    });
  }
  expect(request).toHaveBeenCalledOnce();
  expect(log).toHaveLength(0);
});
it("persists intent before dispatch, rechecks active membership and never sends as a disabled user", async () => {
  const { ctx, member, log } = fixture();
  const x = await preview(ctx);
  const deferred = await confirmEvent(ctx, x, key);
  expect(log).toHaveLength(1);
  member.active = false;
  if (typeof deferred !== "function") throw Error("not deferred");
  await expect(deferred()).rejects.toMatchObject({ status: 403 });
  expect(request).toHaveBeenCalledOnce();
});
it.each([409, 422])("records no delivery on upstream rejection %i", async (status) => {
  const { ctx } = fixture();
  const x = await preview(ctx);
  request.mockResolvedValueOnce(
    Response.json({ reason: "preview_digest_mismatch", message: "secret" }, { status }),
  );
  await expect(finish(ctx, x)).rejects.toMatchObject({
    status,
    code: status === 409 ? "INVITE_CONFLICT" : "MAILBOX_UNAVAILABLE",
  });
  expect(await eventStatus(ctx, ref)).toEqual({ delivery: null, pending: null });
});
it("records partial delivery once, replays locally and cancels only delivered addresses with a higher sequence", async () => {
  const { ctx, log } = fixture();
  const x = await preview(ctx);
  request.mockResolvedValueOnce(
    Response.json({
      ...record,
      status: "partial_failed",
      attendees: [
        attendees[0],
        { ...attendees[1], deliveryStatus: "failed", deliveryError: "secret" },
      ],
    }),
  );
  const outcome = await finish(ctx, x);
  expect(outcome.delivery).toMatchObject({
    deliveryId: "calinv_test",
    status: "partial_failed",
    attendees: [{ deliveryStatus: "sent" }, { deliveryStatus: "failed" }],
  });
  expect(JSON.stringify(log)).not.toContain("secret");
  expect(await finish(ctx, x)).toMatchObject({ replayed: true, delivery: outcome.delivery });
  expect(request).toHaveBeenCalledTimes(2);
  const cancel = { ...base, requestId: randomUUID(), method: "CANCEL" as const };
  await expect(previewEvent(ctx, cancel, key)).rejects.toMatchObject({ status: 409 });
  const result = {
    ...record,
    sequence: 2,
    method: "CANCEL",
    status: "cancelled",
    deliveryId: "calinv_cancel",
    attendees: attendees.slice(0, 1),
    previewDigest: "b".repeat(64),
  };
  stubPreview(result);
  const input = { ...cancel, recipients: recipients.slice(0, 1) };
  const { previewDigest, proof, expiresAt } = await previewEvent(ctx, input, key);
  request.mockResolvedValueOnce(Response.json(result));
  const cancelled = await finish(ctx, {
    ...input,
    previewDigest,
    proof,
    expiresAt,
    confirmed: true,
  });
  expect(cancelled.delivery).toMatchObject({ status: "cancelled", sequence: 2, method: "CANCEL" });
});
it("preserves the same canonical body and idempotency key on explicit reconciliation only", async () => {
  const { ctx } = fixture();
  const x = await preview(ctx);
  request.mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"));
  expect((await finish(ctx, x)).pending?.previewDigest).toBe(digest);
  expect((await finish(ctx, x)).pending).toBeTruthy();
  expect((await eventStatus(ctx, ref, true)).pending).toBeTruthy();
  await expect(requireSettled(ctx, [uid], null)).rejects.toMatchObject({ status: 409 });
  expect(request).toHaveBeenCalledTimes(2);
  const retry = { ...ref, confirmed: true as const, previewDigest: digest };
  request
    .mockResolvedValueOnce(Response.json({ reason: "idempotency_in_progress" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json(record));
  expect(await reconcileInvite(ctx, retry)).toMatchObject({ pending: { previewDigest: digest } });
  expect(await reconcileInvite(ctx, retry)).toMatchObject({
    delivery: { status: "sent" },
    pending: null,
  });
  const first = request.mock.calls[1]![1];
  const header = new Headers(first?.headers).get("Idempotency-Key");
  expect(header).toMatch(/^[0-9a-f]{64}$/);
  for (const [url, init] of request.mock.calls.slice(1)) {
    expect(String(url)).toBe(endpoint + "confirm");
    expect(new Headers(init?.headers).get("Idempotency-Key")).toBe(header);
    expect(init?.body).toEqual(first?.body);
    expect(JSON.parse(String(init?.body)).previewDigest).toBe(digest);
  }
});
it("merges PARTSTAT per recipient and rejects older UID, sequence and same-sequence timestamps", async () => {
  const { ctx, log } = fixture();
  const x = await preview(ctx);
  request.mockResolvedValueOnce(Response.json(record));
  await finish(ctx, x);
  const sync = async (
    partstat: string,
    replySequence: number,
    hour: string,
    override: object = {},
  ) => {
    const repliedAt = "2027-01-04T" + hour + ":00:00Z";
    request.mockResolvedValueOnce(
      Response.json({
        ...record,
        attendees: [
          { ...attendees[0], partstat, replySequence, repliedAt, replyComment: "secret" },
          { ...attendees[1], partstat: "DECLINED", replySequence: 1, repliedAt },
        ],
        ...override,
      }),
    );
    return (await eventStatus(ctx, ref, true)).delivery?.attendees;
  };
  const first = await sync("ACCEPTED", 2, "09");
  expect(first).toMatchObject([
    { partstat: "ACCEPTED", replySequence: 2 },
    { partstat: "DECLINED" },
  ]);
  expect(String(request.mock.calls.at(-1)?.[0])).toBe(endpoint + "calinv_test?syncReplies=1");
  expect(request.mock.calls.at(-1)?.[1]?.method).toBe("GET");
  expect((await sync("DECLINED", 1, "10"))?.[0]).toEqual(first?.[0]);
  expect((await sync("TENTATIVE", 2, "08"))?.[0]).toEqual(first?.[0]);
  expect((await sync("TENTATIVE", 2, "11"))?.[0]?.partstat).toBe("TENTATIVE");
  const before = log.length;
  for (const override of [{ icalUid: randomUUID() }, { sequence: 0 }, { deliveryId: "other" }])
    await expect(sync("DECLINED", 3, "12", override)).rejects.toMatchObject({ status: 409 });
  expect((await eventStatus(ctx, ref)).delivery?.attendees[0]?.partstat).toBe("TENTATIVE");
  expect(log).toHaveLength(before);
  expect(JSON.stringify(log)).not.toContain("secret");
});

it("keeps a nonmatching confirm response pending and recovers using the durable intent", async () => {
  const { ctx } = fixture();
  const x = await preview(ctx);
  request.mockResolvedValueOnce(Response.json({ ...record, attendees: [attendees[0]] }));
  const pending = await finish(ctx, x);
  expect(pending.delivery).toBeNull();
  expect(pending.pending?.previewDigest).toBe(digest);
  const pin = { ...ref, confirmed: true as const, previewDigest: digest };
  await expect(
    reconcileInvite(ctx, { ...pin, previewDigest: "b".repeat(64) }),
  ).rejects.toMatchObject({ status: 409 });
  expect(request).toHaveBeenCalledTimes(2);
  request.mockResolvedValueOnce(
    Response.json({
      ...record,
      status: "failed",
      attendees: attendees.map((a) => ({ ...a, deliveryStatus: "failed" })),
    }),
  );
  expect(await reconcileInvite(ctx, pin)).toMatchObject({
    pending: null,
    delivery: { status: "failed" },
  });
  expect(await eventStatus(ctx, ref)).toMatchObject({ delivery: { status: "failed" } });
  await requireSettled(ctx, [uid], null);
});
it("keeps an unsendable preview local when a sender has no mailbox", async () => {
  const { ctx, log } = fixture();
  request.mockResolvedValueOnce(
    Response.json({ reason: "sender_identity_not_found" }, { status: 422 }),
  );
  await expect(previewEvent(ctx, base, key)).rejects.toMatchObject({
    status: 422,
    code: "MAILBOX_UNAVAILABLE",
  });
  expect(log).toHaveLength(0);
});
