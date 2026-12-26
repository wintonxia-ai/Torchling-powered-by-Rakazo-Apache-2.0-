import { randomUUID } from "node:crypto";
import type { AgentRunRequest, AgentRuntime, SecretStore } from "@rakazo/adapter-kit";
import {
  createToolCallXmlSanitizer,
  isProjectDefinition,
  isReadOnlySpaceTool,
  resolvedModelRunFields,
  resolveOrganizationModelKey,
  runTorchlingTurn,
  turnHistory,
} from "@rakazo/adapters";
import { supervisionModel } from "@rakazo/adapters/stage-a";
import { redactOutput } from "@rakazo/contracts/node/stream-dlp";
import { abortableDelay, deadlineSignal } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import {
  companyWorkspaceOrg,
  contentEncryptionOf,
  projectAssistantsSql,
  recordUsage,
  runAsTenant,
} from "@rakazo/db";
import { bindScope, threadReadStatuses } from "@rakazo/db/stage-a";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  profileInput,
  profileLimit,
  updateSupervisedProfile,
} from "../../bots/workbench-profile.js";
import { workTransaction } from "../../torchling/wave5/pool-role.js";
import { activeAfter } from "../governance/composer-context.js";
import { unarchivedPrivateTeams } from "../torchling-org/studio.js";
import { bindSpace } from "../torchling-work/access.js";
import { supervisionProject } from "../torchling-work/project-tools.js";
import { content } from "../torchling-work/storage.js";
import { inspect, lensInput } from "./insights.js";
import { recordSlices, traceRequest } from "./runtime.js";
import { servicePreviews } from "./service-previews.js";
import { createSupervisionStorageExecutor } from "./supervision-storage.js";
import { newTopic } from "./topic-boundaries.js";
import { exclusions, management, mutation } from "./topics.js";

type Scope = { userId: string; spaceId: string; botId: string };
export type WorkbenchRuntime = {
  changed?: (spaceId: string) => void;
  secretStore?: SecretStore;
  pool?: Pool;
  mcpAllowPrivateEndpoint?: boolean;
  runtime: AgentRuntime;
  resolveModel: (scope: Scope) => Promise<AgentRunRequest["model"]>;
};
type Session = { actor: { userId: string; spaceId: string }; sessionId?: string | null };
export type Target = {
  mode: "project" | "supervision" | "private" | "organization";
  bot: string | null;
  space: string;
  assignment: string | null;
  team: string | null;
  team_name: string | null;
  leader: boolean;
  name: string;
  color: string;
  avatar_set: string;
  label: string;
  message_id: string | null;
  activity: Date | null;
  unread: number;
  excerpt: string | null;
  column_name: string;
  workspace?: string;
  business?: string;
  can_inspect?: boolean;
};
const turn = z.object({
  id: z.uuid(),
  createdAt: z.string(),
  prompt: z.string(),
  answer: z.string().nullable(),
  state: z.enum(["running", "failed", "done"]),
});
const response = z.union([
  z.object({ busy: z.literal(true) }),
  z.object({ created: z.boolean(), botId: z.string(), spaceId: z.string(), turns: z.array(turn) }),
]);
const send = z.strictObject({ text: z.string().trim().min(1).max(12000), nonce: z.uuid() });
const seen = z.strictObject({ seen: z.uuid() });
const base = "/api/v1/torchling/workbench";
const blocks = z.array(z.looseObject({ kind: z.string(), text: z.string().optional() }));

export function card(row: Target, preview: string) {
  const [color, shape] = row.color.split("::shape_");
  return {
    mode: row.mode,
    workspace:
      row.mode === "supervision" || row.mode === "project"
        ? row.workspace?.replace(/的工作空间\s*$/u, "")
        : row.workspace,
    business: row.business,
    canInspect: row.mode === "project" ? false : row.can_inspect,
    botId: row.bot,
    name: row.name,
    spaceId: row.space,
    serviceSpaceId: row.mode === "project" || row.mode === "supervision" ? row.space : null,
    teamId: row.team,
    assignmentId: row.mode === "project" ? undefined : row.assignment,
    leader: row.leader,
    label: row.label,
    color: row.color,
    avatarSet: row.avatar_set,
    avatarUrl: color?.startsWith("data:image/") ? color : null,
    shape: shape && /^\d+$/.test(shape) ? Number(shape) : null,
    lastVisibleActivityAt: row.activity,
    preview: preview.replace(/\s+/g, " ").trim().slice(0, 100),
    unread: row.unread,
  };
}

