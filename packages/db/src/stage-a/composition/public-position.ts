import { createHash } from "node:crypto";
import type { PositionSixFields } from "@rakazo/contracts/stage-a";
import { z } from "zod";
import type { PoolClient } from "../../database/client.js";
import { measurePosition } from "../access/positions.js";

type Context = { orgId: string; spaceId: string; userId: string; botId: string };
type Row = {
  snapshot_digest: string;
  payload_snapshot: {
    id: string;
    name: string;
    positioning: string;
    responsibilities: string[];
    boundaries: string[];
    acceptanceCriteria: string[];
    supplement: string;
  };
  appointment_ref: { revision: number; key: string };
  valid: boolean;
};
export function canonicalHash(value: unknown): string {
  function sorted(v: unknown): unknown {
    if (typeof v === "string") return v.replace(/\r\n?/g, "\n");
    if (Array.isArray(v)) return v.map(sorted);
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, sorted(Reflect.get(v, k))]),
      );
    return v;
  }
  return createHash("sha256")
    .update(JSON.stringify(sorted(value)))
    .digest("hex");
}
const personaSnapshot = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  tag: z.string(),
  portrait: z.string(),
  communication: z.string(),
  strength: z.string(),
  avoid: z.string(),
  modes: z.record(z.string(), z.array(z.number()).length(6)).optional(),
});
export async function privatePersona(db: Pick<PoolClient, "query">, s: Context) {
  if (
    !(
      await db.query(
        "SELECT to_regclass('torchling_governance.public_library_bindings') IS NOT NULL installed",
      )
    ).rows[0]?.installed
  )
    return null;
  const row = (
    await db.query<{ payload_snapshot: unknown; snapshot_digest: string }>(
      `SELECT payload_snapshot,snapshot_digest FROM torchling_governance.public_library_bindings
 WHERE org=$1 AND space=$2 AND owner_id=$3 AND object_kind='bot' AND object_id=$4
 AND slot='persona' AND effective_state='active' ORDER BY revision DESC LIMIT 1`,
      [s.orgId, s.spaceId, s.userId, s.botId],
    )
  ).rows[0];
  if (!row) return null;
  if (canonicalHash(row.payload_snapshot) !== row.snapshot_digest)
    throw Error("人格快照已变化，请重新核对人格模板");
  return personaSnapshot.parse(row.payload_snapshot);
}

export function verifiedPosition(row: Row | undefined, index: PositionSixFields[4]) {
  if (!row?.valid) return;
  const p = row.payload_snapshot;
  if (canonicalHash(p) !== row.snapshot_digest) throw Error("岗位快照已变化，请重新任职");
  const content = measurePosition(
    [p.positioning, p.responsibilities, p.boundaries, p.acceptanceCriteria, index, p.supplement],
    8192,
  );
  return { content, key: row.appointment_ref.key, revision: row.appointment_ref.revision, job: p };
}
export const positionSql = `SELECT x.snapshot_digest,x.payload_snapshot,x.appointment_ref,
 (b.revision=(x.appointment_ref->>'revision')::integer AND 'personal/'||p.id::text=ANY(b.roles)
 AND p.revision=(x.appointment_ref->>'positionRevision')::integer AND p.status='active'
 AND x.effective_state='active') AS valid
 FROM torchling_governance.public_library_bindings x
 JOIN public.bots bot ON bot.id=x.object_id AND bot."userId"=x.owner_id AND bot."spaceId"=x.space AND bot."archivedAt" IS NULL
 JOIN torchling_governance.personal_workspaces h ON h.org=x.org AND h.uid=x.owner_id AND h.space=x.space
 LEFT JOIN torchling_governance.private_bot_positions b ON b.bot=x.object_id AND b.space_id=x.space AND b.owner_id=x.owner_id
 LEFT JOIN torchling_governance.personal_positions p ON p.org=x.org AND p.space_id=x.space AND p.owner_id=x.owner_id AND 'personal/'||p.id::text=x.appointment_ref->>'key'
 WHERE x.org=$1 AND x.space=$2 AND x.owner_id=$3 AND x.object_kind='bot' AND x.object_id=$4 AND x.slot='position'
 AND NOT EXISTS(SELECT FROM torchling_governance.representative_posts r WHERE r.bot=bot.id)
 ORDER BY x.revision DESC LIMIT 1`;
export async function privatePosition(
  db: Pick<PoolClient, "query">,
  s: Context,
  index: PositionSixFields[4],
) {
  if (
    !(
      await db.query(
        "SELECT to_regclass('torchling_governance.public_library_bindings') IS NOT NULL installed",
      )
    ).rows[0]?.installed
  )
    return;
  return verifiedPosition(
    (await db.query<Row>(positionSql, [s.orgId, s.spaceId, s.userId, s.botId])).rows[0],
    index,
  );
}

// Expose the verified reader through the existing public database API.
privatePosition.persona = privatePersona;

