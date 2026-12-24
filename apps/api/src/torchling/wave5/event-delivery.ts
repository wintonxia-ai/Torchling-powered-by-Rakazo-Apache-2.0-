import { createHmac, timingSafeEqual } from "node:crypto";
import type { Scope } from "@rakazo/core/node/torchlink-assertion";
import { calendarInvitation, InvitationError } from "@rakazo/core/node/torchlink-assertion";
import { z } from "zod";
import type {
  eventConfirm,
  eventInvite,
  NativeEvent,
} from "../../../../../packages/contracts/src/stage-a/torchling-wave5-schedule.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash } from "../../routes/torchling-work/model.js";
import { content } from "../../routes/torchling-work/storage.js";
import { WaveError } from "./group-intake-bridge.js";

// Visible from the persistent shell. No title, participants, body or mail data leaves this query.
export async function upcomingReminders(ctx: Context) {
  const { rows } = await ctx.tx.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM torchling_planner.event_reminders r
   JOIN torchling_planner.native_events e ON e.id=r.event_id AND e.org=r.org AND e.space_id=r.space_id
    AND e.owner_user_id=r.owner_user_id AND e.revision=r.revision AND e.cancelled_at IS NULL
   WHERE r.org=$1 AND r.space_id=$2 AND r.recipient=$3 AND r.state='delivered'
    AND r.start_at>now() AND r.fire_at<=now() AND (r.recipient=r.owner_user_id OR EXISTS (
     SELECT FROM torchling_planner.event_attendees a WHERE a.event_id=e.id AND a.org=e.org AND a.space_id=e.space_id
     AND a.user_ref=$3 AND (a.response_revision<>e.revision OR a.response<>'declined')))`,
    [ctx.org, ctx.spaceId, ctx.userId],
  );
  return { count: rows[0]?.count ?? 0 };
}
export async function refreshEvent(ctx: Context, id: string) {
  await ctx.tx.query(
    `UPDATE torchling_planner.event_reminders SET state='revoked' WHERE event_id=$1 AND state<>'revoked'`,
    [id],
  );
  await ctx.tx.query(
    `INSERT INTO torchling_planner.event_reminders
 (org,space_id,owner_user_id,event_id,occurrence_key,revision,recipient,fire_at,start_at)
 SELECT e.org,e.space_id,e.owner_user_id,e.id,coalesce(e.occurrence_key,e.start_at),e.revision,p.uid,
 greatest(e.start_at-interval '15 minutes',now()),e.start_at
 FROM torchling_planner.native_events e CROSS JOIN LATERAL (
 SELECT e.owner_user_id uid UNION ALL SELECT user_ref FROM torchling_planner.event_attendees a
 WHERE a.event_id=e.id AND a.org=e.org AND a.space_id=e.space_id
 ) p WHERE e.id=$1 AND e.cancelled_at IS NULL AND e.start_at>now()
 ON CONFLICT DO NOTHING`,
    [id],
  );
}

const email = z.email().max(254).toLowerCase();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const identity = z.object({
  icalUid: z.uuid(),
  sequence: z.int32().nonnegative(),
  method: z.enum(["REQUEST", "CANCEL"]),
  previewDigest: digest,
});
const attendee = z.object({ email, isExternal: z.boolean() });
const preview = identity.extend({
  attendeeVisibility: z.literal("isolated"),
  attendees: z.array(attendee).min(1).max(50),
});
const delivery = identity.extend({
  deliveryId: z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/),
  status: z.enum(["sent", "partial_failed", "cancelled", "failed"]),
  attendees: z
    .array(
      attendee.extend({
        deliveryStatus: z.enum(["pending", "sent", "failed", "skipped"]),
        partstat: z.enum(["NEEDS-ACTION", "ACCEPTED", "DECLINED", "TENTATIVE"]),
        replySequence: z.int().min(-1),
        repliedAt: z.iso.datetime({ offset: true }).nullish(),
      }),
    )
    .min(1)
    .max(50),
});
const approval = identity.extend({
  requestId: z.uuid(),
  revision: z.int().positive(),
  recipients: z.array(email).min(1).max(50),
  bodyHash: digest,
});
const journal = z.object({
  version: z.literal(1),
  ordinal: z.int().nonnegative(),
  pending: approval.optional(),
  last: delivery.extend({ revision: z.int().positive(), requestId: z.uuid() }).optional(),
});
type Journal = z.infer<typeof journal>;
type Approval = z.infer<typeof approval>;
type Delivery = z.infer<typeof delivery>;
type Invite = z.infer<typeof eventInvite>;
type Confirm = z.infer<typeof eventConfirm>;
export type InvitationTarget = {
  event: NativeEvent;
  rrule: string | null;
  icalUid: string;
  revision: number;
};
type LedgerRow = { uid: string; recipient: string; preview_hash: string };
function coordinates(c: Context, t: InvitationTarget) {
  return [c.org, c.spaceId, c.userId, t.event.id];
}
async function sender(c: Context, t: InvitationTarget): Promise<Scope> {
  check(
    t.event.own &&
      !t.event.tainted &&
      t.event.source !== "external_mail" &&
      c.sessionId &&
      !("tainted" in c && c.tainted) &&
      !("source" in c && c.source === "external_mail"),
    403,
  );
  const { rows } = await c.tx.query<Pick<Scope, "email" | "role">>(
    `SELECT m.role,u.email FROM public.member m JOIN public."user" u ON u.id=m."userId"
     JOIN public.session s ON s."userId"=u.id AND s.id=$4 AND s."expiresAt">now()
     WHERE m."organizationId"=$1 AND u.id=$3 AND u."deactivatedAt" IS NULL
     AND (s."activeOrganizationId" IS NULL OR s."activeOrganizationId"=$1)
     AND m.role IN ('owner','admin','member') AND torchling_planner.event_scope($1,$2)
     AND current_setting('app.user_id',true)=$3`,
    [c.org, c.spaceId, c.userId, c.sessionId],
  );
  check(rows.length === 1 && rows[0], 403);
  return { ...rows[0], org: c.org, spaceId: c.spaceId, userId: c.userId };
}

// Migration 44 grants SELECT/INSERT only and fixes state to 'recorded'. A reserved non-email
// recipient identifies an immutable, ordered snapshot. Legacy email/hash rows are untouched.
// Seal the compact per-recipient ledger like native content. Never persist raw ICS or reply text.
function prefix(t: InvitationTarget) {
  return "ics:v1:" + t.icalUid + ":";
}
async function latest(c: Context, t: InvitationTarget): Promise<Journal> {
  const {
    rows: [row],
  } = await c.tx.query<LedgerRow>(
    `SELECT uid,recipient,preview_hash FROM torchling_planner.event_invite_outbox
      WHERE org=$1 AND space_id=$2 AND owner_user_id=$3 AND uid=$4 AND recipient LIKE $5
      ORDER BY recipient COLLATE "C" DESC LIMIT 1`,
    [...coordinates(c, t), prefix(t) + "%"],
  );
  if (!row) return { version: 1, ordinal: 0 };
  const state = await decodeSnapshot(c, row);
  check(
    (!state.pending || state.pending.icalUid === t.icalUid) &&
      (!state.last || state.last.icalUid === t.icalUid),
  );
  return state;
}
async function decodeSnapshot(c: Context, row: LedgerRow) {
  const raw = await content(c, "event_invite_outbox", row.uid + ":" + row.recipient).open(
    "preview_hash",
    row.preview_hash,
  );
  return journal.parse(JSON.parse(raw));
}
async function append(
  c: Context,
  t: InvitationTarget,
  state: Journal,
  entry: Pick<Approval, "sequence" | "method">,
) {
  const ordinal = state.ordinal + 1;
  const recipient = prefix(t) + String(ordinal).padStart(16, "0");
  const encoded = await content(c, "event_invite_outbox", t.event.id + ":" + recipient).seal(
    "preview_hash",
    JSON.stringify({ ...state, ordinal }),
  );
  await c.tx.query(
    `INSERT INTO torchling_planner.event_invite_outbox(org,space_id,owner_user_id,uid,sequence,recipient,method,preview_hash)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [...coordinates(c, t), entry.sequence, recipient, entry.method, encoded],
  );
}
function addresses(input: string[]) {
  return [...new Set(input.map((s) => s.toLowerCase()))].sort();
}
function sameRecipients(expected: string[], actual: { email: string }[]) {
  return (
    expected.length === actual.length &&
    hash(expected) === hash(addresses(actual.map((a) => a.email)))
  );
}
function payload(t: InvitationTarget, x: Pick<Approval, "method" | "sequence" | "recipients">) {
  const e = t.event;
  return {
    icalUid: t.icalUid,
    sequence: x.sequence,
    method: x.method,
    title: e.title,
    startIso: e.startAt,
    endIso: e.endAt,
    tzid: e.timeZone,
    rrule: t.rrule,
    attendeeVisibility: "isolated",
    attendees: x.recipients.map((email) => ({ email })),
  };
}
function proposal(t: InvitationTarget, x: Invite, state: Journal) {
  check(!state.pending);
  const prior = state.last,
    recipients = addresses(x.recipients);
  if (x.method === "CANCEL") {
    check(
      prior?.method === "REQUEST" &&
        prior.status !== "failed" &&
        sameRecipients(
          recipients,
          prior.attendees.filter((a) => a.deliveryStatus === "sent"),
        ),
    );
  } else
    check(
      !prior ||
        prior.method === "CANCEL" ||
        prior.status === "failed" ||
        prior.revision < t.revision,
    );
  const sequence = Math.max(t.revision, (prior?.sequence ?? -1) + 1);
  const body = payload(t, { method: x.method, sequence, recipients });
  return {
    body,
    approval: {
      icalUid: t.icalUid,
      method: x.method,
      sequence,
      revision: t.revision,
      recipients,
      requestId: x.requestId,
      bodyHash: hash(body),
    },
  };
}
function proof(c: Context, t: InvitationTarget, p: Approval, expiresAt: number, key: Uint8Array) {
  return createHmac("sha256", key)
    .update(hash("ics-v1", coordinates(c, t), c.sessionId, p, expiresAt))
    .digest();
}
function failure(error: unknown) {
  if (error instanceof InvitationError) {
    if (error.status === 422)
      return new WaveError(
        422,
        "MAILBOX_UNAVAILABLE",
        "企业邮箱尚未开通，未发送邀请。日程已保留在本地。",
      );
    if (error.status === 409 && error.reason !== "idempotency_in_progress")
      return new WaveError(409, "INVITE_CONFLICT", "邀请内容或版本已变更，请重新预览。");
    if (error.status === 401 || error.status === 403)
      return new WaveError(403, "INVITE_DENIED", "当前账号无权发送邀请。");
    if (error.status === 400)
      return new WaveError(400, "INVALID_INVITATION", "请检查收件人和日程。");
    if (error.reason === "unconfigured")
      return new WaveError(422, "MAIL_NOT_CONFIGURED", "未配置企业邮件服务，仅保留本地日程。");
  }
}
function unavailable(error: unknown) {
  return (
    failure(error) ?? new WaveError(409, "INVITE_UNAVAILABLE", "暂时无法核实邀请，请稍后刷新。")
  );
}
function snapshot(state: Journal) {
  return {
    delivery: state.last ?? null,
    pending: state.pending
      ? {
          previewDigest: state.pending.previewDigest,
          method: state.pending.method,
          recipients: state.pending.recipients,
        }
      : null,
  };
}
export async function previewInvitation(
  c: Context,
  t: InvitationTarget,
  x: Invite,
  key: Uint8Array,
) {
  const scope = await sender(c, t);
  const { body, approval } = proposal(t, x, await latest(c, t));
  let result: z.infer<typeof preview>;
  try {
    result = preview.parse(await calendarInvitation(scope, { operation: "preview", body }));
  } catch (error) {
    throw unavailable(error);
  }
  check(
    result.icalUid === t.icalUid &&
      result.sequence === body.sequence &&
      result.method === body.method &&
      sameRecipients(approval.recipients, result.attendees),
  );
  const expiresAt = Date.now() + 10 * 60_000;
  const previewDigest = result.previewDigest;
  return {
    ...body,
    attendees: result.attendees,
    previewDigest,
    expiresAt,
    proof: proof(c, t, { ...approval, previewDigest }, expiresAt, key).toString("hex"),
  };
}

