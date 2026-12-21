import type { Actor } from "@rakazo/contracts";
import { BotTemplateOriginSchema } from "@rakazo/contracts";
import catalog from "@rakazo/contracts/role-templates.v1.json" with { type: "json" };
import { ClientError, findBotTemplate } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  companyPolicyOrg,
  createAiMemberBot,
  enqueueBotTorchLinkLifecycle,
  ensureTeamComputers,
} from "@rakazo/db";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { permitsPrivateAppointment } from "../../bots/private-role-scope.js";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { confirmChange } from "../stage-a/live/org-confirm.js";
import { templateRef } from "../torchling-org/template-source.js";

type Tx = Prisma.TransactionClient;
const id = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .refine((s) => !s.includes("\0"));
const role = z.string().trim().min(1).max(80).refine(permitsPrivateAppointment);
const version = z.int().positive().max(2147483646);
const change = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("add"),
    template: id,
    name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine((s) => !/[\r\n\0]/.test(s))
      .optional(),
  }),
  z.strictObject({ op: z.literal("attach"), bot: id }),
  z.strictObject({ op: z.literal("link"), bot: id }),
  z.strictObject({ op: z.literal("remove"), bot: id }),
  z.strictObject({
    op: z.literal("assign"),
    bot: id,
    duties: z.string().trim().min(1).max(1500).optional(),
    positionRevision: z.int().min(0).max(2147483646),
    roles: z
      .array(role)
      .min(1)
      .max(100)
      .refine((r) => new Set(r).size === r.length),
  }),
]);
export const proposeMember = z.strictObject({
  action: z.literal("proposeMember"),
  templateRef: templateRef.optional(),
  id: z.uuid(),
  revision: version,
  memberRevision: version,
  change,
});
export const removeMember = z.strictObject({
  action: z.literal("removeMember"),
  id: z.uuid(),
  revision: version,
  memberRevision: version,
  bot: id,
  membershipKind: z.enum(["native", "external_link"]),
  confirm: z.literal(true),
  nonce: z.uuid(),
});
const chat = z.strictObject({ leader: id, threadId: id });
export const confirmMember = chat.extend({
  teamId: z.uuid(),
  proposalId: z.uuid(),
  nonce: z.uuid(),
  confirm: z.literal(true),
});
const receipt = z.object({
  applied: z.literal(true),
  proposalId: z.uuid(),
  auditId: z.uuid(),
  revision: version,
  memberRevision: version,
  bot: id,
});
const proposal = z.object({
  id: z.uuid(),
  summary: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
});
type Session = { actor: Actor; sessionId: string };
const reject = () => new ClientError("FORBIDDEN", "仅能在本人组织的当前负责人会话中管理成员");
const stale = () => new ClientError("CONFLICT", "提案已失效或组织资料有变，请刷新后重新申请");

