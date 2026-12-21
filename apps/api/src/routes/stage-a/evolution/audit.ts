import { drift } from "@rakazo/db/stage-a";
import { z } from "zod";
import type { Apply, Prepared } from "./schemas.js";

const count = z.int().nonnegative();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const base = { format: z.literal(1), digest: hash };
export const facts = z.discriminatedUnion("kind", [
  z.strictObject({
    ...base,
    kind: z.literal("workflow"),
    objectRef: z.string().regex(/^workflow:.+$/),
    before: count.nullable(),
    after: count.positive(),
    beforeEdition: count.nullable(),
    afterEdition: count.positive(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("skill"),
    objectRef: z.string().regex(/^skill:.+$/),
    before: count.positive().nullable(),
    after: count.positive().nullable(),
    beforeDigest: hash.nullable(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("member_bot"),
    objectRef: z.string().regex(/^bot:.+$/),
    teamId: z.uuid(),
    before: count,
    after: count,
    memberRevision: count,
  }),
  z.strictObject({
    ...base,
    kind: z.literal("position"),
    // Older receipts use position: while new confirmations must match the bot: result.
    objectRef: z.string().regex(/^(?:position|bot):.+$/),
    before: count,
    after: count,
    beforeDigest: hash,
  }),
]);
export type Facts = z.infer<typeof facts>;
function transition(before: string | number | null, after: string | number) {
  return before === null || before === after ? String(after) : before + " → " + after;
}
// Only the versioned, transaction-verified envelope can supply a version label.
// Neither legacy event counters nor the current object can reconstruct an old receipt.
export function versionFields(kind: string, value: unknown) {
  const data = facts.safeParse(value);
  if (!data.success || kind !== data.data.kind) return {};
  const x = data.data;
  let versionText: string;
  switch (x.kind) {
    case "workflow":
      versionText =
        "流程版本 " +
        transition(x.beforeEdition, x.afterEdition) +
        "（物理版本 " +
        transition(x.before, x.after) +
        "）";
      break;
    case "skill": {
      const label = (n: number | null, d: string) =>
        (n === null ? "" : "第 " + n + " 版 · ") + d.slice(0, 12);
      versionText =
        "技能版本 " +
        transition(
          x.beforeDigest === null ? null : label(x.before, x.beforeDigest),
          label(x.after, x.digest),
        );
      break;
    }
    case "member_bot":
      if (x.before === x.after) return {};
      versionText = "组织修订 " + transition(x.before, x.after);
      break;
    case "position":
      versionText = "岗位修订 " + transition(x.before, x.after);
  }
  return { versionText };
}

export type CardRow = {
  change: string;
  difference: string | null;
  before: string | null;
  after: string | null;
  proof: unknown;
  subject: string;
  hash: string;
};
export function cardFields({
  proof,
  subject,
  hash: current,
  change,
  before,
  after,
  difference,
  ...common
}: CardRow) {
  if (!change.startsWith("evo_")) return { ...common, change, before, after, difference };
  const x = facts.safeParse(proof);
  const card = { ...common, change };
  if (
    !x.success ||
    "evo_" + x.data.kind !== change ||
    x.data.objectRef !== subject ||
    x.data.digest !== current ||
    (x.data.before?.toString() ?? null) !== before ||
    (x.data.after?.toString() ?? null) !== after
  )
    return card;
  return { ...card, ...versionFields(x.data.kind, x.data) };
}

// Workflow publication requires a decision FK, which itself requires the confirmation.
// Check the published object before commit. Any disagreement rolls back both events.
export async function capture(c: Apply, p: Prepared): Promise<Facts> {
  const { team, db, plan } = c,
    d = plan.result.diff,
    objectRef = p.resultRef;
  switch (d.kind) {
    case "workflow": {
      const w = p.review;
      if (
        !w ||
        w.edition !== d.afterEdition ||
        objectRef !== "workflow:" + w.workflowId ||
        (d.workflowId !== null && d.workflowId !== w.workflowId)
      )
        throw drift();
      const old =
        d.beforeEdition === null
          ? null
          : (
              await db.query<{ version: number }>(
                "SELECT version FROM torchling_governance.ai_org_internal_workflows WHERE team=$1::uuid AND workflow_id=$2::uuid AND edition=$3::int",
                [team.id, w.workflowId, d.beforeEdition],
              )
            ).rows[0]?.version;
      if (old === undefined || (old !== null && String(old) !== c.row.base_revision)) throw drift();
      return facts.parse({
        format: 1,
        kind: d.kind,
        objectRef,
        before: old,
        after: w.version,
        beforeEdition: d.beforeEdition,
        afterEdition: w.edition,
        digest: w.contentDigest,
      });
    }
    case "skill": {
      if (
        objectRef !== "skill:" + p.readback.skillId ||
        d.afterDigest !== p.readback.afterDigest ||
        (d.skillId !== null && objectRef !== "skill:" + d.skillId)
      )
        throw drift();
      // The native skill version is the content SHA. Number content changes only
      // along an unbroken chain rooted at a verified creation in this organization.
      let before: number | null = null,
        after: number | null = d.beforeDigest === null ? 1 : null;
      if (d.beforeDigest !== null) {
        const previous = (
          await db.query<{ proof: unknown }>(
            `SELECT readback_json->'receipt'->'audit' AS proof FROM torchling_governance.a_evolution_decisions
 WHERE org=$1 AND space_id=$2 AND ai_org_id=$3::uuid AND actor_id=$4 AND decision='confirmed' AND result_ref=$5
 ORDER BY decided_at DESC,id DESC LIMIT 1`,
            [c.s.orgId, c.s.spaceId, team.id, c.s.userId, objectRef],
          )
        ).rows[0];
        const last = facts.safeParse(previous?.proof);
        if (
          last.success &&
          last.data.kind === "skill" &&
          last.data.objectRef === objectRef &&
          last.data.digest === d.beforeDigest &&
          last.data.after !== null
        ) {
          before = last.data.after;
          after = d.afterDigest === d.beforeDigest ? before : before + 1;
        }
      }
      return facts.parse({
        format: 1,
        kind: d.kind,
        objectRef,
        before,
        after,
        beforeDigest: d.beforeDigest,
        digest: d.afterDigest,
      });
    }
    case "position":
      if (
        objectRef !== "bot:" + d.targetBotId ||
        p.readback.revision !== d.afterRevision ||
        p.readback.contentDigest !== d.afterDigest ||
        p.rollbackRevision !== String(d.beforeRevision)
      )
        throw drift();
      return facts.parse({
        format: 1,
        kind: d.kind,
        objectRef,
        before: d.beforeRevision,
        after: d.afterRevision,
        beforeDigest: d.beforeDigest,
        digest: d.afterDigest,
      });
    case "member_bot":
      if (
        objectRef !== "bot:" + p.readback.botId ||
        d.targetOrganization.teamId !== team.id ||
        d.targetOrganization.memberRevision !== team.member_revision ||
        p.readback.teamId !== team.id
      )
        throw drift();
      return facts.parse({
        format: 1,
        kind: d.kind,
        objectRef,
        teamId: team.id,
        before: team.revision,
        after: p.readback.revision,
        memberRevision: p.readback.memberRevision,
        digest: c.row.diff_digest,
      });
  }
}
export async function verifyPublished(c: Apply, x: Facts) {
  const { db, team, s } = c;
  const id = x.objectRef.slice(x.objectRef.indexOf(":") + 1);
  const teamRow = (
    await db.query<{ revision: number; member_revision: number }>(
      "SELECT revision,member_revision FROM torchling_governance.ai_organizations WHERE id=$1::uuid AND org=$2 AND space_id=$3 AND owner_id=$4",
      [team.id, s.orgId, s.spaceId, s.userId],
    )
  ).rows[0];
  if (!teamRow || Number(teamRow.revision) !== (x.kind === "member_bot" ? x.after : team.revision))
    throw drift();
  if (x.kind === "member_bot") {
    if (Number(teamRow.member_revision) !== x.memberRevision || x.after <= x.before) throw drift();
    return;
  }
  const match =
    x.kind === "workflow"
      ? await db.query(
          `SELECT 1 FROM torchling_governance.ai_org_internal_workflows WHERE team=$1::uuid AND workflow_id=$2::uuid AND edition=$3::int AND version=$4::int AND evolution_decision_id=$5::uuid`,
          [team.id, id, x.afterEdition, x.after, c.decisionId],
        )
      : x.kind === "skill"
        ? await db.query(
            `SELECT 1 FROM public.agent_skills WHERE id=$1 AND "userId"=$2 AND encode(sha256(convert_to(content,'UTF8')),'hex')=$3`,
            [id, s.userId, x.digest],
          )
        : await db.query(
            `SELECT 1 FROM torchling_governance.a_bot_position_profiles WHERE ai_org_id=$1::uuid AND bot_id=$2 AND profile_revision=$3::int AND content_digest=$4 AND updated_from_proposal_id=$5::uuid`,
            [team.id, id, x.after, x.digest, c.row.id],
          );
  if (match.rows.length !== 1) throw drift();
}
