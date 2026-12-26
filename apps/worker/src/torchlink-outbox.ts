import { createHash } from "node:crypto";
import { abortableDelay } from "@rakazo/core";
import type { Scope, Settings } from "@rakazo/core/node/torchlink-assertion";
import { issueAssertion } from "@rakazo/core/node/torchlink-assertion";
import type { Pool, PoolClient } from "@rakazo/db";
import type { Logger } from "@rakazo/logging";
import { notifyLiveMeetingRevocation } from "../../../packages/db/src/live-meetings/revocation-listener.js";

type Event = {
  event_id: string;
  org_id: string;
  space_id: string;
  host_bot_id: string;
  actor_user_id: string;
  actor_role: Scope["role"];
  action: "provision" | "approve" | "issue_cert" | "stop_and_handover";
  payload_jsonb: unknown;
  attempt_count: number;
  max_attempts: number;
  prior_provision_attempted: boolean;
  prior_provision_updated_at: Date | null;
  torchlink_bot_id: string | null;
  sync_state: string;
};
type Receipt = {
  id: string | null;
  state: "pending_approval" | "active" | "revoked";
  mailbox?: string;
  fingerprint?: string;
  serial?: string;
  digest: string;
  http: number;
};

async function transaction<T>(pool: Pool, org: string, work: (tx: PoolClient) => Promise<T>) {
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query("BEGIN");
    await tx.query("SET LOCAL ROLE rakazo_tl_outbox_worker");
    await tx.query(
      "SELECT set_config('app.org_id',$1,true),set_config('app.rls_bypass','off',true)",
      [org],
    );
    const result = await work(tx);
    await tx.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await tx.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    tx.release(discard);
  }
}

async function claim(pool: Pool, org: string) {
  return transaction(pool, org, async (tx) => {
    const { rows } = await tx.query<Event>(
      `WITH head AS (
      SELECT q.event_id FROM torchling_governance.a_bot_external_outbox q
      WHERE q.org_id=$1 AND (
        (q.status='pending' AND q.next_attempt_at<=now()) OR
        (q.status='in_flight' AND q.locked_until<=now())
      ) AND NOT EXISTS (
        SELECT FROM torchling_governance.a_bot_external_outbox p
        WHERE (p.org_id,p.space_id,p.host_bot_id)=(q.org_id,q.space_id,q.host_bot_id)
          AND p.seq<q.seq AND (p.status IN ('pending','in_flight') OR
            (p.status='dead_letter' AND q.action<>'stop_and_handover'))
      ) ORDER BY q.seq LIMIT 1 FOR UPDATE OF q SKIP LOCKED
    )
    UPDATE torchling_governance.a_bot_external_outbox q SET status='in_flight',
      locked_until=now()+interval '45 seconds',attempt_count=q.attempt_count+1,updated_at=now()
    FROM head,torchling_governance.a_bot_torchlink_bindings b
    WHERE q.event_id=head.event_id AND
      (b.org_id,b.space_id,b.host_bot_id)=(q.org_id,q.space_id,q.host_bot_id)
    RETURNING q.event_id,q.org_id,q.space_id,q.host_bot_id,q.actor_user_id,q.actor_role,
      q.action,q.payload_jsonb,q.attempt_count,q.max_attempts,b.torchlink_bot_id,b.sync_state,
      EXISTS(SELECT FROM torchling_governance.a_bot_external_outbox p
        WHERE (p.org_id,p.space_id,p.host_bot_id)=(q.org_id,q.space_id,q.host_bot_id)
          AND p.seq<q.seq AND p.action='provision' AND p.attempt_count>0) AS prior_provision_attempted,
      (SELECT max(p.updated_at) FROM torchling_governance.a_bot_external_outbox p
        WHERE (p.org_id,p.space_id,p.host_bot_id)=(q.org_id,q.space_id,q.host_bot_id)
          AND p.seq<q.seq AND p.action='provision' AND p.attempt_count>0) AS prior_provision_updated_at`,
      [org],
    );
    return rows[0];
  });
}