async function command(
  tx: Tx,
  sid: string,
  team: string,
  operation: "propose" | "read" | "inspect" | "apply",
  payload: object,
) {
  const [result] = await tx.$queryRaw<
    { value: unknown }[]
  >`SELECT torchling_governance.team_members(
  ${sid},${team}::uuid,${operation},${JSON.stringify(payload)}::jsonb) AS value`;
  const out = result?.value;
  if (!out || typeof out !== "object") throw stale();
  if ("code" in out) {
    if (out.code === "FORBIDDEN") throw reject();
    if (out.code === "INVALID") throw new ClientError("BAD_REQUEST", "请检查成员和岗位");
    throw stale();
  }
  return out;
}
export function validateMemberTemplate(code: string, name?: string) {
  const template = findBotTemplate(code);
  if (
    !template?.profile ||
    code === "BOT-001" ||
    !permitsPrivateAppointment(template.profile.role.id)
  )
    throw new ClientError("BAD_REQUEST", "请选择有效的成员模板");
  return {
    template: code,
    name: name || template.name,
    role: template.profile.role.id,
    version: template.version,
  };
}
async function describe(tx: Tx, session: Session, spec: z.infer<typeof change>) {
  if (spec.op === "add") {
    const data = validateMemberTemplate(spec.template, spec.name);
    return {
      ...data,
      op: spec.op,
      summary: `新增成员「${data.name}」，模板「${findBotTemplate(spec.template)!.name}」`,
    };
  }
  const { actor, sessionId } = session;
  if (spec.op === "link") return spec;
  if (spec.op === "assign" || spec.op === "remove") {
    const [linked] = await tx.$queryRaw<
      { linked: boolean }[]
    >`SELECT EXISTS(SELECT FROM torchling_governance.ai_org_members m JOIN torchling_governance.ai_organizations a ON a.id=m.ai_org WHERE m.bot=${spec.bot} AND a.owner_id=${actor.userId} AND a.space_id=${actor.spaceId} AND m.link_space_id IS NOT NULL) AS linked`;
    if (linked?.linked) return spec;
  }
  const bot = await tx.bot.findFirst({
    where: { id: spec.bot, userId: actor.userId, spaceId: actor.spaceId, archivedAt: null },
    select: { name: true },
  });
  if (!bot) throw reject();
  const name = bot.name;
  if (spec.op === "attach") {
    const row = await tx.agentImport.findFirst({
      where: { botId: spec.bot, userId: actor.userId, spaceId: actor.spaceId, source: "template" },
      select: { created: true },
      orderBy: { createdAt: "asc" },
    });
    const parsed = z.object({ templateOrigin: BotTemplateOriginSchema }).safeParse(row?.created);
    if (!parsed.success)
      throw new ClientError("FORBIDDEN", "此成员缺少合规来源，请先完成正式任职或改选可编入成员。");
    const data = validateMemberTemplate(parsed.data.templateOrigin.templateId, name);
    if (data.version !== parsed.data.templateOrigin.revision) throw stale();
    return { ...spec, ...data, summary: `加入本空间现有成员「${name}」` };
  }
  if (spec.op === "remove")
    return { ...spec, name, summary: `移除并归档「${name}」，停止后续派工，保留历史记录` };
  const published = await tx.$queryRaw<
    { id: string; name: string }[]
  >`SELECT id::text,name FROM torchling_governance.gov_proposals(${sessionId}) WHERE status='published'`;
  const options = new Map([...catalog.roles, ...published].map((r) => [r.id, r.name]));
  const names = spec.roles.map((r) => options.get(r));
  if (names.some((n) => !n)) throw new ClientError("BAD_REQUEST", "请选择可用岗位");
  return {
    ...spec,
    name,
    summary:
      "将「" +
      name +
      "」的可选岗位调整为「" +
      names.join("、") +
      "」" +
      (spec.duties ? `。职责：${spec.duties}` : ""),
  };
}
export async function proposeTeamMember(
  tx: Tx,
  session: Session,
  op: z.infer<typeof proposeMember>,
) {
  const spec = await describe(tx, session, op.change);
  return proposal.parse(
    await command(tx, session.sessionId, op.id, "propose", { ...op, change: spec }),
  );
}

// Bind a directory confirmation to the same live leader, private thread and
// member revisions as a chat confirmation. Proposal and decision commit together.
export async function removeTeamMember(tx: Tx, session: Session, op: z.infer<typeof removeMember>) {
  const { actor, sessionId } = session;
  const [member] = await tx.$queryRaw<
    { leader: string; threadId: string; linked: boolean }[]
  >`SELECT a.leader,t.id AS "threadId",m.link_space_id IS NOT NULL AS linked
 FROM torchling_governance.ai_organizations a
 JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id
 JOIN public.threads t ON t."botId"=a.leader AND t."userId"=a.owner_id AND t."spaceId"=a.space_id
 WHERE a.id=${op.id}::uuid AND a.space_id=${actor.spaceId} AND a.owner_id=${actor.userId}
 AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND m.bot=${op.bot}`;
  if (!member) throw reject();
  if (member.leader === op.bot)
    throw new ClientError("CONFLICT", "负责人不可直接删除，请先执行负责人换任");
  if (member.linked !== (op.membershipKind === "external_link")) throw stale();
  const pending = await proposeTeamMember(tx, session, {
    action: "proposeMember",
    id: op.id,
    revision: op.revision,
    memberRevision: op.memberRevision,
    change: { op: "remove", bot: op.bot },
  });
  const input = {
    leader: member.leader,
    threadId: member.threadId,
    proposalId: pending.id,
    nonce: op.nonce,
    confirm: op.confirm,
  };
  const plan = await command(tx, sessionId, op.id, "inspect", input);
  const change = z
    .object({ op: z.literal("remove"), bot: id, source: id.optional() })
    .parse("change" in plan ? plan.change : null);
  if (change.bot !== op.bot || !!change.source !== member.linked) throw stale();
  const result = receipt.parse(
    await confirmChange(
      tx,
      session,
      pending.id,
      { kind: "member", team: op.id },
      { leader: member.leader, threadId: member.threadId, requestId: op.nonce },
    ),
  );
  if (!member.linked)
    await enqueueBotTorchLinkLifecycle(tx, { ...actor, botId: op.bot, action: "archive" });
  return result;
}

