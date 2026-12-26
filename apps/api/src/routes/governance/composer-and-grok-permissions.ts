import { randomUUID } from "node:crypto";
import type { AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import { runTorchlingTurn } from "@rakazo/adapters";
import { enterpriseNormDesigner } from "@rakazo/contracts/stage-a";
import { deadlineSignal } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import {
  boundTorchSkills,
  companyWorkspaceOrg,
  isCompanyMainBot,
  recordUsage,
  runAsTenant,
} from "@rakazo/db";
import {
  bindScope,
  creatorGuide,
  enterpriseNormDesignerGuide,
  isEnterpriseAdmin,
  isEnterpriseStandardEvolutionEnabled,
  isGovernancePrimaryBot,
} from "@rakazo/db/stage-a";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { transactionAdapter } from "../stage-a/evolution/schemas.js";
import type { WorkbenchRuntime } from "../torchling-workbench/index.js";
import type { Channel } from "./composer-context.js";
import { composerTopic, contextStatus } from "./composer-context.js";
import { ComposerFailure, composerAction, spokenTeaching } from "./composer-plans.js";
import { reviewDetails } from "./terminal-review.js";

type Session = { actor: { userId: string; spaceId: string }; sessionId?: string | null };
type Access = {
  kind: string;
  storage: string;
  spaceId: string;
  canEdit: boolean;
  threadId?: string;
};
const label = z.string().trim().min(1).max(100);
const rules = z
  .array(label)
  .max(40)
  .transform((xs) => [...new Set(xs)]);
const common = { ask: rules, never: rules, revision: z.int32().nonnegative() };
const orgPolicy = z.strictObject({
  ...common,
  mode: z.enum(["auto_review", "run_all"]),
  connectors: rules,
});
const orgSettings = z.object({
  kind: z.literal("shared"),
  spaceId: z.string(),
  companyName: z.string(),
  canManage: z.boolean(),
  policy: orgPolicy,
  devices: z.array(z.string()),
  connectors: z.array(z.string()),
});
const harness = z.union([
  z.strictObject({
    ...common,
    binding: z.uuid(),
    mode: z.enum(["ask_first", "inherit_auto_review", "terminal_run_all"]),
  }),
  z.strictObject({
    binding: z.uuid(),
    attempt: z.uuid(),
    decision: z.enum(["approved", "rejected"]),
  }),
]);
const base = "/api/v1/torchling";
class Denied extends Error {}
class Conflict extends Error {}
export function mountComposer(
  app: Hono,
  pool: Pool,
  org: string,
  prisma: PrismaClient,
  sessionFor: (req: Request) => Promise<Session | null>,
  deps: WorkbenchRuntime,
) {
  const limit = bodyLimit({ maxSize: 128 * 1024 });
  const handle =
    (
      action:
        | "org"
        | "terminal"
        | "menu"
        | "teach"
        | "confirm"
        | "context"
        | "compact"
        | "plan"
        | "approve",
    ) =>
    async (c: Context) => {
      c.header("Cache-Control", "private, no-store");
      try {
        const session = await sessionFor(c.req.raw);
        if (!session?.sessionId) throw new Denied();
        const sid = session.sessionId;
        const userId = session.actor.userId;
        const recheck = async () => {
          const current = await sessionFor(c.req.raw);
          if (
            current?.sessionId !== sid ||
            current.actor.userId !== userId ||
            current.actor.spaceId !== session.actor.spaceId
          )
            throw new Denied();
        };
        const write = c.req.method !== "GET";
        let botId = c.req.param("botId") ?? "";
        const spaceId = c.req.param("spaceId") ?? null;
        const command = async (cmd: Record<string, unknown>) => {
          const result = await runAsTenant(session.actor, () =>
            pool.query("SELECT torchling_governance.composer_command($1,$2,$3,$4::jsonb) AS data", [
              sid,
              botId || null,
              spaceId,
              JSON.stringify(cmd),
            ]),
          );
          const value = result.rows[0]?.data;
          if (!value) throw new Denied();
          if (value.conflict) throw new Conflict();
          return value as unknown;
        };
        if (action === "org") {
          // Reject inaccessible targets before validating edits. SQL rechecks on the write.
          const settings = async (values?: z.infer<typeof orgPolicy>) => {
            const result = orgSettings.safeParse(
              await command({ ...values, company: org, action: values ? "org" : "read" }),
            );
            if (!result.success || result.data.spaceId !== spaceId) throw new Denied();
            return result.data;
          };
          const current = await settings();
          if (write && !current.canManage) throw new Denied();
          const data = write ? await settings(orgPolicy.parse(await c.req.json())) : current;
          await recheck();
          return c.json(data);
        }
        const input: unknown = write ? await c.req.json() : null;
        if (action === "terminal" || action === "menu") {
          const values = write ? harness.parse(input) : {};
          const data = await command({
            ...values,
            action: write
              ? "decision" in values
                ? "decide"
                : action
              : action === "menu"
                ? "menu"
                : "read",
          });
          const safe = await reviewDetails(prisma, org, data);
          await recheck();
          if (action === "menu") {
            const access = data as Access;
            const scope = { userId, botId, spaceId: access.storage };
            const rows = await runAsTenant(scope, () => boundTorchSkills(prisma, scope));
            // The immutable creator is supplied by the private main bot's governance
            // projection, never by a role binding. Visibility grants no proposal rights.
            const threadId = access.threadId;
            const offer =
              access.kind === "private" &&
              access.canEdit &&
              access.spaceId === access.storage &&
              session.actor.spaceId === access.spaceId &&
              threadId &&
              !safe.conversationId
                ? await runAsTenant(scope, () =>
                    prisma.$transaction(async (tx) => {
                      const db = transactionAdapter(tx);
                      const bound = { ...scope, orgId: org, threadId, channel: "native" as const };
                      await bindScope(db, bound);
                      const creator =
                        (await isCompanyMainBot(db, bound)) &&
                        (await isGovernancePrimaryBot(db, bound));
                      const normDesigner =
                        creator &&
                        process.env.TORCHLING_AI_ORG_EVOLUTION_PROPOSALS === "1" &&
                        (await isEnterpriseAdmin(db, bound)) &&
                        (await isEnterpriseStandardEvolutionEnabled(db, bound));
                      return { creator, normDesigner };
                    }),
                  )
                : { creator: false, normDesigner: false };
            const skills = [
              ...(offer.creator
                ? [
                    {
                      id: creatorGuide.skill,
                      version: creatorGuide.version,
                      name: creatorGuide.name,
                      key: creatorGuide.name,
                    },
                  ]
                : []),
              ...(offer.normDesigner
                ? [
                    {
                      id: enterpriseNormDesignerGuide.skill,
                      version: enterpriseNormDesignerGuide.version,
                      name: enterpriseNormDesignerGuide.name,
                      key: enterpriseNormDesigner.slug,
                    },
                  ]
                : []),
              ...new Map(
                rows
                  .filter(
                    (row) =>
                      row.active &&
                      row.skill !== creatorGuide.skill &&
                      row.item.name.trim().toLowerCase() !== creatorGuide.name &&
                      row.skill !== enterpriseNormDesignerGuide.skill &&
                      row.item.name.trim().toLowerCase() !==
                        enterpriseNormDesignerGuide.name.toLowerCase() &&
                      row.item.name.trim().toLowerCase() !== enterpriseNormDesigner.slug,
                  )
                  .map((row) => [
                    JSON.stringify([row.skill, row.version]),
                    {
                      id: row.skill,
                      version: row.version,
                      name: row.item.name,
                      key: `torchling-role-${row.item.slug}`,
                      ...(row.item.description ? { description: row.item.description } : {}),
                    },
                  ]),
              ).values(),
            ];
            await recheck();
            return c.json({ ...safe, skills });
          }
          return c.json(safe);
        }
        const interactive =
          action === "teach" || action === "confirm" || action === "plan" || action === "approve";
        const expectedBot = botId;
        const conversation = interactive
          ? z.object({ threadId: z.string().min(1).max(200) }).parse(input).threadId
          : (c.req.param("conversationId") ?? "");
        let channel: Channel = "thread";
        if (conversation) {
          const target = (await command({ action: "resolve", conversation })) as {
            botId: string;
            channel: Channel;
          };
          if (interactive && target.botId !== expectedBot) throw new Denied();
          botId = target.botId;
          channel = target.channel;
        }
        const meta = (await command({ action: "read" })) as Access;
        const scope = { userId, botId, spaceId: meta.storage };

        // A native thread is never a running supervision turn. Resolve the owner
        // against the same session and workspace before sending or publishing.
        const authorizeThread = async () => {
          await recheck();
          if (
            channel !== "thread" ||
            !conversation ||
            !botId ||
            org !== companyWorkspaceOrg() ||
            session.actor.spaceId !== meta.spaceId ||
            meta.storage !== meta.spaceId ||
            c.req.header("x-rakazo-space-id") !== meta.spaceId
          )
            throw new Denied();
          const target = (await command({ action: "resolve", conversation })) as {
            botId: string;
            channel: Channel;
          };
          const current = (await command({ action: "read" })) as Access;
          if (
            target.botId !== botId ||
            target.channel !== "thread" ||
            current.spaceId !== scope.spaceId ||
            current.storage !== scope.spaceId
          )
            throw new Denied();
          const owner = await runAsTenant(scope, () =>
            prisma.thread.findFirst({
              where: {
                ...(conversation ? { id: conversation } : { isHome: true }),
                archivedAt: null,
                botId,
                userId,
                spaceId: scope.spaceId,
                groupId: null,
                externalConversationId: null,
                helperBotId: null,
                bot: { userId, archivedAt: null, spaceId: scope.spaceId },
                space: {
                  organizationId: org,
                  pausedAt: null,
                  deletingAt: null,
                  memberships: { some: { userId, organizationId: org } },
                },
              },
              select: { id: true },
            }),
          );
          if (!owner) throw new Denied();
        };
        if (interactive) {
          if (channel === "service" || meta.kind === "shared" || meta.kind === "project") {
            throw new ComposerFailure(
              403,
              action === "teach" || action === "confirm"
                ? "公共服务或项目空间 Bot 不支持「教它做任务」，请在私人工作台操作"
                : "公共服务或项目空间 Bot 不支持创建个人计划，请在私人工作台操作",
            );
          }
          if (c.req.header("x-rakazo-space-id") !== meta.spaceId) throw new Denied();
          if (channel !== "thread" || meta.kind !== "private" || !meta.canEdit) throw new Denied();
        }
        if (action === "compact" || interactive) await authorizeThread();
        if (
          !(action === "teach" && spokenTeaching(input)) &&
          action !== "confirm" &&
          action !== "approve" &&
          (deps.runtime.describe().capabilities.scripted || process.env.AGENT_RUNTIME !== "pi")
        )
          return c.json({ error: "需要启用 pi 推理服务" }, 503);
        const infer = async (text: string, instructions: string) => {
          await authorizeThread();
          const secretStore = deps.secretStore;
          if (!secretStore) throw new ComposerFailure(503, "企业模型服务未配置");
          const topic =
            meta.kind === "ai-organization" || meta.kind === "project"
              ? { generation: "0", start_seq: 0 }
              : await composerTopic(prisma, org, scope.spaceId, userId, conversation);
          const source = await prisma.message.findFirst({
            where: {
              threadId: conversation,
              role: "user",
              seq: { gte: topic.start_seq },
              OR: [{ authorUserId: userId }, { authorUserId: null }],
            },
            orderBy: { seq: "desc" },
            select: { id: true },
          });
          if (!source) throw new ComposerFailure(409, "请先在当前话题发送一条消息，再使用此功能");
          const runId = `${action}:${randomUUID()}`;
          const signal = deadlineSignal(60_000, c.req.raw.signal);
          const model = await deps.resolveModel(scope);
          const prompt = JSON.stringify({ instructions, untrustedHistory: text });
          let result = "",
            done = false;
          const record: NonNullable<AgentRunRequest["onUsage"]> = async (event) => {
            await recordUsage(prisma, event, {
              ...scope,
              runId,
              operationId: runId,
              operationKind: action === "compact" ? "compaction" : "answer",
            });
          };
          // Reuse the router's no-tools restriction. The native channel binds
          // the actual thread, member, effective appointment and model.
          const runtime: AgentRuntime = {
            ...deps.runtime,
            describe: () => deps.runtime.describe(),
            async *run(request, ctx) {
              if (request.tools.length || request.executeTool || request.searchTools)
                throw new Denied();
              await authorizeThread();
              yield* deps.runtime.run(request, ctx);
            },
          };
          for await (const event of runTorchlingTurn(
            { runtime, prisma, secretStore },
            {
              ...scope,
              taskId: runId,
              messageRef: source.id,
              directModel: true,
              skillCase: true,
            },
            {
              runId,
              threadId: conversation,
              botId,
              model,
              instructions,
              prompt,
              history: [],
              tools: [],
              onUsage: record,
              allowSilentEmpty: true,
            },
            prompt,
            { signal },
          )) {
            signal.throwIfAborted();
            if (event.type === "usage" && !event.accounted) await record(event);
            if (event.type === "text") result += event.text;
            if (event.type === "done") {
              done = true;
              result = event.text || result;
            }
            if (event.type === "tool" || event.type === "takeover" || event.type === "ask")
              throw new Denied();
          }
          await authorizeThread();
          if (!done || !result.trim()) throw new ComposerFailure(422, "模型未返回有效内容，请重试");
          return result;
        };
        if (interactive) {
          const args = {
            ...scope,
            org,
            threadId: conversation,
            id: c.req.param("planId") ?? c.req.param("draftId"),
            input,
            authorize: authorizeThread,
            infer,
          };
          const response = await runAsTenant(scope, () =>
            composerAction(prisma, { ...args, action }),
          );
          await authorizeThread();
          return c.json(response);
        }
        // A tenant without a reply model has no context window to measure.
        if (channel === "thread") {
          const catalog = await pool.query(
            'SELECT 1 FROM torchling_governance.platform_reply_models WHERE "organizationId"=$1 LIMIT 1',
            [org],
          );
          if (!catalog.rowCount) {
            await recheck();
            return c.json({ error: "暂无可选模型，需企业管理员配置" }, 409);
          }
        }
        const result = await runAsTenant(scope, () =>
          contextStatus(
            pool,
            prisma,
            deps,
            {
              home: session.actor.spaceId,
              org,
              sid,
              scope,
              channel,
              conversation,
              kind: meta.kind,
            },
            command,
            action === "compact",
            infer,
          ),
        );
        if ("conflict" in result) throw new Conflict();
        await recheck();
        return c.json(result);
      } catch (error) {
        if (
          error instanceof Error &&
          /执行授权已撤回|工作区无权访问|会话归属无效|授权已失效|企业或会话已失效|登录身份与操作不一致|执行权限已撤回/.test(
            error.message,
          )
        )
          return c.json({ error: "会话授权已失效" }, 403);
        if (error instanceof ComposerFailure) return c.json({ error: error.message }, error.status);
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "P2010" &&
          "meta" in error &&
          (error.meta as { code?: string })?.code === "42501"
        )
          return c.json({ error: "当前授权已失效" }, 403);
        if (error instanceof Denied && action === "org")
          return c.json({ error: "无权访问或修改该企业的授权策略" }, 403);
        if (error instanceof Denied)
          return c.json({ error: "无权访问或修改该空间、Bot 或会话" }, 403);
        if (error instanceof Conflict) return c.json({ error: "记录已变更，请刷新后重试" }, 409);
        if (error instanceof z.ZodError || error instanceof SyntaxError)
          return c.json({ error: "输入格式无效或技能草案不完整" }, 400);
        return c.json({ error: "暂时无法完成操作，请检查模型连接后重试" }, 502);
      }
    };
  const bot = `${base}/bots/:botId`;
  const policy = `${base}/spaces/:spaceId/permissions`;
  const conversation = `${base}/conversations/:conversationId`;
  app.get(policy, handle("org"));
  app.put(policy, limit, handle("org"));
  app.get(`${bot}/composer`, handle("menu"));
  app.get(`${bot}/harness-auth`, handle("terminal"));
  app.put(`${bot}/harness-auth`, limit, handle("terminal"));
  app.post(`${bot}/plans`, limit, handle("plan"));
  app.post(`${bot}/plans/:planId/approve`, limit, handle("approve"));
  app.post(`${bot}/teach-task`, limit, handle("teach"));
  app.post(`${bot}/teach-task/:draftId/confirm`, limit, handle("confirm"));
  app.get(`${conversation}/context-status`, handle("context"));
  app.post(`${conversation}/compact`, limit, handle("compact"));
}
