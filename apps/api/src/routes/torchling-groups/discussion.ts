import type { AgentRunRequest, AgentRuntime, SecretStore } from "@rakazo/adapter-kit";
import { resolveOrganizationModelKey } from "@rakazo/adapters";
import type { Pool, PrismaClient } from "@rakazo/db";
import { recordUsage, runAsTenant } from "@rakazo/db";
import { bodyCodec } from "./codec.js";
import type { Context, Group, Identity } from "./model.js";
import { check, GroupError, manager, requireManagementOpen } from "./model.js";
import { bots, bump, lockGroup, member } from "./store.js";

export type DiscussionRuntime = {
  runtime: AgentRuntime;
  secretStore: SecretStore;
  mcpAllowPrivateEndpoint?: boolean;
};
type Job = Identity & { group: string; message: string; participant: string; version: string };
type Transaction = <T>(who: Identity, op: (ctx: Context) => Promise<T>) => Promise<T>;

export async function setPause(ctx: Context, g: Group, paused: boolean) {
  const me = await member(ctx, g);
  requireManagementOpen(g);
  check(manager(me.role) || g.space_manager, 403);
  await ctx.tx.query(
    `INSERT INTO torchling_discussion.switches AS s(org,space_id,group_id,paused_by,paused_at,pause_version)
    VALUES ($1,$2,$3,CASE WHEN $5 THEN $4::text END,CASE WHEN $5 THEN clock_timestamp() END,1)
    ON CONFLICT (org,space_id,group_id) DO UPDATE SET paused_by=excluded.paused_by, paused_at=excluded.paused_at,
    pause_version=s.pause_version+1 WHERE (s.paused_at IS NOT NULL)<>$5`,
    [ctx.org, ctx.spaceId, g.group_id, ctx.userId, paused],
  );
  await bump(ctx, g);
  return { paused };
}

export async function enqueue(ctx: Context, g: Group, message: string, participants: string[]) {
  if (!participants.length) return;
  check(!g.bots_paused, 403);
  check(participants.length <= 3, 400);
  const { org, spaceId, userId } = ctx;
  const version = g.pause_version ?? "0";
  const rows = await ctx.tx.query<{ pid: string }>(
    `INSERT INTO torchling_discussion.replies
    (org,space_id,group_id,source_message_id,bot_participant_id,pause_version)
    SELECT $1,$2,$3,$4,b.participant_id,$5 FROM torchling_governance.group_bots($1,$2,$3) b
    JOIN torchling_governance.group_readable_messages m ON m.group_id=$3 AND m.message_id=$4 AND m.author_id=$6
    WHERE b.participant_id=ANY($7::uuid[]) AND NOT EXISTS (SELECT FROM torchling_discussion.switches sw WHERE sw.group_id=$3 AND (sw.paused_at IS NOT NULL OR sw.pause_version<>$5)) ON CONFLICT DO NOTHING RETURNING bot_participant_id AS pid`,
    [org, spaceId, g.group_id, message, version, userId, participants],
  );
  check(rows.rowCount === participants.length, 403);
  for (const { pid } of rows.rows)
    ctx.schedule?.({ org, spaceId, userId, group: g.group_id, message, participant: pid, version });
}

async function verify(ctx: Context, j: Job, answer?: string) {
  const g = await lockGroup(ctx, j.group, true);
  const sender = await member(ctx, g);
  check(!g.management_frozen && !g.bots_paused && g.pause_version === j.version, 403);
  const b = (await bots(ctx, g)).find((b) => b.participant_id === j.participant);
  check(b, 403);
  const source = (
    await ctx.tx.query<{ body: string }>(
      `SELECT m.body FROM torchling_governance.group_readable_messages m
 JOIN torchling_governance.group_mentions mention ON mention.message_id=m.message_id
 JOIN torchling_governance.group_participants p ON p.participant_id=m.author_period AND p.kind='human'
 WHERE m.group_id=$1 AND m.message_id=$2 AND mention.participant_id=$3 AND m.author_period=$4 AND m.author_id=$5`,
      [j.group, j.message, j.participant, sender.participant_id, ctx.userId],
    )
  ).rows[0];
  check(source, 403);
  const codec = bodyCodec(ctx, g, j.message + "/" + j.participant);
  const sealed = answer ? await codec.seal(answer) : null;
  const updated = await ctx.tx.query(
    `UPDATE torchling_discussion.replies r SET state=$6,body=$7,
 answered_at=CASE WHEN $7::text IS NOT NULL THEN clock_timestamp() END
 WHERE group_id=$1 AND source_message_id=$2 AND bot_participant_id=$3 AND pause_version=$4 AND state=$5
 AND r.created_at > clock_timestamp()-interval '1 minute'
 AND NOT EXISTS (SELECT FROM torchling_discussion.switches sw WHERE sw.group_id=r.group_id AND (sw.paused_at IS NOT NULL OR sw.pause_version<>r.pause_version))
 AND EXISTS (SELECT FROM torchling_governance.group_bots(r.org,r.space_id,r.group_id) b WHERE b.participant_id=r.bot_participant_id)
 AND EXISTS (SELECT FROM torchling_governance.group_readable_messages m WHERE m.message_id=r.source_message_id)`,
    [
      j.group,
      j.message,
      j.participant,
      j.version,
      answer ? "running" : "queued",
      answer ? "done" : "running",
      sealed,
    ],
  );
  check(updated.rowCount === 1, 403);
  return { bot: b, prompt: answer ? "" : await bodyCodec(ctx, g, j.message).open(source.body) };
}