export function mountMemberConfirmation(
  app: Hono,
  db: PrismaClient,
  origin: string,
  sessionFor: (req: Request) => Promise<Session | null>,
) {
  const path = "/api/v1/torchling/ai-organizations/member-confirmations";
  app.use(path, requestBodyLimit(4096));
  app.on(["GET", "POST"], path, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录" }, 401);
    const { actor, sessionId } = session;
    const writing = c.req.method === "POST";
    if (
      writing &&
      (c.req.header("origin") !== origin ||
        c.req.header("content-type")?.split(";")[0] !== "application/json")
    )
      return c.json({ error: "请求来源无效" }, 403);
    const params = new URL(c.req.url).searchParams;
    if (writing ? params.size > 0 : params.size !== 2)
      return c.json({ error: "请检查确认请求" }, 400);
    const parsed = writing
      ? confirmMember.safeParse(parseJson(await c.req.text()))
      : chat.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "请检查会话和确认内容" }, 400);
    const input = parsed.data;
    try {
      const result = await db.$transaction(async (tx) => {
        const org = await companyPolicyOrg(tx, actor);
        if (!org) throw reject();
        if (!("teamId" in input) || typeof input.teamId !== "string") {
          const [team] = await tx.$queryRaw<
            { id: string }[]
          >`SELECT id FROM torchling_governance.ai_organizations
           WHERE org=${org} AND owner_id=${actor.userId} AND space_id=${actor.spaceId} AND leader=${input.leader}`;
          if (!team) throw reject();
          return z
            .object({ teamId: z.uuid(), name: z.string(), items: z.array(proposal) })
            .parse(await command(tx, sessionId, team.id, "read", input));
        }
        const item = confirmMember.parse(input);
        return receipt.parse(
          await confirmChange(
            tx,
            session,
            item.proposalId,
            { kind: "member", team: item.teamId },
            { leader: item.leader, threadId: item.threadId, requestId: item.nonce },
          ),
        );
      });
      return c.json(result);
    } catch (e) {
      return memberError(c, e);
    }
  });
}

export function memberError(c: Context, e: unknown) {
  if (e instanceof ClientError)
    return c.json(
      { error: e.message },
      e.kind === "FORBIDDEN" ? 403 : e.kind === "CONFLICT" ? 409 : 400,
    );
  const err = e as { code?: string; meta?: { code?: string } };
  if (
    err.code === "P2002" ||
    err.code === "P2034" ||
    ["40001", "23505", "40P01"].includes(err.meta?.code ?? "")
  )
    return c.json({ error: stale().message }, 409);
  if (err.meta?.code === "42501") return c.json({ error: reject().message }, 403);
  return c.json({ error: "暂时无法完成组织操作，请刷新核对结果" }, 500);
}

export async function applyMember(
  tx: Tx,
  session: Session,
  org: string,
  input: z.infer<typeof confirmMember>,
) {
  const { actor, sessionId } = session;
  const plan = await command(tx, sessionId, input.teamId, "inspect", input);
  if ("applied" in plan) return receipt.parse(plan);
  const pending = z
    .object({
      change: z.object({
        op: z.string(),
        duties: z.string().optional(),
        source: z.string().optional(),
        template: z.string().optional(),
        version: z.number().optional(),
        name: z.string(),
      }),
    })
    .parse(plan);
  let createdBot: string | undefined;
  if (pending.change.op === "add") {
    const { template, version, name } = pending.change;
    if (!template || validateMemberTemplate(template).version !== version) throw stale();
    createdBot = (await createAiMemberBot(tx, actor.spaceId, actor.userId, { template, name })).bot;
  }
  const applied = receipt.parse(
    await command(tx, sessionId, input.teamId, "apply", { ...input, createdBot }),
  );
  if (pending.change.op === "assign" && !pending.change.source && pending.change.duties) {
    const bot = await tx.bot.findUniqueOrThrow({
      where: { id: applied.bot },
      select: { instructions: true },
    });
    const marker = "\n\n【确认的组织职责】\n";
    await tx.bot.update({
      where: { id: applied.bot },
      data: {
        instructions: bot.instructions.split(marker)[0] + marker + pending.change.duties,
      },
    });
  }
  if (pending.change.op === "add" || pending.change.op === "attach")
    await ensureTeamComputers(tx, org, actor.userId, actor.spaceId);
  return applied;
}
