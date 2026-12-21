import { randomUUID } from "node:crypto";
import type { AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import { runTorchlingTurn } from "@rakazo/adapters";
import { deadlineSignal } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import { boundTorchSkills, companyWorkspaceOrg, recordUsage, runAsTenant } from "@rakazo/db";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { WorkbenchRuntime } from "../torchling-workbench/index.js";
import { reply } from "../torchling-workbench/index.js";
import { skillDocument, teachInstructions } from "./composer.prompt.js";
import type { Channel } from "./composer-context.js";
import { contextStatus } from "./composer-context.js";
import { reviewDetails } from "./terminal-review.js";

type Session = { actor: { userId: string; spaceId: string }; sessionId?: string | null };
type Access = { storage: string; spaceId: string; canEdit: boolean };
const label = z.string().trim().min(1).max(100);
const lines = z.array(z.string().trim().min(1).max(800)).min(1).max(40);
const draft = z.object({
  name: label,
  slug: label.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  triggerWhen: z.string().trim().min(1).max(800),
  steps: lines,
  tools: z.array(label).max(32),
  acceptanceCriteria: lines,
});
const teach = z.strictObject({
  text: z.string().trim().min(1).max(24000),
  captureSource: z.enum(["chat_teach", "local_runtime_trace"]).default("chat_teach"),
  runtimeTrace: z.record(z.string(), z.unknown()).optional(),
});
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
    (action: "org" | "terminal" | "menu" | "teach" | "confirm" | "context" | "compact") =>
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
            const skills = [
              ...new Map(
                rows
                  .filter((row) => row.active)
                  .map((row) => [
                    JSON.stringify([row.skill, row.version]),
                    {
                      id: row.skill,
                      version: row.version,
                      name: row.item.name,
                      key: "torchling-role-" + row.item.slug,
                    },
                  ]),
              ).values(),
            ];
            await recheck();
            return c.json({ ...safe, skills });
          }
          return c.json(safe);
        }
        const conversation = c.req.param("conversationId") ?? "";
        let channel: Channel = "thread";
        if (conversation) {
          const target = (await command({ action: "resolve", conversation })) as {
            botId: string;
            channel: Channel;
          };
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
                id: conversation,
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
        if (action === "compact") await authorizeThread();
        if (action === "confirm") {
          if (!meta.canEdit) throw new Denied();
          const id = z.uuid().parse(c.req.param("draftId"));
          const edited = draft.pick({ name: true, steps: true }).strict().parse(input);
          const original = draft.parse(await command({ action: "load", id }));
          return c.json(
            await command({
              action: "confirm",
              id,
              ...edited,
              content: skillDocument({ ...original, ...edited }),
            }),
          );
        }
        if (deps.runtime.describe().capabilities.scripted || process.env.AGENT_RUNTIME !== "pi")
          return c.json({ error: "需要启用 pi 推理服务" }, 503);
        const infer = async (text: string, instructions: string) => {
          if (action === "compact") {
            await authorizeThread();
            const secretStore = deps.secretStore;
            if (!secretStore) throw new Denied();
            const source = await prisma.message.findFirst({
              where: { threadId: conversation, role: "user" },
              orderBy: { seq: "desc" },
              select: { id: true },
            });
            if (!source) throw new Denied();
            const runId = "compact:" + randomUUID();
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
                operationKind: "compaction",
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
            if (!done || !result.trim()) throw Error("未获得压缩摘要");
            return result;
          }
          const result = await reply(
            deps,
            prisma,
            scope,
            randomUUID(),
            text,
            instructions,
            [],
            c.req.raw.signal,
          );
          await recheck();
          return result;
        };
        if (action === "teach") {
          const source = teach.parse(input);
          const text =
            source.text + (source.runtimeTrace ? "\n" + JSON.stringify(source.runtimeTrace) : "");
          const raw = await runAsTenant(scope, () => infer(text, teachInstructions));
          const parsed = draft.safeParse(
            JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)),
          );
          if (!parsed.success) return c.json({ error: "技能步骤不完整，请补充示例再试" }, 502);
          const id = randomUUID();
          const saved = (await command({
            action: "teach",
            id,
            captureSource: source.captureSource,
            runtimeTrace: source.runtimeTrace,
            draft: parsed.data,
          })) as { canEdit: boolean };
          return c.json({ draftId: id, draft: parsed.data, canEdit: saved.canEdit });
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
            { home: session.actor.spaceId, org, sid, scope, channel, conversation },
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
          action === "compact" &&
          error instanceof Error &&
          /执行授权已撤回|工作区无权访问|会话归属无效|授权已失效|企业或会话已失效|登录身份与操作不一致|执行权限已撤回/.test(
            error.message,
          )
        )
          return c.json({ error: "会话授权已失效" }, 403);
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
  const bot = base + "/bots/:botId";
  const policy = base + "/spaces/:spaceId/permissions";
  const conversation = base + "/conversations/:conversationId";
  app.get(policy, handle("org"));
  app.put(policy, limit, handle("org"));
  app.get(bot + "/composer", handle("menu"));
  app.get(bot + "/harness-auth", handle("terminal"));
  app.put(bot + "/harness-auth", limit, handle("terminal"));
  app.post(bot + "/teach-task", limit, handle("teach"));
  app.post(bot + "/teach-task/:draftId/confirm", limit, handle("confirm"));
  app.get(conversation + "/context-status", handle("context"));
  app.post(conversation + "/compact", limit, handle("compact"));
}