// Only controlled codes and whitelisted receipt fields may leave the HTTP boundary.
class Failure extends Error {
  constructor(
    readonly code: string,
    readonly http: number | null = null,
    readonly permanent = false,
  ) {
    super(code);
  }
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Failure("INVALID_RESPONSE");
  return value as Record<string, unknown>;
}
function field(value: unknown, max = 160) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /\s/.test(value))
    throw new Failure("INVALID_FIELD");
  return value;
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function digest(value: object) {
  return hash(JSON.stringify(value));
}
function email(value: unknown) {
  const address = field(value, 254).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) throw new Failure("INVALID_MAILBOX");
  return address;
}
export function normalizeFingerprint(raw: string) {
  const normalized = raw.replaceAll(":", "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalized)) throw new Failure("INVALID_FINGERPRINT");
  return normalized;
}
function certificate(value: unknown, id: string) {
  const c = object(value);
  if (c.botId !== undefined && c.botId !== id) throw new Failure("CERTIFICATE_MISMATCH");
  return {
    fingerprint: normalizeFingerprint(field(c.sha256Fingerprint)),
    serial: field(c.serialNumber, 128),
  };
}

async function deliver(config: Settings, event: Event, signal: AbortSignal): Promise<Receipt> {
  const { host_bot_id: host, action, actor_role: role } = event;
  const scope = { userId: event.actor_user_id, org: event.org_id, spaceId: event.space_id, role };
  if ((action === "approve" || action === "issue_cert") && role === "member")
    throw new Failure("MANAGER_REQUIRED", null, true);
  async function request(path: string, body?: object) {
    const response = await fetch(config.base.href + "/bots" + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
      headers: {
        "Content-Type": "application/json",
        "X-TorchLink-Host-Assertion": issueAssertion(config, scope),
        "Idempotency-Key": event.event_id,
        "X-TorchLink-Client": "torchling-outbox-worker/2.6",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const status = response.status;
    if (status !== 200 && status !== 201) {
      if (action === "stop_and_handover" && body && (status === 409 || status === 400)) {
        const state: unknown = await response.json().catch(() => null);
        if (
          state &&
          typeof state === "object" &&
          (("overallRevocationStatus" in state &&
            state.overallRevocationStatus === "unknown_channels_pending") ||
            ("code" in state && state.code === "unknown_channels_pending"))
        )
          throw new Failure("CHANNELS_PENDING", status);
      } else await response.body?.cancel();
      throw new Failure(
        "HTTP_" + status,
        status,
        status >= 400 && status < 500 && ![408, 425, 429].includes(status),
      );
    }
    const data: unknown = await response.json();
    return { status, data };
  }
  async function lookup() {
    const { data } = await request("?externalBotId=" + encodeURIComponent(host));
    if (!Array.isArray(data)) throw new Failure("INVALID_LOOKUP");
    if (!data.length) return null;
    if (data.length !== 1 || object(data[0]).externalBotId !== host)
      throw new Failure("EXTERNAL_ID_CONFLICT", 409, true);
    return object(data[0]);
  }
  if (action === "provision") {
    const payload = object(event.payload_jsonb);
    let bot: Record<string, unknown>, http: number;
    try {
      const response = await request("", {
        name: payload.name,
        role: payload.role,
        mailbox: payload.mailbox,
        externalBotId: host,
      });
      bot = object(response.data);
      http = response.status;
    } catch (error) {
      if (!(error instanceof Failure) || error.http !== 409) throw error;
      const existing = await lookup();
      if (!existing) throw new Failure("EXTERNAL_ID_CONFLICT", 409, true);
      bot = existing;
      http = 200;
    }
    if (bot.externalBotId !== host) throw new Failure("EXTERNAL_ID_MISMATCH", http, true);
    if (bot.status === "revoked") throw new Failure("REMOTE_ALREADY_REVOKED", http, true);
    if (bot.status !== "active" && bot.status !== "pending_approval")
      throw new Failure("INVALID_REMOTE_STATE", http);
    const id = field(bot.id),
      mailbox = email(bot.mailbox);
    if (bot.status === "active") {
      const cert = bot.certificate == null ? {} : certificate(bot.certificate, id);
      return {
        id,
        mailbox,
        state: "active",
        ...cert,
        http,
        digest: digest({ id, host, mailbox, ...cert }),
      };
    }
    return { id, mailbox, state: "pending_approval", http, digest: digest({ id, host, mailbox }) };
  }
  let id = event.torchlink_bot_id;
  if (!id && action === "stop_and_handover") {
    const remote = await lookup();
    if (!remote) {
      if (
        event.prior_provision_attempted &&
        (event.attempt_count === 1 ||
          !event.prior_provision_updated_at ||
          Date.now() - event.prior_provision_updated_at.getTime() < 30000)
      )
        throw new Failure("PROVISION_SETTLE_WAIT");
      return { id: null, http: 200, state: "revoked", digest: hash("remote_absent:" + host) };
    }
    id = field(remote.id);
  }
  if (!id || id === "." || id === "..") throw new Failure("NO_REMOTE_ID", null, true);
  const path = "/" + encodeURIComponent(id);
  async function readback() {
    const bot = object((await request(path)).data);
    if (bot.id !== id || bot.externalBotId !== host)
      throw new Failure("REMOTE_ID_MISMATCH", 409, true);
    return bot;
  }
  async function post(suffix: string, body: object) {
    try {
      return await request(path + suffix, body);
    } catch (error) {
      if (
        !(error instanceof Failure) ||
        error.code === "CHANNELS_PENDING" ||
        (error.http !== 409 && !(error.http === 400 && action !== "issue_cert"))
      )
        throw error;
      const bot = await readback();
      if (action === "stop_and_handover") {
        if (bot.overallRevocationStatus === "unknown_channels_pending" || bot.status !== "revoked")
          throw new Failure("CHANNELS_PENDING", error.http);
        return null;
      }
      if (bot.status !== "active") throw new Failure("REMOTE_NOT_ACTIVE", error.http);
      return { status: 200, data: action === "approve" ? { bot } : bot.certificate };
    }
  }
  if (action === "approve") {
    const response = await post("/approve", {});
    if (!response) throw new Failure("APPROVAL_MISMATCH");
    const { data, status } = response;
    // Project immediately. Neither the one-time token nor replay hints are part of the receipt.
    const { bot: record, provisionedMailbox } = object(data);
    const bot = object(record);
    if (
      bot.id !== id ||
      bot.status !== "active" ||
      (bot.externalBotId !== undefined && bot.externalBotId !== host)
    )
      throw new Failure("APPROVAL_MISMATCH", status);
    const mailbox = email(provisionedMailbox ?? bot.mailbox);
    const cert = bot.certificate == null ? {} : certificate(bot.certificate, id);
    return {
      id,
      state: "active",
      mailbox,
      ...cert,
      http: status,
      digest: digest({ id, mailbox, ...cert }),
    };
  }
  if (action === "issue_cert") {
    const response = await post("/certificate/issue", {});
    if (!response) throw new Failure("CERTIFICATE_MISMATCH");
    const { data, status } = response;
    const cert = certificate(data, id);
    return { id, state: "active", ...cert, http: status, digest: digest({ id, ...cert }) };
  }
  const stopped = await post("/stop-and-handover", {
    successorType: "none",
    reason: object(event.payload_jsonb).reason,
  });
  if (!stopped)
    return { id, http: 200, state: "revoked", digest: digest({ id, host, status: "revoked" }) };
  const { data, status } = stopped;
  const receipt = object(data);
  const handoverId = field(receipt.handoverId),
    stoppedAt = field(receipt.stoppedAt);
  if (receipt.botId !== id) throw new Failure("HANDOVER_MISMATCH", status);
  if (receipt.overallRevocationStatus !== "all_confirmed")
    throw new Failure("CHANNELS_PENDING", status);
  const confirmed = await readback();
  if (
    confirmed.status !== "revoked" ||
    confirmed.overallRevocationStatus === "unknown_channels_pending"
  )
    throw new Failure("REVOCATION_UNCONFIRMED", status);
  return {
    id,
    http: status,
    state: "revoked",
    digest: digest({ handoverId, botId: id, stoppedAt, overallRevocationStatus: "all_confirmed" }),
  };
}

async function finish(pool: Pool, e: Event, result: Receipt | Failure) {
  return transaction(pool, e.org_id, async (tx) => {
    const scope = [e.org_id, e.space_id, e.host_bot_id];
    // Lock in the same order as archive. A newer claim or retirement wins over a stale response.
    const binding = (
      await tx.query<{ sync_state: string }>(
        `SELECT sync_state
      FROM torchling_governance.a_bot_torchlink_bindings WHERE org_id=$1 AND space_id=$2 AND host_bot_id=$3 FOR UPDATE`,
        scope,
      )
    ).rows[0];
    if (!binding) throw new Error("Missing binding");
    const lease = [e.event_id, e.attempt_count];
    const current = await tx.query(
      `SELECT event_id FROM torchling_governance.a_bot_external_outbox
      WHERE event_id=$1 AND attempt_count=$2 AND status='in_flight' AND locked_until>now() FOR UPDATE`,
      lease,
    );
    if (!current.rowCount) return;
    const changed = () =>
      notifyLiveMeetingRevocation(tx, {
        orgId: e.org_id,
        spaceId: e.space_id,
        botId: e.host_bot_id,
        reason: "mailbox",
      });
    const stopping = e.action === "stop_and_handover";
    if (!stopping && ["revoking", "revoked"].includes(binding.sync_state)) {
      await tx.query(
        `UPDATE torchling_governance.a_bot_external_outbox SET status='superseded',locked_until=NULL,updated_at=now()
        WHERE event_id=$1 AND attempt_count=$2`,
        lease,
      );
      return;
    }
    if (result instanceof Failure) {
      const jitter = 0.85 + Math.random() * 0.3;
      const delay = Math.min(3600, Math.round(15 * 2 ** (e.attempt_count - 1) * jitter));
      const dead = result.permanent || e.attempt_count >= e.max_attempts;
      await tx.query(
        `UPDATE torchling_governance.a_bot_external_outbox SET status=$3,
        locked_until=NULL,last_error_code=$4,last_error_summary=$4,last_http_status=$5,
        next_attempt_at=now()+make_interval(secs => $6),updated_at=now()
        WHERE event_id=$1 AND attempt_count=$2`,
        [
          ...lease,
          dead ? "dead_letter" : "pending",
          result.code,
          result.http,
          result.code === "PROVISION_SETTLE_WAIT" ? Math.max(20, delay) : delay,
        ],
      );
      if (dead && !stopping)
        await tx.query(
          `UPDATE torchling_governance.a_bot_torchlink_bindings
        SET sync_state='dead_letter',version=version+1,updated_at=now() WHERE org_id=$1 AND space_id=$2 AND host_bot_id=$3`,
          scope,
        );
      if (dead && !stopping) await changed();
      return dead ? "dead_letter" : "pending";
    }
    await tx.query(
      `UPDATE torchling_governance.a_bot_torchlink_bindings
      SET sync_state=$4,torchlink_bot_id=$5,mailbox_address=coalesce($6,mailbox_address),
      certificate_fingerprint=coalesce($7,certificate_fingerprint),certificate_serial=coalesce($8,certificate_serial),
      last_receipt_digest=$9,version=version+1,last_synced_at=now(),updated_at=now(),
      fencing_epoch=CASE WHEN $4='revoked' AND $5::text IS NOT NULL THEN greatest(fencing_epoch+1,1)
        WHEN $4 IN ('active','revoked') THEN greatest(fencing_epoch,1) ELSE fencing_epoch END
      WHERE org_id=$1 AND space_id=$2 AND host_bot_id=$3`,
      [
        ...scope,
        result.state,
        result.id,
        result.mailbox,
        result.fingerprint,
        result.serial,
        result.digest,
      ],
    );
    await tx.query(
      `UPDATE torchling_governance.a_bot_external_outbox
      SET status='succeeded',locked_until=NULL,completed_at=now(),updated_at=now(),receipt_digest=$3,
        last_http_status=$4,last_error_summary=NULL,last_error_code=NULL WHERE event_id=$1 AND attempt_count=$2`,
      [...lease, result.digest, result.http],
    );
    if (result.state === "revoked" || binding.sync_state === "active") await changed();
    return "succeeded";
  });
}

export async function consumeTorchLink(
  pool: Pool,
  org: string,
  config: Settings,
  signal: AbortSignal,
  logger: Pick<Logger, "warn">,
) {
  const event = await claim(pool, org);
  if (!event) return false;
  let result: Receipt | Failure;
  if (event.attempt_count > event.max_attempts) result = new Failure("LEASE_EXHAUSTED");
  else if (
    event.action !== "stop_and_handover" &&
    ["revoking", "revoked"].includes(event.sync_state)
  )
    result = new Failure("SUPERSEDED");
  else {
    try {
      result = await deliver(config, event, signal);
    } catch (error) {
      result = error instanceof Failure ? error : new Failure("UPSTREAM_UNAVAILABLE");
    }
  }
  if ((await finish(pool, event, result)) === "dead_letter")
    logger.warn("TorchLink dead letter", { eventId: event.event_id, action: event.action });
  return true;
}

export async function runTorchLinkOutbox(
  pool: Pool,
  org: string,
  config: Settings,
  signal: AbortSignal,
  pollMs: number,
  logger: Pick<Logger, "warn">,
) {
  while (!signal.aborted) {
    try {
      if (await consumeTorchLink(pool, org, config, signal, logger)) continue;
    } catch (error) {
      const code =
        error &&
        typeof error === "object" &&
        "code" in error &&
        typeof error.code === "string" &&
        /^[0-9A-Z]{5}$/.test(error.code)
          ? error.code
          : "OUTBOX_TRANSACTION_FAILED";
      logger.warn("TorchLink transaction retry", {
        code,
        message: "Transaction failed. Retrying.",
      });
    }
    await abortableDelay(pollMs, signal);
  }
}