/** An adapter role can never authorize dispatch. Only reviewed profiles can supply this seat. */
function teamQuery(source: "torchling_governance.public_library_bindings" | "pinned_bindings") {
  return `SELECT seat.payload_snapshot AS job,seat.snapshot_digest AS hash,
  p.profile_revision AS revision,p.positioning,p.responsibilities,p.boundaries,p.acceptance_criteria,p.supplement,
  (p.profile_revision IS NOT NULL AND (seat.slot='candidate' OR (
    flow.enabled AND flow.route_source IS NULL AND flow.evolution_decision_id IS NOT NULL
    AND m.membership_instance_id::text=seat.membership_ref->>'membership'
    AND m.link_revision=(seat.membership_ref->>'link')::int
    AND o.leader=plan.payload_snapshot#>>'{seats,0,bot}'
    AND o.charter=plan.payload_snapshot#>>'{payload,charter}'
    AND 4=(SELECT count(DISTINCT sm.bot) FROM jsonb_array_elements(plan.payload_snapshot->'seats') s
      JOIN jsonb_array_elements(plan.payload_snapshot#>'{payload,seats}') def ON def->>'key'=s->>'key'
      JOIN jsonb_array_elements(plan.payload_snapshot#>'{payload,members}') member ON member#>>'{position,id}'=def->>'positionId'
      JOIN torchling_governance.ai_org_members sm ON sm.ai_org=o.id AND sm.bot=s->>'bot'
      AND sm.link_space_id IS NULL AND sm.membership_instance_id::text=s->>'membership' AND sm.link_revision=(s->>'link')::int
      JOIN torchling_governance.a_bot_position_profiles sp ON sp.org=o.org AND sp.owner_id=o.owner_id AND sp.space_id=o.space_id
      AND sp.ai_org_id=o.id AND sp.bot_id=sm.bot AND sp.membership_instance_id=sm.membership_instance_id
      AND sp.role_key='bot:'||sm.bot AND sp.link_revision=sm.link_revision
      -- Hash the same five ordered fields on both sides, never recommendations or live skills.
      AND sha256(convert_to(jsonb_build_array(sp.positioning,sp.responsibilities,sp.boundaries,
        sp.acceptance_criteria,sp.supplement)::text,'UTF8')) =
          sha256(convert_to(jsonb_build_array(member#>'{position,positioning}',member#>'{position,responsibilities}',
        member#>'{position,boundaries}',member#>'{position,acceptanceCriteria}',member#>'{position,supplement}')::text,'UTF8')))
    AND flow.nodes=(SELECT jsonb_agg((n.node-'seat')||jsonb_build_object('assigneeBotId',s->>'bot') ORDER BY n.seq)
      FROM jsonb_array_elements(plan.payload_snapshot#>'{payload,nodes}') WITH ORDINALITY n(node,seq)
      JOIN jsonb_array_elements(plan.payload_snapshot->'seats') s ON s->>'key'=n.node->>'seat')
  ))) AS ready
 FROM ${source} seat
 JOIN torchling_governance.ai_organizations o ON o.space_id=seat.space AND o.org=seat.org AND o.owner_id=seat.owner_id
 LEFT JOIN torchling_governance.ai_org_members m ON m.ai_org=o.id AND m.bot=$4 AND m.link_space_id IS NULL
 LEFT JOIN torchling_governance.a_bot_position_profiles p ON p.org=o.org AND p.owner_id=o.owner_id AND p.space_id=o.space_id
 AND p.ai_org_id=o.id AND p.bot_id=m.bot AND p.role_key='bot:'||m.bot AND p.membership_instance_id=m.membership_instance_id AND p.link_revision=m.link_revision
 LEFT JOIN LATERAL (SELECT payload_snapshot FROM ${source} plan
 WHERE plan.org=o.org AND plan.space=o.space_id AND plan.owner_id=o.owner_id AND plan.object_kind='team'
 AND plan.object_id=o.id::text AND plan.slot='blueprint' ORDER BY revision DESC LIMIT 1) plan ON true
 LEFT JOIN LATERAL (SELECT enabled,evolution_decision_id,route_source,nodes FROM torchling_governance.ai_org_internal_workflows
 WHERE team=o.id AND workflow_id=o.id ORDER BY edition DESC LIMIT 1) flow ON true
 WHERE seat.org=$1 AND seat.space=$2 AND seat.owner_id=$3 AND (
 (seat.slot LIKE 'seat/%' AND seat.object_kind='team' AND seat.object_id=o.id::text AND seat.membership_ref->>'bot'=$4)
 OR (seat.slot='candidate' AND seat.membership_ref->>'team'=o.id::text AND seat.object_kind='bot' AND seat.object_id=$4)) ORDER BY seat.revision DESC LIMIT 1`;
}
export const teamPositionSql = teamQuery("torchling_governance.public_library_bindings");
export type TeamPosition = {
  job: Row["payload_snapshot"] & { base: string };
  hash: string;
  ready: boolean;
  revision: number;
  positioning: string;
  responsibilities: string[];
  boundaries: string[];
  acceptance_criteria: string[];
  supplement: string;
};
export async function assertLibrarySeat(
  db: Pick<PoolClient, "query">,
  s: Context,
  pinnedBindings?: readonly object[],
) {
  if (pinnedBindings) {
    const seat = (
      await db.query<TeamPosition>(
        `WITH pinned_bindings AS (SELECT * FROM jsonb_to_recordset($5::jsonb) AS x(org text,space text,owner_id text,object_kind text,object_id text,slot text,revision integer,membership_ref jsonb,payload_snapshot jsonb,snapshot_digest text))
 ${teamQuery("pinned_bindings")}`,
        [s.orgId, s.spaceId, s.userId, s.botId, JSON.stringify(pinnedBindings)],
      )
    ).rows[0];
    if (!seat?.ready || canonicalHash(seat.job) !== seat.hash)
      throw Error("组织配置待完成，请重新核对现行纲领、各席岗位和内部工作流");
    return;
  }
  if (
    !(
      await db.query(
        "SELECT to_regclass('torchling_governance.public_library_bindings') IS NOT NULL installed",
      )
    ).rows[0]?.installed
  )
    return;
  const seat = (
    await db.query<TeamPosition>(teamPositionSql, [s.orgId, s.spaceId, s.userId, s.botId])
  ).rows[0];
  if (seat && (!seat.ready || canonicalHash(seat.job) !== seat.hash))
    throw Error("组织配置待完成，请重新核对现行纲领、各席岗位和内部工作流");
}