// Only accept replies for the exact delivery and a non-decreasing reply clock.
function validate(
  raw: unknown,
  expected: Pick<Approval, "icalUid" | "sequence" | "method" | "previewDigest">,
  recipients: string[],
  prior?: Delivery,
) {
  const next = delivery.parse(raw);
  check(
    next.icalUid === expected.icalUid &&
      next.sequence === expected.sequence &&
      next.method === expected.method &&
      next.previewDigest === expected.previewDigest &&
      sameRecipients(recipients, next.attendees) &&
      (!prior || prior.deliveryId === next.deliveryId),
  );
  const attendees = next.attendees.map((a) => {
    const old = prior?.attendees.find((b) => b.email === a.email);
    if (
      old &&
      (a.replySequence < old.replySequence ||
        (a.replySequence === old.replySequence &&
          old.repliedAt &&
          (!a.repliedAt || Date.parse(a.repliedAt) <= Date.parse(old.repliedAt))))
    )
      return old;
    if (a.replySequence < next.sequence)
      return old ?? { ...a, partstat: "NEEDS-ACTION" as const, replySequence: -1, repliedAt: null };
    return a;
  });
  return { ...next, attendees };
}
export async function invitationStatus(c: Context, t: InvitationTarget, sync = false) {
  const scope = await sender(c, t),
    state = await latest(c, t);
  const old = state.last;
  if (sync && old && !state.pending) {
    let updated: Delivery;
    try {
      const raw = await calendarInvitation(scope, {
        operation: "status",
        deliveryId: old.deliveryId,
      });
      updated = validate(raw, old, addresses(old.attendees.map((a) => a.email)), old);
    } catch (error) {
      throw unavailable(error);
    }
    const next = { ...old, ...updated };
    if (hash(next) !== hash(old)) {
      state.last = next;
      await append(c, t, state, next);
    }
  }
  return snapshot(state);
}

