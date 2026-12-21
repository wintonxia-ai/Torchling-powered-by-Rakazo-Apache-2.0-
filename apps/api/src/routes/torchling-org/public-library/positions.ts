import { reviewPolicySchema } from "@rakazo/adapters/stage-a";
import { measurePosition, privatePosition } from "@rakazo/db";
import type { ProposalContext } from "@rakazo/db/stage-a";
import {
  bindScope,
  evolutionRollout,
  evolutionTeam,
  loadEffectivePositionSix,
  positionFields,
  submitEvolution,
} from "@rakazo/db/stage-a";
import { transactionAdapter } from "../../stage-a/evolution/schemas.js";
import { reject } from "../../torchling-customer/http.js";
import { digest, fields, project } from "./data.js";
import type { ApplyContext, Context } from "./receipts.js";
import { bind } from "./receipts.js";
import type { Job, Target } from "./schema.js";

const policies = new Map<string, unknown>();
const reviewDigests = new Map<string, Set<string>>();
export function registerPolicies(org: string, value: unknown) {
  policies.set(org, value);
  const policy = reviewPolicySchema.safeParse(value).data;
  reviewDigests.set(
    org,
    new Set(policy?.org === org ? policy.standards.map((group) => group.digest) : []),
  );
}
export function reviewRuleMatched(org: string, content: string) {
  return reviewDigests.get(org)?.has(digest(content)) ?? false;
}
export async function teamContext(c: Context, id: string, lock: boolean): Promise<ProposalContext> {
  const { org, tx, session } = c;
  const { spaceId, userId } = session.actor;
  const db = transactionAdapter(tx);
  const initial = {
    orgId: org,
    spaceId,
    userId,
    botId: "library",
    threadId: "library",
    channel: "native" as const,
  };
  await bindScope(db, initial);
  const team = await evolutionTeam(db, initial, { sessionId: session.sessionId, lock });
  if (team.id !== id || team.revoked) reject("FORBIDDEN");
  return {
    db,
    team,
    s: { ...initial, botId: team.leader, threadId: team.thread },
    policies: policies.get(org),
  };
}
export async function propose(
  c: ProposalContext,
  kind: "position" | "workflow",
  input: object,
  key: string,
) {
  if (!(await evolutionRollout(c.db, c.s, c.team.id, c.policies)).includes(kind))
    reject("FORBIDDEN");
  return submitEvolution(
    c,
    kind,
    { ...input, idempotencyKey: key },
    "library/" + key,
    "public-library/" + kind,
    key,
  );
}
export function positionInput(bot: string, revision: number, p: Job) {
  return {
    targetBotId: bot,
    basePositionRevision: revision,
    changes: fields(p),
    rationale: "按已核对的岗位模板设置「" + p.name + "」职责，不调整身份和授权。",
  };
}
type PositionTarget = Extract<Target, { type: "position" }>;
export async function inspectPosition(c: Context, t: PositionTarget, p: Job, lock: boolean) {
  const { tx, session, org } = c;
  const { spaceId, userId } = session.actor;
  const [team] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM torchling_governance.ai_organizations WHERE org=${org} AND space_id=${spaceId} AND owner_id=${userId}`;
  const job = { ...p, supplement: t.supplement };
  if (team) {
    const ctx = await teamContext(c, team.id, lock);
    const actual = await loadEffectivePositionSix(
      ctx.db,
      { ...ctx.s, botId: t.bot },
      { teamId: team.id, changes: fields(job) },
    );
    const m = actual.post!;
    const [row] = await tx.$queryRaw<
      { rev: number }[]
    >`SELECT coalesce(m.link_revision,p.revision,0) rev FROM torchling_governance.ai_org_members m LEFT JOIN torchling_governance.private_bot_positions p ON p.bot=m.bot AND p.owner_id=${userId} WHERE m.ai_org=${team.id}::uuid AND m.bot=${t.bot}`;
    if (!row || row.rev !== t.revision) reject("CONFLICT");
    return {
      ctx,
      job,
      preview: {
        team: team.id,
        revision: ctx.team.revision,
        memberRevision: ctx.team.member_revision,
        membership: m.membership_instance_id,
        link: m.link_revision,
        position: actual.revision,
        diff: actual.sixFieldsDiff,
      },
    };
  }
  const [owner] = await tx.$queryRaw<
    {
      main: boolean;
      name: string;
      description: string | null;
      instructions: string;
      skill_disabled: boolean;
    }[]
  >`SELECT h.main_bot=b.id main,b.name,b.description,b.instructions,'skill_read'=ANY(b."disabledBuiltinTools") skill_disabled
 FROM public.bots b JOIN torchling_governance.personal_workspaces h ON h.space=b."spaceId" AND h.uid=b."userId"
 WHERE h.org=${org} AND h.uid=${userId} AND h.space=${spaceId} AND b.id=${t.bot} AND b."archivedAt" IS NULL
 AND torchling_governance.workspace_private_bot(h.org,h.uid,h.space,b.id) AND NOT EXISTS(SELECT FROM torchling_governance.representative_posts WHERE bot=b.id) FOR UPDATE OF b`;
  if (!owner) reject("FORBIDDEN");
  const [record] = await tx.$queryRaw<
    { roles: string[]; revision: number }[]
  >`SELECT roles,revision FROM torchling_governance.gov_private_roles(${session.sessionId},${t.bot})`;
  if ((record?.revision ?? 0) !== t.revision) reject("CONFLICT");
  const actual = await loadEffectivePositionSix(
    transactionAdapter(tx),
    { orgId: org, spaceId, userId, botId: t.bot, threadId: "library", channel: "native" },
    { fallback: owner, changes: fields(job) },
  );
  const roles = Array.from(
    new Set([...(record?.roles ?? []), ...(owner.main ? ["ROLE-001"] : [])]),
  );
  const existing = await privatePosition(
    transactionAdapter(tx),
    { orgId: org, spaceId, userId, botId: t.bot },
    actual.before.six[4],
  );
  const before = existing && positionFields(existing.content.six);
  const diff = before
    ? actual.sixFieldsDiff.map((row, i) => ({
        ...row,
        before: before[i]!,
        changed: before[i] !== row.after,
      }))
    : actual.sixFieldsDiff;
  return { job, preview: { roles, position: t.revision, diff } };
}
export async function assignPosition(
  c: ApplyContext,
  t: PositionTarget,
  info: Awaited<ReturnType<typeof inspectPosition>>,
) {
  const { tx, session, op } = c;
  const { job, preview } = info;
  if (info.ctx) {
    const result = await propose(
      info.ctx,
      "position",
      positionInput(t.bot, preview.position, job),
      op.requestId,
    );
    return { stage: "pending", leader: info.ctx.team.leader, ...result };
  }
  const data = project(job);
  const name = job.name + " · " + digest(op.requestId).slice(0, 10);
  if (name.length > 80) reject("INVALID_REQUEST");
  const rolePrompt = measurePosition(
    [
      job.positioning,
      job.responsibilities,
      job.boundaries,
      job.acceptanceCriteria,
      [],
      job.supplement,
    ],
    8192,
  ).text;
  const [created] = await tx.$queryRaw<
    { value: { id: string; revision: number } }[]
  >`SELECT torchling_governance.personal_command(${session.sessionId},${JSON.stringify({ action: "create", name, duties: data.body, rolePrompt })}::jsonb) AS value`;
  if (!created?.value.id || created.value.revision !== 1) reject("CONFLICT");
  const key = "personal/" + created.value.id;
  if (!preview.roles) reject("CONFLICT");
  const roles = [...preview.roles, key];
  const [saved] = await tx.$queryRaw<
    { revision: number }[]
  >`SELECT torchling_governance.gov_save_roles(${session.sessionId},${t.bot},${roles}::text[],${t.revision}::int) AS revision`;
  if (saved?.revision !== t.revision + 1) reject("CONFLICT");
  await bind(c, session.actor.spaceId, "bot", t.bot, "position", op.ref, job, {
    appointment: { key, revision: saved.revision, positionRevision: created.value.revision },
  });
  return { stage: "assigned", bot: t.bot, revision: saved.revision };
}