async function generate(
  pool: Pool,
  prisma: PrismaClient,
  deps: DiscussionRuntime,
  j: Job,
  input: Awaited<ReturnType<typeof verify>>,
) {
  const { userId, spaceId } = j;
  const { runtime } = deps;
  const runId = `discussion:${j.message}:${j.participant}`;
  let model: AgentRunRequest["model"] = { provider: "scripted", id: "scripted" };
  if (!runtime.describe().capabilities.scripted) {
    const row = (
      await pool.query(
        `SELECT id,provider,"modelId" FROM torchling_governance.platform_reply_models WHERE "organizationId"=$1 AND position=0`,
        [j.org],
      )
    ).rows[0];
    check(row, 403);
    const key = await resolveOrganizationModelKey(
      { prisma, ...deps },
      { userId, spaceId },
      "organization:" + row.id,
      row.provider,
      row.modelId,
    );
    model = {
      provider: row.provider,
      id: row.modelId,
      apiKey: key.apiKey,
      baseUrl: key.baseUrl,
      headers: key.headers,
      apiProtocol: key.apiProtocol,
      allowPrivateEndpoint: key.allowPrivateEndpoint,
      connectionId: key.connectionId,
      billing: "organization",
    };
  }
  // Only the source text, public display name and this group's model. No persona, memory or tools.
  const request: AgentRunRequest = {
    runId,
    threadId: runId,
    botId: input.bot.id,
    model,
    tools: [],
    history: [],
    instructions: `你是群内的 ${input.bot.name}。只就本条消息简短讨论，不执行任务，不访问文档，不引用其他会话。正式立项请提示使用消息转任务。`,
    prompt: input.prompt,
    onUsage: async (usage) => {
      await recordUsage(prisma, usage, { userId, spaceId, botId: input.bot.id, runId });
    },
  };
  const signal = AbortSignal.timeout(30000);
  let text = "",
    done = false;
  for await (const event of runtime.run(request, { signal })) {
    signal.throwIfAborted();
    if (event.type === "tool" || event.type === "ask" || event.type === "takeover")
      throw new Error("Unsupported discussion action");
    if (event.type === "usage" && !event.accounted) await request.onUsage?.(event);
    if (event.type === "text") text += event.text;
    if (event.type === "done") {
      text = event.text || text;
      done = true;
    }
  }
  check(done && text.trim());
  return text.trim().slice(0, 8000);
}

export function dispatcher(
  pool: Pool,
  prisma: PrismaClient,
  deps: DiscussionRuntime | undefined,
  transaction: Transaction,
) {
  const queue: Job[] = [];
  let active = 0;
  async function execute(job: Job) {
    const who = { org: job.org, userId: job.userId, spaceId: job.spaceId };
    try {
      check(deps, 403);
      const input = await transaction(who, (ctx) => verify(ctx, job));
      const answer = await generate(pool, prisma, deps, job, input);
      await transaction(who, (ctx) => verify(ctx, job, answer));
    } catch (error) {
      // Permission changes can also deny the tombstone. Never retain the generated text.
      await transaction(who, async (ctx) => {
        await ctx.tx.query(
          `UPDATE torchling_discussion.replies SET state=$4
 WHERE group_id=$1 AND source_message_id=$2 AND bot_participant_id=$3 AND state IN ('queued','running')`,
          [
            job.group,
            job.message,
            job.participant,
            error instanceof GroupError ? "discarded" : "failed",
          ],
        );
      }).catch(() => undefined);
    }
  }
  function drain() {
    while (active < 4 && queue.length) {
      const job = queue.shift()!;
      active++;
      void runAsTenant({ userId: job.userId, spaceId: job.spaceId }, () => execute(job)).finally(
        () => {
          active--;
          drain();
        },
      );
    }
  }
  return (jobs: Job[]) => {
    queue.push(...jobs);
    drain();
  };
}
export type DiscussionJob = Job;