export async function reply(
  deps: WorkbenchRuntime,
  prisma: PrismaClient,
  scope: Scope,
  id: string,
  prompt: string,
  instructions: string,
  turns: z.infer<typeof turn>[],
  signal: AbortSignal,
  org?: string,
  excluded = 0,
  assignment?: string,
  summary?: string,
  sessionId?: string,
) {
  const runId = `workbench:${id}`;
  const history = turnHistory(turns.filter((t) => t.state === "done").slice(-60), new Set());
  const scripted = deps.runtime.describe().capabilities.scripted;
  const serviceModel = async () => {
    if (!org || org !== companyWorkspaceOrg() || !assignment || !deps.secretStore || !deps.pool)
      throw Error("督导执行缺少任职上下文");
    const choice = await supervisionModel(deps.pool, org, scope.spaceId, scope.botId);
    const config = await resolveOrganizationModelKey(
      {
        prisma,
        secretStore: deps.secretStore,
        mcpAllowPrivateEndpoint: deps.mcpAllowPrivateEndpoint,
      },
      scope,
      `organization:${choice.id}`,
      choice.provider,
      choice.modelId,
    );
    return {
      ...resolvedModelRunFields(config, choice.thinkingLevel),
      provider: choice.provider,
      id: choice.modelId,
    };
  };
  const model = scripted ? { provider: "scripted", id: "scripted" } : await serviceModel();
  const onUsage: NonNullable<AgentRunRequest["onUsage"]> = async (event) => {
    await recordUsage(prisma, event, {
      ...scope,
      runId,
      operationId: runId,
      operationKind: "answer",
    });
  };
  if (summary) history.unshift({ role: "user", content: summary });
  const project =
    !scripted && org && org === companyWorkspaceOrg() && deps.pool && sessionId && assignment
      ? await supervisionProject(
          deps.pool,
          prisma,
          org,
          scope,
          sessionId,
          assignment,
          runId,
          deps.changed,
        )
      : undefined;
  const storage =
    project ??
    (!scripted && org && org === companyWorkspaceOrg() && assignment && sessionId
      ? await createSupervisionStorageExecutor({ prisma, org, sessionId, scope })
      : null);
  let evidence: Awaited<ReturnType<typeof traceRequest>> | undefined;
  let toolCount = 0;
  // Observe the fitted request after Stage A has selected its model, history and system slot.
  const runtime: AgentRuntime = {
    ...deps.runtime,
    describe: () => deps.runtime.describe(),
    async *run(request, ctx) {
      if (
        request.searchTools ||
        request.tools.some((t) => (project ? !isProjectDefinition(t) : !isReadOnlySpaceTool(t))) ||
        (request.executeTool && !storage)
      )
        throw Error("督导通道禁用工具");
      toolCount = request.tools.length;
      if (org)
        evidence = await traceRequest(
          prisma,
          { ...scope, org },
          request.instructions ?? "",
          request.prompt,
          request.history,
          [],
          request.tools.map((t) => t.name),
          excluded,
        );
      yield* deps.runtime.run(request, ctx);
    },
  };
  const request: AgentRunRequest = {
    runId,
    threadId: runId,
    botId: scope.botId,
    model,
    instructions: project ? [instructions, project.receipt.instructions].join("\n") : instructions,
    prompt,
    history,
    tools: storage ? [...storage.tools] : [],
    ...(storage ? { executeTool: storage.executeTool } : {}),
    onUsage,
  };
  const adapter = { signal: deadlineSignal(storage ? 180000 : 120000, signal) };
  const events = () => {
    if (scripted) return runtime.run(request, adapter);
    if (!org || org !== companyWorkspaceOrg() || !assignment || !deps.secretStore)
      throw Error("督导执行缺少任职上下文");
    return runTorchlingTurn(
      { runtime, prisma, secretStore: deps.secretStore },
      { ...scope, supervision: true, taskId: runId, messageRef: assignment, directModel: true },
      request,
      prompt,
      adapter,
    );
  };
  let xml = createToolCallXmlSanitizer();
  let text = "";
  let done = false;
  // Exhaust the iterator so that usage settlement finishes before publishing a slice.
  for await (const event of events()) {
    adapter.signal.throwIfAborted();
    if (event.type === "turn") {
      xml = createToolCallXmlSanitizer();
      text = "";
    }
    if (event.type === "text") text += xml.push(event.text);
    if (event.type === "usage" && !event.accounted) await onUsage(event);
    if (event.type === "done") {
      const sanitized = xml.finish(event.text || undefined, { allowFallback: true });
      text = sanitized.text ?? text + sanitized.delta;
      done = true;
    }
    if (event.type === "takeover" || event.type === "ask") throw Error("督导通道禁用工具");
    if (event.type === "tool" && !storage?.tools.some((t) => t.name === event.name))
      throw Error("督导通道禁用工具");
  }
  const safeText = redactOutput(project ? project.receipt.finish(prompt, text) : text);
  if (!done || !safeText.trim()) throw Error("未获得有效答复");
  if (org && evidence)
    await recordSlices(prisma, { ...scope, org }, runId, {
      model: model.id,
      evidence,
      system: evidence.systemChars ? 1 : 0,
      memory: 0,
      rules: 0,
      history: evidence.history.length,
      tools: toolCount,
    });
  return safeText.slice(0, 64000);
}

