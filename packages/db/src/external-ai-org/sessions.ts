import { createCipheriv, randomBytes } from "node:crypto";
import type {
  confirmExternal,
  ExternalNode,
  externalCard,
  externalQuestion,
} from "@rakazo/contracts/external-ai-org";
import { ExternalError, taskPolicy } from "@rakazo/contracts/external-ai-org";
import type { Pool, PoolClient } from "pg";
import type { z } from "zod";
import { dedicatedProcedures } from "../stage-a/composition/bot-skills.js";
import type { Access } from "./transactions.js";
import { hash, recheck, scoped, tuple } from "./transactions.js";

type Question = z.infer<typeof externalQuestion> & { version: number };
type Card = z.infer<typeof externalCard>;
export type Session = {
  sessionId: string;
  currentNode: string;
  currentBotId: string;
  state: string;
  version: number;
  workflowEdition: number;
  companionCard: Card | null;
  pendingConfirm: Question | null;
  turnSeq: number;
};
const projection = `session_id AS "sessionId",workflow_edition AS "workflowEdition",current_node_id AS "currentNode",
 current_bot_id AS "currentBotId",state,version,companion_card_jsonb AS "companionCard",
 pending_confirm_jsonb AS "pendingConfirm",turn_seq AS "turnSeq"`;

export async function live(db: PoolClient, a: Access, id: string) {
  const session = (
    await db.query<Session>(
      `SELECT ${projection} FROM a_external_sessions WHERE session_id=$1 AND expires_at>now()
 AND workflow_edition=$2 AND acl_epoch=$3 AND state<>'closed' FOR UPDATE`,
      [id, a.client.edition, a.claims.acl_epoch],
    )
  ).rows[0];
  if (!session) throw new ExternalError(404, "SESSION_NOT_FOUND");
  return session;
}

export async function sessionFor(pool: Pool, a: Access, businessRef: string) {
  return scoped(pool, a.scope, async (db) => {
    await recheck(db, a);
    const first = a.client.nodes[0];
    if (!first) throw new ExternalError(503, "SERVICE_OFFLINE");
    const args = [...tuple(a.scope), businessRef, a.client.edition, a.claims.acl_epoch];
    await db.query(
      `UPDATE a_external_sessions SET state='closed',business_ref='/'||session_id::text,companion_card_jsonb=NULL,pending_confirm_jsonb=NULL
 WHERE (org_id,client_id,ext_tenant_id,ext_user_id,business_ref)=($1,$2,$3,$4,$5)
 AND (expires_at<=now() OR workflow_edition<>$6 OR acl_epoch<>$7)`,
      args,
    );
    const { rows } = await db.query<Session>(
      `INSERT INTO a_external_sessions
 (org_id,client_id,ext_tenant_id,ext_user_id,business_ref,workflow_edition,acl_epoch,current_node_id,current_bot_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
 ON CONFLICT(org_id,client_id,ext_tenant_id,ext_user_id,business_ref)
 DO UPDATE SET business_ref=excluded.business_ref RETURNING ${projection}`,
      [...args, first.nodeId, first.botId],
    );
    return rows[0];
  });
}
export async function sessionState(pool: Pool, a: Access, id: string) {
  return scoped(pool, a.scope, async (db) => {
    await recheck(db, a);
    return live(db, a, id);
  });
}
export async function turnContext(pool: Pool, a: Access, id: string) {
  return scoped(pool, a.scope, async (db) => {
    await recheck(db, a);
    const session = await live(db, a, id);
    if (session.pendingConfirm) throw new ExternalError(409, "CONFIRM_REQUIRED");
    const row = (
      await db.query(
        `SELECT strict_task_mode AS "strictTaskMode",allowed_tools AS "allowedTools",
 bound_skill_ids AS "boundSkillIds",exploration_cap AS "explorationCap",caution_floor AS "cautionFloor",
 verification_floor AS "verificationFloor",out_of_scope_reply AS "outOfScopeReply",skill_bundle AS bundle
 FROM a_public_bot_task_policy WHERE bot_id=$1`,
        [session.currentBotId],
      )
    ).rows[0];
    if (!row) throw new ExternalError(503, "SERVICE_OFFLINE");
    const { bundle, ...fields } = row,
      policy = taskPolicy.parse(fields);
    return { session, policy, procedures: dedicatedProcedures(bundle, policy.boundSkillIds) };
  });
}
export async function confirmSession(
  pool: Pool,
  a: Access,
  id: string,
  key: string,
  input: z.infer<typeof confirmExternal>,
) {
  return scoped(pool, a.scope, async (db) => {
    await recheck(db, a);
    const s = await live(db, a, id);
    const receipt = (
      await db.query(
        "SELECT confirm_receipts->$2 AS receipt FROM a_external_sessions WHERE session_id=$1",
        [id, hash(key)],
      )
    ).rows[0]?.receipt;
    if (receipt?.digest === hash(input)) return receipt.result;
    if (
      receipt ||
      s.version !== input.expectedVersion ||
      s.pendingConfirm?.confirmId !== input.confirmId ||
      !s.pendingConfirm.options.includes(input.option)
    )
      throw new ExternalError(409, "VERSION_CONFLICT");
    const result = { ok: true, version: s.version + 1, state: "active", option: input.option };
    await db.query(
      `UPDATE a_external_sessions SET version=version+1,state='active',pending_confirm_jsonb=NULL,
 confirm_receipts=confirm_receipts||$2::jsonb WHERE session_id=$1`,
      [id, { [hash(key)]: { digest: hash(input), result } }],
    );
    return result;
  });
}
type Turn = {
  requestId: string;
  node: ExternalNode;
  card?: Card;
  question?: Question;
  tokens: number;
  costMicros: number;
  audit: unknown;
};
export async function commitTurn(
  pool: Pool,
  a: Access,
  s: Session,
  turn: Turn,
  key: Buffer,
  signal: AbortSignal,
) {
  return scoped(pool, a.scope, async (db) => {
    // A soft revocation only invalidates new requests. Recheck hard revocations
    // under the client lock even when LISTEN delivery lags behind the commit.
    await recheck(db, a, true);
    const current = await live(db, a, s.sessionId);
    if (current.version !== s.version) throw new ExternalError(409, "VERSION_CONFLICT");
    const seq = s.turnSeq + 1,
      iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(
      Buffer.from(JSON.stringify([...tuple(a.scope), s.sessionId, seq, turn.requestId])),
    );
    const sealed = Buffer.concat([
      iv,
      cipher.update(JSON.stringify(turn.audit), "utf8"),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    await db.query(
      `INSERT INTO a_external_session_turns(org_id,client_id,ext_tenant_id,ext_user_id,session_id,seq,request_id,
 content_ciphertext,retention_until,cost_micros,tokens) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+$9*interval '24 hours',$10,$11)`,
      [
        ...tuple(a.scope),
        s.sessionId,
        seq,
        turn.requestId,
        sealed,
        a.client.retentionDays,
        turn.costMicros,
        turn.tokens,
      ],
    );
    await db.query(
      `UPDATE a_external_sessions SET version=version+1,turn_seq=$2,current_node_id=$3,current_bot_id=$4,
 state=$5,companion_card_jsonb=$6,pending_confirm_jsonb=$7 WHERE session_id=$1`,
      [
        s.sessionId,
        seq,
        turn.node.nodeId,
        turn.node.botId,
        turn.question ? "pending" : "active",
        turn.card ?? null,
        turn.question ?? null,
      ],
    );
    signal.throwIfAborted();
    return { turnSeq: seq, version: s.version + 1 };
  });
}
