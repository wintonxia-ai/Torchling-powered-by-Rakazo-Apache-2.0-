import { createHash, randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { DigestSchema, IdSchema } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { companyPolicyOrg, runAsSystemInTransaction, storedMessageBlocks } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../../http/http-body.js";
import { requestBodyLimit } from "../../../http/request-body-limit.js";
import { applyMember, memberError } from "../../organization/ai-team-members.js";
import type { CardRow } from "../evolution/audit.js";
import { cardFields } from "../evolution/audit.js";

const target = z.strictObject({ team: z.uuid(), kind: z.enum(["member", "charter"]) });
export const decision = target.extend({
  revision: z.int().positive(),
  memberRevision: z.int().positive(),
  digest: DigestSchema,
  requestId: z.uuid(),
  confirm: z.literal(true),
});
type Session = { actor: Actor; sessionId: string };
type Tx = Prisma.TransactionClient;
type Team = {
  home: boolean;
  leader: string;
  thread: string;
  name: string;
  revision: number;
  members: number;
  charter: string;
};
const denied = () => new ClientError("FORBIDDEN", "请由当前负责人在本人空间确认");
const stale = () => new ClientError("CONFLICT", "内容或权限已更新，请重新核对差异");
export function difference(...args: unknown[]) {
  return createHash("sha256").update(JSON.stringify(args)).digest("hex");
}
async function context(tx: Tx, session: Session) {
  const org = await companyPolicyOrg(tx, session.actor);
  if (!org) throw denied();
  const { userId: uid, spaceId: space } = session.actor;
  await tx.$queryRaw`SELECT set_config('app.org_id',${org},true),set_config('app.user_id',${uid},true),set_config('app.space_id',${space},true),set_config('app.rls_bypass','off',true)`;
  return { org, uid, space };
}
export function mountOrganizationConfirmation(
  app: Hono,
  db: PrismaClient,
  origin: string,
  sessionFor: (req: Request) => Promise<Session | null>,
) {
  const base = "/api/v1/torchling/stage-a/org-changes",
    path = base + "/:id/confirm";
  app.use(path, requestBodyLimit(4096));
  app.get(base + "/cards", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    const thread = IdSchema.safeParse(c.req.query("thread"));
    if (!session || !thread.success) return c.body(null, 403);
    try {
      const cards = await db.$transaction(async (tx) => {
        const { org, space, uid } = await context(tx, session);
        const rows = await tx.$queryRaw<
          CardRow[]
        >`SELECT e.event_id AS "eventId",u.name AS actor,e.occurred_at AS "at",a.name AS target,
 e.object_ref AS subject,e.digest AS hash,
 CASE WHEN e.object_ref=n.object_ref AND e.digest=n.digest AND e.rev_before IS NOT DISTINCT FROM n.rev_before AND e.rev_after IS NOT DISTINCT FROM n.rev_after
 THEN d.readback_json->'receipt'->'audit' END AS proof,
 e.permitted_diff AS difference,e.rev_before::text AS before,e.rev_after::text AS after,n.detail_ref AS change
 FROM torchling_governance.a_event e JOIN torchling_governance.a_event n ON n.org=e.org AND n.space_id=e.space_id AND n.operation_id=e.operation_id AND n.kind='notice' AND n.stream_id=e.stream_id AND n.actor=e.actor
 AND n.seq=e.seq+1
 LEFT JOIN torchling_governance.a_evolution_decisions d ON d.org=e.org AND d.space_id=e.space_id AND d.actor_id=e.actor AND d.audit_event_id=e.event_id AND d.proposal_id::text=e.detail_ref AND d.decision='confirmed'
 JOIN torchling_governance.ai_organizations a ON a.id::text=coalesce(d.ai_org_id::text,e.object_ref) AND a.org=e.org AND a.space_id=e.space_id AND a.owner_id=e.actor
 JOIN public.threads t ON t."botId"=a.leader AND t."userId"=a.owner_id AND t."spaceId"=a.space_id AND t.id=e.stream_id
 JOIN public."user" u ON u.id=e.actor
 WHERE t.id=${thread.data} AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND e.kind='confirm' AND e.org=${org} AND e.space_id=${space} AND e.recipient_ref=${uid} ORDER BY e.seq DESC LIMIT 50`;
        return rows.map(cardFields);
      });
      return c.json({ cards });
    } catch (e) {
      return memberError(c, e);
    }
  });
  app.on(["GET", "POST"], path, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw),
      id = z.uuid().safeParse(c.req.param("id"));
    if (!session) return c.body(null, 403);
    const write = c.req.method === "POST";
    if (
      write &&
      (c.req.header("origin") !== origin ||
        c.req.header("content-type")?.split(";")[0] !== "application/json" ||
        new URL(c.req.url).search)
    )
      return c.body(null, 403);
    const parsed = write
      ? decision.safeParse(parseJson(await c.req.text()))
      : target.safeParse(c.req.query());
    if (!id.success || !parsed.success) return c.body(null, 400);
    const op = write ? decision.parse(parsed.data) : target.parse(parsed.data),
      proposal = id.data;
    try {
      const result = await db.$transaction(async (tx) => {
        return confirmChange(tx, session, proposal, op);
      });
      return c.json(result);
    } catch (e) {
      return memberError(c, e);
    }
  });
}

