import { hash, randomUUID } from "node:crypto";
import type { EvolutionDB } from "./rollout.js";
import { drift, EvolutionError } from "./rollout.js";

export const limits = { organization: 1, bot: 3, skill: 5, attach: null, workflow: null } as const;
export type MetaFacts = {
  org: string;
  space: string;
  owner: string;
  proposal: string;
  effectKey: string;
  kind: keyof typeof limits;
  preview: string;
  permissions: string;
  timeZone: string;
};
const sha = (s: string) => hash("sha256", s);
const binding = (f: MetaFacts) => [
  f.org,
  f.owner,
  f.space,
  f.proposal,
  f.kind,
  f.effectKey,
  f.permissions,
  f.preview,
  f.timeZone,
];
export async function issueCreation(db: EvolutionDB, f: MetaFacts) {
  const token = randomUUID();
  const result = await db.query<{ remaining: number | null; expires: Date; day: string }>(
    `WITH inserted AS (
 INSERT INTO torchling_governance.meta_creation_confirmations
 (org,owner_user_id,space_id,proposal_id,kind,effect_key,permissions_sha256,preview_sha256,quota_day,token_sha256,expires_at)
 SELECT $1,$2,$3,$4::uuid,$5,$6,$7,$8,(statement_timestamp() AT TIME ZONE $9)::date,$10,
 least(statement_timestamp()+interval '5 minutes',((statement_timestamp() AT TIME ZONE $9)::date+1)::timestamp AT TIME ZONE $9)
 RETURNING expires_at,quota_day)
 SELECT i.expires_at AS expires,i.quota_day::text AS day,$11::int-coalesce(d.used,0) AS remaining
 FROM inserted i LEFT JOIN torchling_governance.meta_creation_daily d ON d.org=$1 AND d.owner_user_id=$2 AND d.kind=$5 AND d.quota_day=i.quota_day`,
    [...binding(f), sha(token), limits[f.kind]],
  );
  const row = result.rows[0];
  if (!row) throw drift();
  return {
    token,
    kind: f.kind,
    remaining: row.remaining,
    day: row.day,
    expiresAt: row.expires.toISOString(),
  };
}

// All statements, the prepared write and the existing event pair use the caller's one transaction.
export async function consumeCreation(
  db: EvolutionDB,
  f: MetaFacts,
  token: string | undefined,
  requestId: string,
) {
  if (!token)
    throw new EvolutionError(400, "META_CONFIRMATION_REQUIRED", "请从本人确认卡重新核准。");
  const digest = sha(token);
  const proof = await db.query<{ day: string }>(
    `UPDATE torchling_governance.meta_creation_confirmations SET consumed_at=clock_timestamp()
 WHERE org=$1 AND owner_user_id=$2 AND space_id=$3 AND proposal_id=$4::uuid AND kind=$5 AND effect_key=$6
 AND permissions_sha256=$7 AND preview_sha256=$8 AND quota_day=(clock_timestamp() AT TIME ZONE $9)::date AND token_sha256=$10
 AND consumed_at IS NULL AND expires_at>clock_timestamp() RETURNING quota_day::text AS day`,
    [...binding(f), digest],
  );
  const day = proof.rows[0]?.day;
  if (!day)
    throw new EvolutionError(409, "META_CONFIRMATION_STALE", "确认已过期、已使用或授权已变更。");
  const max = limits[f.kind];
  if (max !== null) {
    const quota = await db.query(
      `INSERT INTO torchling_governance.meta_creation_daily AS q(org,owner_user_id,quota_day,kind,used)
 VALUES($1,$2,$3::date,$4,1) ON CONFLICT(org,owner_user_id,quota_day,kind) DO UPDATE SET used=q.used+1
 WHERE q.used<$5::int RETURNING used`,
      [f.org, f.owner, day, f.kind, max],
    );
    if (quota.rowCount !== 1)
      throw new EvolutionError(429, "META_DAILY_LIMIT", "当日创建额度已用完。");
  }
  return async (resultRef: string) => {
    const saved = await db.query(
      `INSERT INTO torchling_governance.meta_creation_effects(org,owner_user_id,space_id,proposal_id,kind,effect_key,token_sha256,request_id,result_ref)
 VALUES($1,$2,$3,$4::uuid,$5,$6,$7,$8::uuid,$9) ON CONFLICT DO NOTHING RETURNING request_id`,
      [...binding(f).slice(0, 6), digest, requestId, resultRef],
    );
    if (saved.rowCount !== 1) throw drift();
  };
}