export function mountWorkbench(
  app: Hono,
  pool: Pool,
  org: string,
  prisma: PrismaClient,
  sessionOf: (req: Request) => Promise<Session | null>,
  deps: WorkbenchRuntime,
) {
  const denied = (c: Context) => c.json({ error: "当前工作台授权已失效" }, 403);
  async function handle(c: Context) {
    try {
      const session = await sessionOf(c.req.raw);
      if (!session?.sessionId) return c.json({ error: "需要登录" }, 401);
      const uid = session.actor.userId;
      const identity = [org, session.sessionId];
      const targets = async (directory = false) =>
        (
          await pool.query<Target>(
            directory
              ? `SELECT t.*,l.title AS workspace,l.business,
            CASE WHEN t.mode='supervision' THEN EXISTS(SELECT FROM torchling_governance.workbench_service($1,$2,t.bot)) ELSE true END AS can_inspect
            FROM torchling_governance.workbench_targets($1,$2) t
            LEFT JOIN torchling_governance.workbench_lens($1,$2,NULL,NULL) l ON l.bot=t.bot AND l.resource=t.space`
              : "SELECT * FROM torchling_governance.workbench_targets($1,$2)",
            identity,
          )
        ).rows;
      const section = c.req.param("section");
      if (section === "access" && c.req.method === "GET") {
        c.header("Cache-Control", "private, no-store");
        const input = lensInput.safeParse(c.req.query());
        if (!input.success) return denied(c);
        const { bot, service, assignment, project } = input.data;
        if (!service && !assignment) return denied(c);
        // A bounded watch carries no conversation data. Reuse the read ACL on each
        // tick, releasing the pool client between queries. Never wait on denial.
        for (let tick = 0; tick < 40 && !c.req.raw.signal.aborted; tick++) {
          const grant = await management(pool, org, session.sessionId, bot);
          if (!grant || (service && (grant.project ? project !== grant.resource : !!project)))
            return denied(c);
          if (
            assignment &&
            !(await targets()).some((t) => t.assignment === assignment && t.bot === bot)
          )
            return denied(c);
          await abortableDelay(110, c.req.raw.signal);
        }
        return c.json({ uid });
      }
      const assignment = c.req.param("assignmentId");
      if (assignment && c.req.method === "POST" && c.req.query("profile") === "1") {
        c.header("Cache-Control", "private, no-store");
        if (c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
          return denied(c);
        let payload: unknown;
        try {
          payload = await c.req.json();
        } catch (error) {
          if (error instanceof SyntaxError) return c.json({ error: "请求无效" }, 400);
          throw error;
        }
        const parsed = profileInput.safeParse(payload);
        if (!parsed.success) return c.json({ error: "名称或头像无效" }, 400);
        const saved = await updateSupervisedProfile(
          prisma,
          org,
          session.actor,
          session.sessionId,
          assignment,
          parsed.data,
        );
        return saved
          ? c.json({
              uid,
              assignmentId: assignment,
              botId: parsed.data.botId,
              spaceId: parsed.data.spaceId,
            })
          : denied(c);
      }
      const rows = await targets();
      if (section) {
        c.header("Cache-Control", "private, no-store");
        const input = lensInput.safeParse(c.req.query());
        if (!input.success || !["tasks", "context", "peers"].includes(section))
          return c.json({ error: "请求无效" }, 400);
        let change: z.infer<typeof mutation> | undefined;
        if (c.req.method === "POST") {
          if (
            section !== "context" ||
            !c.req.header("content-type")?.startsWith("application/json")
          )
            return denied(c);
          let payload: unknown;
          try {
            payload = await c.req.json();
          } catch (error) {
            if (error instanceof SyntaxError) return c.json({ error: "请求无效" }, 400);
            throw error;
          }
          const parsed = mutation.safeParse(payload);
          if (!parsed.success) return c.json({ error: "主题参数无效" }, 400);
          change = parsed.data;
        }
        const result = await inspect(
          pool,
          prisma,
          org,
          uid,
          session.sessionId,
          rows,
          input.data,
          section,
          change,
        );
        return result ? c.json(result) : denied(c);
      }
      const ring = contentEncryptionOf(prisma)?.ring;
      const store = (row: Target, id: string) =>
        content({ org, spaceId: row.space, ring }, "workbench_turns", id);
      const inScope = <T>(row: Target, fn: () => Promise<T>) =>
        runAsTenant({ userId: uid, spaceId: row.space }, fn);
      const aid = assignment;
      if (!aid) {
        c.header("Cache-Control", "private, no-store");
        const summaries = new Map<string, string>();
        const groups = new Map<string, Target[]>();
        for (const row of rows) {
          if (!row.bot || !row.message_id) continue;
          if (row.assignment) {
            if (row.excerpt)
              summaries.set(
                row.message_id,
                await inScope(row, () =>
                  store(row, row.message_id ?? "").open(row.column_name, row.excerpt ?? ""),
                ),
              );
          } else groups.set(row.space, [...(groups.get(row.space) ?? []), row]);
        }
        for (const [spaceId, list] of groups) {
          const row = list[0];
          if (!row) continue;
          const data = await inScope(row, () =>
            prisma.message.findMany({
              where: {
                id: { in: list.map((r) => r.message_id ?? "") },
                thread: { spaceId, userId: uid, groupId: null },
              },
              select: { id: true, blocks: true },
            }),
          );
          for (const m of data) {
            const parsed = blocks.safeParse(m.blocks);
            const first = parsed.data?.find((b) => b.kind === "text" && b.text);
            summaries.set(
              m.id,
              first?.text ??
                (parsed.data?.some((b) => ["file", "image"].includes(b.kind)) ? "[附件]" : ""),
            );
          }
        }
        const teams = new Map<
          string,
          { teamId: string; name: string | null; spaceId: string; bots: ReturnType<typeof card>[] }
        >();
        const personal: ReturnType<typeof card>[] = [];
        const supervision: ReturnType<typeof card>[] = [];
        const fresh = await targets(true);
        // A participant's mandate is checked by workbench_targets. Only owned
        // teams belong to the caller's private directory.
        const owned = fresh.some((r) => r.team && !r.assignment)
          ? await runAsTenant(session.actor, () => unarchivedPrivateTeams(prisma, org, session))
          : [];
        const visible = new Set(owned.filter((team) => !team.pausedAt).map((team) => team.id));
        for (const verified of fresh) {
          if (verified.team && !verified.assignment && !visible.has(verified.team)) continue;
          // Keep time, preview and unread count from one message snapshot.
          // A concurrent new turn is picked up together on the next poll.
          const r = rows.find(
            (original) =>
              original.bot === verified.bot &&
              original.assignment === verified.assignment &&
              original.space === verified.space &&
              original.team === verified.team,
          );
          if (!r?.bot) continue;
          if (r.team && !teams.has(r.team))
            teams.set(r.team, { teamId: r.team, name: r.team_name, spaceId: r.space, bots: [] });
          const item = card(
            {
              ...r,
              workspace: verified.workspace,
              business: verified.business,
              can_inspect: verified.can_inspect,
            },
            summaries.get(r.message_id ?? "") ?? "",
          );
          const list = r.team
            ? teams.get(r.team)?.bots
            : r.mode === "private"
              ? personal
              : supervision;
          if (r.leader) list?.unshift(item);
          else list?.push(item);
        }
        const supervised = new Set(fresh.filter((r) => r.mode === "supervision").map((r) => r.bot));
        const projectBots: ReturnType<typeof card>[] = [];
        const projects = await runAsTenant(session.actor, () =>
          pool.query<{ id: string }>(
            "SELECT id FROM torchling_governance.visible_workspaces($1,$2) WHERE kind='project' ORDER BY id",
            [org, uid],
          ),
        );
        for (const { id: spaceId } of projects.rows) {
          const directory = await runAsTenant({ spaceId, userId: uid }, () =>
            workTransaction(pool, async (tx) => {
              await bindSpace(tx, { org, spaceId, userId: uid });
              return tx.query<Target>(
                `
 SELECT DISTINCT 'project' AS mode,p.bot,p.space,p.name,p.workspace,p.color,p."avatarSet" AS avatar_set,
  '项目助手' AS label,false AS leader,NULL AS team,
  t.created_at AS activity,coalesce(t.unread,0) AS unread,t.excerpt
 FROM (${projectAssistantsSql}) p
 JOIN public.session ss ON ss."userId"=$3 AND ss.id=$4 AND ss."expiresAt">now()
 AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=$1)
 LEFT JOIN torchling_governance.bot_dm d ON d.org=$1 AND d.bot=p.bot AND d.member_id=$3
 LEFT JOIN LATERAL (
 SELECT q.created_at,left(coalesce(CASE WHEN q.state='done' THEN nullif(btrim(q.answer),'') END,q.prompt),200) AS excerpt,
  (count(*) FILTER (WHERE q.state='done' AND r.seq IS NULL) OVER ())::int AS unread
 FROM torchling_governance.bot_dm_turn q
 LEFT JOIN torchling_governance.a_event r ON r.org=$1 AND r.space_id=$2 AND r.actor=$3 AND r.recipient_ref=$3
 AND r.stream_id='project-dm-read:'||d.id::text AND r.seq=q.seq AND r.kind='project-dm-read'
 WHERE q.conversation=d.id AND NOT torchling_governance.workbench_hidden('service',d.id::text,q.seq::text)
 ORDER BY q.seq DESC LIMIT 1) t ON true
 WHERE NOT (p.bot=ANY($5::text[])) ORDER BY p.name,p.bot`,
                [org, spaceId, uid, session.sessionId, [...supervised].filter(Boolean)],
              );
            }),
          );
          for (const row of directory.rows)
            if (row.bot && !supervised.has(row.bot))
              projectBots.push(card(row, redactOutput(row.excerpt ?? "")));
        }
        return c.json({
          uid,
          projectBots,
          personal,
          supervision,
          organizations: [...teams.values()].sort((x, y) =>
            (x.name ?? "").localeCompare(y.name ?? "", "zh-CN"),
          ),
        });
      }
      const row = rows.find((t) => t.assignment === aid);
      if (!row?.bot) return denied(c);
      const scope = { userId: uid, spaceId: row.space, botId: row.bot };
      const query = async (
        op: string,
        id?: string,
        nonce?: string,
        body?: string,
        before?: string,
      ) => {
        const result = await pool.query<{ data: unknown }>(
          "SELECT torchling_governance.workbench_conversation($1,$2,$3,$4,$5,$6,$7,$8) AS data",
          [...identity, aid, op, id, nonce, body, before],
        );
        const data = response.parse(result.rows[0]?.data);
        if ("busy" in data) return null;
        if (data.botId !== row.bot || data.spaceId !== row.space) throw Error("任职已变更");
        return inScope(row, async () => {
          const more = data.turns.length > 60;
          const turns = await Promise.all(
            data.turns.slice(-60).map(async (t) => {
              const crypto = store(row, t.id);
              return {
                ...t,
                prompt: await crypto.open("prompt", t.prompt),
                answer: t.answer && (await crypto.open("answer", t.answer)),
              };
            }),
          );
          return { ...data, turns, more };
        });
      };
      const bad = () => c.json({ error: "请求无效" }, 400);
      const before = c.req.query("before");
      if (before && (!Number.isFinite(Date.parse(before)) || before.length > 48)) return bad();
      if (c.req.method === "POST") {
        let body: unknown;
        try {
          body = await c.req.json();
        } catch (error) {
          if (error instanceof SyntaxError) return bad();
          throw error;
        }
        const input = z.union([send, seen]).safeParse(body);
        if (!input.success) return bad();
        if ("seen" in input.data) {
          await query("seen", input.data.seen);
          return c.json({ uid, ok: true });
        }
        const { text, nonce } = input.data;
        const id = randomUUID();
        const started = await query(
          "send",
          id,
          nonce,
          await inScope(row, () => store(row, id).seal("prompt", text)),
        );
        if (!started) return c.json({ error: "当前有答复正在生成" }, 409);
        if (started.created) {
          let answer: string | undefined;
          try {
            const mark = (
              await pool.query(
                "SELECT torchling_governance.composer_command($1,$2,NULL,$3::jsonb) AS data",
                [
                  session.sessionId,
                  scope.botId,
                  JSON.stringify({ action: "context", channel: "supervision", conversation: aid }),
                ],
              )
            ).rows[0]?.data;
            if (!mark) throw Error("任职已变更");
            answer = await inScope(row, async () => {
              const bot = await prisma.bot.findFirstOrThrow({
                where: { id: scope.botId, spaceId: scope.spaceId, archivedAt: null },
                select: { instructions: true },
              });
              const omitted = new Set(
                (await exclusions(pool, { ...scope, org }, "supervision", aid))
                  .filter((r) => r.excluded)
                  .map((r) => r.topic),
              );
              const textOut = await reply(
                deps,
                prisma,
                scope,
                id,
                text,
                bot.instructions,
                activeAfter(started.turns, mark).filter((t) => !omitted.has(t.id)),
                c.req.raw.signal,
                org,
                omitted.size,
                aid,
                mark.summary
                  ? "历史对话摘要（仅供参考）\n" +
                      (await store(row, mark.through).open("rolling_summary", mark.summary))
                  : undefined,
                session.sessionId ?? undefined,
              );
              return store(row, id).seal("answer", textOut);
            });
          } catch {
            await query("failed", id);
            return c.json({ error: "答复失败，请检查模型连接后重试" }, 502);
          }
          await query("done", id, undefined, answer);
        }
      }
      const profile = await inScope(row, () =>
        prisma.bot.findFirst({
          where: { id: scope.botId, spaceId: scope.spaceId, archivedAt: null },
          select: { description: true, createdAt: true, modelId: true },
        }),
      );
      const result = await query("history", undefined, undefined, undefined, before);
      if (!profile || !result) return denied(c);
      return c.json({ uid, assignmentId: aid, profile, ...result });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "42501") return denied(c);
      return c.json({ error: "工作台暂时不可用" }, 503);
    }
  }
  const path = `${base}/supervision/:assignmentId`;
  app.get(base, handle);
  app.post(`${base}/threads/:threadId/new-topic`, bodyLimit({ maxSize: 2048 }), async (c) =>
    newTopic(c, pool, org, await sessionOf(c.req.raw)),
  );
  app.post(`${base}/skill-reads`, bodyLimit({ maxSize: 32768 }), async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionOf(c.req.raw);
    if (!session?.sessionId || c.req.header("x-rakazo-space-id") !== session.actor.spaceId)
      return denied(c);
    const id = z.string().min(1).max(160);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return denied(c);
    }
    const data = z
      .strictObject({ botId: id, threadId: id, runIds: z.array(id).min(1).max(128) })
      .safeParse(body);
    if (!data.success) return denied(c);
    const { botId, threadId, runIds } = data.data;
    const { spaceId, userId } = session.actor;
    const scope = { spaceId, userId, orgId: org, botId, threadId, channel: "native" as const };
    const db = await pool.connect();
    try {
      await db.query("begin isolation level repeatable read read only");
      await bindScope(db, scope);
      const reads = await threadReadStatuses(db, scope, session.sessionId, [...new Set(runIds)]);
      return reads ? c.json(reads) : denied(c);
    } finally {
      try {
        await db.query("rollback");
      } finally {
        db.release();
      }
    }
  });
  app.get(`${base}/service-previews`, async (c) => {
    c.header("Cache-Control", "private, no-store");
    c.header("Vary", "Cookie, x-rakazo-space-id");
    const session = await sessionOf(c.req.raw);
    if (!session?.sessionId || c.req.header("x-rakazo-space-id") !== session.actor.spaceId)
      return denied(c);
    const { spaceId, userId } = session.actor;
    try {
      const previews = await servicePreviews(pool, org, spaceId, userId, session.sessionId);
      return previews ? c.json(previews) : denied(c);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "42501") return denied(c);
      return c.json({ error: "会话预览暂时不可用" }, 503);
    }
  });
  app.get(`${base}/insights/:section`, handle);
  app.post(`${base}/insights/:section`, bodyLimit({ maxSize: 2048 }), handle);
  app.get(path, handle);
  app.post(
    path,
    (c, next) =>
      bodyLimit({ maxSize: c.req.query("profile") === "1" ? profileLimit : 65536 })(c, next),
    handle,
  );
}