type Legacy = {
  leader: string;
  threadId: string;
  requestId: string;
  messageId?: string;
  createdAt?: Date;
};
export async function confirmChange(
  tx: Tx,
  session: Session,
  proposal: string,
  op: z.infer<typeof target> | z.infer<typeof decision>,
  legacy?: Legacy,
) {
  const { uid, org, space } = await context(tx, session);
  const [grant] = await tx.$queryRaw<
    { allowed: boolean }[]
  >`SELECT coalesce((torchling_governance.team_members(${session.sessionId},${op.team}::uuid,'capability','{}'::jsonb)->>'canManageMembers')::boolean,false) AS allowed`;
  if (!grant?.allowed) throw denied();
  const [a] = await tx.$queryRaw<
    Team[]
  >`SELECT a.is_default AND a.kind='evolution' AS home,a.leader,t.id AS thread,a.name,a.revision,a.member_revision AS members,a.charter
 FROM torchling_governance.ai_organizations a JOIN public.threads t ON t."botId"=a.leader AND t."userId"=a.owner_id AND t."spaceId"=a.space_id
 JOIN public.bots b ON b.id=a.leader AND b."archivedAt" IS NULL JOIN public.spaces s ON s.id=a.space_id AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN public.member m ON m."userId"=a.owner_id AND m."organizationId"=a.org
 WHERE a.id=${op.team}::uuid AND a.org=${org} AND a.space_id=${space} AND a.owner_id=${uid} AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
 AND a.archived_at IS NULL AND a.paused_at IS NULL AND a.service_scope='internal' AND m.role IN ('member','owner','admin') FOR UPDATE OF a FOR SHARE OF b,t,s,m`;
  if (!a || (legacy && (legacy.threadId !== a.thread || legacy.leader !== a.leader)))
    throw denied();
  const requestId = "requestId" in op ? op.requestId : legacy?.requestId;
  const command = difference(
    proposal,
    op,
    legacy ? { thread: legacy.threadId, leader: legacy.leader, requestId } : null,
  );
  if (requestId) {
    const [old] = await tx.$queryRaw<
      { eventId: string; digest: string; revision: string; proposal: string; team: string }[]
    >`SELECT event_id AS "eventId",digest,rev_after::text AS revision,detail_ref AS proposal,object_ref AS team FROM torchling_governance.a_event WHERE org=${org} AND space_id=${space} AND actor=${uid} AND kind='confirm' AND operation_id=${requestId} AND stream_id=${a.thread}`;
    if (old) {
      if (old.digest !== command || old.proposal !== proposal || old.team !== op.team)
        throw stale();
      if (legacy && op.kind === "member") {
        const [prior] = await tx.$queryRaw<
          { value: unknown }[]
        >`SELECT torchling_governance.team_members(${session.sessionId},${op.team}::uuid,'inspect',${JSON.stringify({ leader: a.leader, threadId: a.thread, teamId: op.team, proposalId: proposal, nonce: requestId, confirm: true })}::jsonb) AS value`;
        if (
          !prior?.value ||
          typeof prior.value !== "object" ||
          !("applied" in prior.value) ||
          !prior.value.applied
        )
          throw stale();
        return prior.value;
      }
      return { eventId: old.eventId, revision: old.revision };
    }
  }
  let summary: string, detail: string, kind: string;
  const input = {
    leader: a.leader,
    threadId: a.thread,
    teamId: op.team,
    proposalId: proposal,
    nonce: requestId ?? randomUUID(),
    confirm: true as const,
  };
  if (op.kind === "member") {
    const [out] = await tx.$queryRaw<
      { plan: unknown }[]
    >`SELECT torchling_governance.team_members(${session.sessionId},${op.team}::uuid,'inspect',${JSON.stringify(input)}::jsonb) AS plan`;
    const change = z
      .object({
        change: z
          .object({
            summary: z.string(),
            op: z.enum(["add", "link", "remove", "assign", "attach"]),
          })
          .passthrough(),
      })
      .safeParse(out?.plan);
    if (!change.success) throw stale();
    summary = change.data.change.summary;
    const item = change.data.change;
    if (item.op === "assign") {
      const roles = z.array(z.string()).parse(item.roles);
      const bot = IdSchema.parse(item.bot);
      const [prior] = item.source
        ? await tx.$queryRaw<
            { roles: string[] }[]
          >`SELECT link_roles AS roles FROM torchling_governance.ai_org_members WHERE ai_org=${op.team}::uuid AND bot=${bot} AND link_space_id=${item.source}`
        : await tx.$queryRaw<
            { roles: string[] }[]
          >`SELECT roles FROM torchling_governance.private_bot_positions WHERE bot=${bot} AND owner_id=${uid} AND space_id=${space}`;
      const display = (values: string[]) =>
        values.filter((x) => x !== "ROLE-009" && x !== "ROLE-010").join("、") || "无可见岗位";
      summary += "\n岗位　" + display(prior?.roles ?? []) + " → " + display(roles);
    }
    detail = JSON.stringify(change.data.change);
    kind = change.data.change.op;
  } else {
    const [draft] = await tx.$queryRaw<
      { charter: string; created_at: Date }[]
    >`SELECT charter,created_at FROM torchling_governance.ai_org_changes d WHERE ai_org=${op.team}::uuid AND author=${uid} AND base_revision=${a.revision} AND approved_at IS NULL AND created_at>clock_timestamp()-interval '30 minutes' AND id=${proposal}::uuid AND NOT EXISTS(SELECT FROM torchling_governance.ai_org_changes x WHERE x.ai_org=d.ai_org AND x.author=d.author AND x.created_at>d.created_at) FOR UPDATE`;
    if (
      !draft ||
      draft.charter === a.charter ||
      (legacy?.createdAt && draft.created_at > legacy.createdAt)
    )
      throw stale();
    detail = draft.charter;
    summary = "原纲领　" + a.charter + "\n新纲领　" + detail;
    kind = "charter";
  }
  const digest = difference(
    org,
    uid,
    space,
    op.team,
    a.leader,
    a.thread,
    a.revision,
    a.members,
    proposal,
    kind,
    summary,
    detail,
  );
  if (!requestId)
    return { digest, revision: a.revision, memberRevision: a.members, summary, name: a.name };
  if (
    !legacy &&
    (!("requestId" in op) ||
      op.digest !== digest ||
      op.revision !== a.revision ||
      op.memberRevision !== a.members)
  )
    throw stale();
  const before = op.kind === "member" ? a.members : a.revision,
    eventId = randomUUID();
  let after = before + 1;
  let member: Awaited<ReturnType<typeof applyMember>> | undefined;
  if (op.kind === "member") {
    member = await applyMember(tx, session, org, input);
    after = member.memberRevision;
    if (after !== before + 1) throw stale();
  } else {
    // The existing home guard admits only the locked default evolution team.
    // Keep proposal approval and both recipient events inside the original tenant scope.
    if (!a.home) throw denied();
    const updated = await runAsSystemInTransaction(
      tx,
      "apply the verified owner’s default team charter",
      async () => {
        await tx.$queryRaw`SELECT set_config('app.user_id','',true),set_config('app.space_id','',true)`;
        await tx.$queryRaw`SELECT 1 FROM torchling_governance.check_home_context()`;
        const count =
          await tx.$executeRaw`UPDATE torchling_governance.ai_organizations a SET charter=d.charter,revision=a.revision+1
        FROM torchling_governance.ai_org_changes d WHERE d.id=${proposal}::uuid AND d.ai_org=a.id AND d.author=a.owner_id AND d.base_revision=a.revision
        AND d.approved_at IS NULL AND d.approved_message IS NULL AND d.charter=${detail} AND a.id=${op.team}::uuid AND a.owner_id=${uid}
        AND a.org=${org} AND a.space_id=${space} AND a.is_default AND a.kind='evolution' AND a.leader=${a.leader} AND a.revision=${a.revision} AND a.member_revision=${a.members}`;
        await tx.$queryRaw`SELECT set_config('app.user_id',${uid},true),set_config('app.space_id',${space},true)`;
        return count;
      },
    );
    const decided =
      await tx.$executeRaw`UPDATE torchling_governance.ai_org_changes SET approved_at=clock_timestamp(),approved_message=${legacy?.messageId ?? eventId} WHERE id=${proposal}::uuid AND approved_at IS NULL`;
    if (updated !== 1 || decided !== 1) throw stale();
  }
  if (!summary.trim() || summary.length > 65536) throw stale();
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([org, space, a.thread])},0))`;
  const written =
    await tx.$executeRaw`INSERT INTO torchling_governance.a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,rev_before,rev_after,digest,detail_ref,recipient_ref,permitted_diff)
 SELECT ${org},${space},${a.thread},n.last_seq+x.part,x.id,${requestId},x.action,${uid},${op.team},${before},${after},${command},x.detail,${uid},CASE WHEN x.action='confirm' THEN ${summary}::text END
 FROM (SELECT coalesce(max(seq),0) AS last_seq FROM torchling_governance.a_event WHERE org=${org} AND space_id=${space} AND stream_id=${a.thread}) n
 CROSS JOIN (VALUES(1,${eventId}::uuid,'confirm',${proposal}),(2,${randomUUID()}::uuid,'notice',${kind})) x(part,id,action,detail)`;
  if (written !== 2) throw stale();
  await tx.$executeRaw`SELECT pg_notify('a_live',${eventId})`;
  if (member && legacy) return member;
  return { eventId, revision: String(after) };
}

export async function confirmChatCharter(
  db: PrismaClient,
  session: Session,
  bot: string,
  thread: string,
  nonce: string,
  proposal: string,
) {
  return db.$transaction(async (tx) => {
    const { org, uid, space } = await context(tx, session);
    const message = await tx.message.findFirst({
      where: {
        threadId: thread,
        clientNonce: nonce,
        role: "user",
        authorUserId: uid,
        thread: {
          botId: bot,
          spaceId: space,
          userId: uid,
          groupId: null,
          externalConversationId: null,
        },
      },
    });
    if (!message) throw denied();
    const blocks = storedMessageBlocks(message);
    if (
      blocks.length !== 1 ||
      blocks[0]?.kind !== "text" ||
      blocks[0].text.trim() !== "确认组织纲领 " + proposal
    )
      throw denied();
    const [target] = await tx.$queryRaw<
      { team: string }[]
    >`SELECT d.ai_org AS team FROM torchling_governance.ai_org_changes d JOIN torchling_governance.ai_organizations a ON a.id=d.ai_org WHERE d.id=${proposal}::uuid AND d.author=${uid} AND a.owner_id=${uid} AND a.space_id=${space} AND a.org=${org} AND a.leader=${bot}`;
    if (!target) throw denied();
    return confirmChange(
      tx,
      session,
      proposal,
      { team: target.team, kind: "charter" },
      {
        threadId: thread,
        leader: bot,
        requestId: message.id,
        messageId: message.id,
        createdAt: message.createdAt,
      },
    );
  });
}