type Reload = (fresh: Context) => Promise<InvitationTarget>;
async function dispatch(c: Context, t: InvitationTarget, previewDigest: string) {
  const state = await latest(c, t),
    p = state.pending;
  const scope = await sender(c, t);
  if (!p) {
    check(state.last?.previewDigest === previewDigest);
    return snapshot(state);
  }
  const body = payload(t, p);
  check(
    p.previewDigest === previewDigest && p.revision === t.revision && hash(body) === p.bodyHash,
  );
  const idempotencyKey = hash(
    "ics-v1",
    coordinates(c, t),
    p.icalUid,
    p.sequence,
    p.method,
    previewDigest,
  );
  let result: Delivery;
  try {
    const raw = await calendarInvitation(scope, {
      operation: "confirm",
      body: { ...body, previewDigest },
      idempotencyKey,
    });
    result = validate(raw, p, p.recipients);
  } catch (error) {
    const declined = failure(error);
    // A timeout, malformed reply, 5xx or active BFF reservation is not proof of non-delivery.
    // Do not create a fresh key or automatically submit again.
    if (!declined) return snapshot(state);
    await append(c, t, { ...state, pending: undefined }, p);
    return declined;
  }
  state.last = { ...result, requestId: p.requestId, revision: p.revision };
  state.pending = undefined;
  await append(c, t, state, p);
  return snapshot(state);
}
export async function confirmInvitation(
  c: Context,
  t: InvitationTarget,
  x: Confirm,
  key: Uint8Array,
  reload: Reload,
) {
  await sender(c, t);
  check(x.confirmed === true && c.transactAgain, 403);
  const state = await latest(c, t);
  const prior = state.pending ?? state.last;
  if (prior?.requestId === x.requestId) {
    check(
      prior.previewDigest === x.previewDigest &&
        prior.method === x.method &&
        prior.revision === t.revision &&
        sameRecipients(
          addresses(x.recipients),
          "attendees" in prior ? prior.attendees : prior.recipients.map((email) => ({ email })),
        ),
    );
    return { ...snapshot(state), replayed: true };
  }
  const { approval } = proposal(t, x, state);
  const pending = { ...approval, previewDigest: x.previewDigest };
  check(
    x.expiresAt > Date.now() &&
      timingSafeEqual(proof(c, t, pending, x.expiresAt, key), Buffer.from(x.proof, "hex")),
  );
  await append(c, t, { ...state, pending }, pending);
  // The host invokes deferred work only after COMMIT. A crash leaves a recoverable intent.
  const transactAgain = c.transactAgain;
  return async () => {
    const result = await transactAgain(async (fresh) =>
      dispatch(fresh, await reload(fresh), x.previewDigest),
    );
    if (result instanceof WaveError) throw result;
    return result;
  };
}
export async function reconcileInvitation(c: Context, t: InvitationTarget, previewDigest: string) {
  const result = await dispatch(c, t, previewDigest);
  if (result instanceof WaveError)
    return async () => {
      throw result;
    };
  return result;
}
// One read also covers the series anchor when editing a later occurrence.
export async function requireSettled(c: Context, eventIds: string[], seriesId: string | null) {
  const { rows } = await c.tx.query<LedgerRow>(
    `SELECT DISTINCT ON (uid,split_part(recipient,':',3)) uid,recipient,preview_hash
       FROM torchling_planner.event_invite_outbox
       WHERE org=$1 AND space_id=$2 AND owner_user_id=$3 AND recipient LIKE 'ics:v1:%'
       AND (uid=ANY($4::uuid[]) OR split_part(recipient,':',3)=$5)
       ORDER BY uid,split_part(recipient,':',3),recipient COLLATE "C" DESC`,
    [c.org, c.spaceId, c.userId, eventIds, seriesId],
  );
  for (const row of rows)
    if ((await decodeSnapshot(c, row)).pending)
      throw new WaveError(409, "INVITE_PENDING", "请先在邮件邀请中核实待确认的投递结果。");
}
