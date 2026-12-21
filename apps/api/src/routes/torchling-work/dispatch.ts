import type { AgentRuntime, SecretStore } from "@rakazo/adapter-kit";
import {
  resolvedModelRunFields,
  resolveOrganizationModelKey,
  runTorchlingTurn,
} from "@rakazo/adapters";
import { reference } from "@rakazo/adapters/stage-a";
import { deadlineSignal } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { companyChatModel, recordUsage } from "@rakazo/db";
import { append, bindScope, saveContextPin } from "@rakazo/db/stage-a";
import { z } from "zod";
import { bindExecution } from "../../torchling/wave5/collab-blind-seal.js";
import { startRound } from "../../torchling/wave5/collab-config.js";
import { supplements } from "../../torchling/wave5/work-supplements.js";
import { isWave5 } from "./access.js";
import { recheckOrder } from "./creation.js";
import type { RecordWork } from "./delegations.js";
import { delegateFromTool, memberDefinition, oneHopEnabled, roster } from "./delegations.js";
import type { Context } from "./model.js";
import { check, uuid, WorkError } from "./model.js";
import { loadOrder } from "./storage.js";

export type OrderEngine = {
  runtime: AgentRuntime;
  secretStore: SecretStore;
  mcpAllowPrivateEndpoint?: boolean;
};
export const dispatchInput = z.strictObject({
  requestId: uuid,
  expectedRevision: z.int32().positive(),
});

// A grant restored after revocation authorizes a new dispatch only.
export async function executionEpoch(ctx: Context, expected?: string) {
  const { org, spaceId, userId } = ctx;
  const { rows } = await ctx.tx.query<{ epoch: string; kind: string }>(
    `SELECT seq::text AS epoch,kind FROM torchling_governance.a_event
 WHERE org=$1 AND space_id=$2 AND recipient_ref=$3 AND stream_id='access:execution:'||$3
 AND kind IN ('execution-granted','execution-revoked') ORDER BY seq DESC LIMIT 1`,
    [org, spaceId, userId],
  );
  const epoch = rows[0]?.epoch ?? "0";
  check(
    rows[0]?.kind !== "execution-revoked" && (expected === undefined || expected === epoch),
    403,
  );
  return epoch;
}

// Only the creator can send a reviewed, direct assignment to its original team leader.
// Take the order lock for validation, never across provider I/O.
export async function prepareDispatch(
  ctx: Context,
  id: string,
  input: z.infer<typeof dispatchInput>,
  engine: OrderEngine,
  prisma: PrismaClient,
  abort: AbortSignal,
  record: RecordWork,
) {
  const { org, userId, spaceId } = ctx;
  const w = await loadOrder(ctx, id, true);
  check(w.creator_id === userId && !w.thread_id && !w.message_id, 403);
  check(
    w.revision === input.expectedRevision &&
      w.state === "open" &&
      !engine.runtime.describe().capabilities.scripted,
  );
  const { draft, review } = await recheckOrder(ctx, w);
  const botId = draft.leadBotId;
  const {
    rows: [t],
  } = await ctx.tx.query<{ id: string }>(
    `select t.id from public.threads t where t."spaceId"=$1 and t."userId"=$2 and t."botId"=$3 and t."groupId" is null and t."externalConversationId" is null order by t.id limit 1`,
    [spaceId, userId, botId],
  );
  check(t);
  const runId = input.requestId,
    scope = { userId, spaceId, botId },
    rev = String(w.revision);
  const goal = reference(id, rev, draft.objective),
    criteria = reference(id, String(w.criteria_version), draft.criteria),
    source = reference(id, rev, draft);
  const enabled = oneHopEnabled();
  const round = isWave5(ctx) ? await startRound(ctx, id, runId) : null;
  if (round) check(enabled, 403);
  if (isWave5(ctx)) await bindExecution(ctx, botId);
  const additions = isWave5(ctx) ? await supplements(ctx, id) : [];
  const prompt = [
    draft.title,
    draft.objective,
    draft.scope,
    draft.deliverable,
    draft.criteria,
    ...additions.map((s) =>
      JSON.stringify({ supplementVersion: s.supplementVersion, diffSummary: s.diffSummary }),
    ),
    ...(round
      ? [
          JSON.stringify({
            mechanism: round.mechanism,
            slots: round.roles_json.map((s) => ({
              ...s,
              partKey: `r${round.round_no}__${s.slotKey}`,
            })),
          }),
        ]
      : []),
    JSON.stringify({ 已指定验收人: w.reviewer_name, 验收权限: "只读，由指定验收人签收" }),
    ...(enabled ? [await roster(ctx, botId, source)] : []),
  ].join("\n");
  const eventScope = { ...scope, orgId: org, threadId: t.id, channel: "workflow" as const };
  await bindScope(ctx.tx, eventScope);
  const epoch = await executionEpoch(ctx);
  const reauthorize = () =>
    record(async (next) => {
      await bindScope(next.tx, eventScope);
      await executionEpoch(next, epoch);
      if (isWave5(next)) {
        const current = await loadOrder(next, id, true);
        check(current.revision === w.revision);
        await recheckOrder(next, current);
        await bindExecution(next, botId);
      }
    });
  await append(ctx.tx, eventScope, id, runId, "dispatch-started", source);
  let charge: string | null = null;
  const run = async () => {
    const deps = { ...engine, prisma };
    const model = await companyChatModel(prisma, org, scope);
    check(model, 403);
    const config = await resolveOrganizationModelKey(
      deps,
      scope,
      "organization:" + model.id,
      model.provider,
      model.modelId,
    );
    const signal = deadlineSignal(60000, abort);
    let text = "",
      done = false;
    for await (const event of runTorchlingTurn(
      deps,
      {
        ...scope,
        taskId: id,
        messageRef: w.confirm_id,
        directModel: true,
        order: {
          delegation: {
            ancestors: [botId],
            maxHops: 1,
            dispatchId: runId,
            stepId: runId,
            usage: (cost) => {
              charge = cost;
            },
            delegateTool: enabled
              ? async (_name, args, call) => {
                  await reauthorize();
                  return delegateFromTool(
                    args,
                    call,
                    w,
                    runId,
                    { engine, prisma, record, id, signal },
                    source,
                    draft,
                  );
                }
              : undefined,
            skillRead: async (call, skill) =>
              record(async (next) => {
                await bindScope(next.tx, eventScope);
                await append(next.tx, eventScope, id, call, "work-skill-read", skill, runId);
              }),
          },
          goal,
          criteria,
          review: review.decisionRef,
          constraints: review.constraints,
          async pin(context, personality) {
            await prisma.$transaction(async (tx) => {
              await tx.$queryRaw`SELECT set_config('app.org_id',${org},true),set_config('app.user_id',${userId},true),set_config('app.space_id',${spaceId},true),set_config('app.rls_bypass','off',true)`;
              await saveContextPin(tx, context, source, personality, async () => {
                const rows = await tx.$queryRaw<
                  unknown[]
                >`SELECT 1 FROM torchling_governance.work_orders w
 JOIN torchling_governance.work_assignments a ON a.org=w.org AND a.work_id=w.id AND a.bot_id=w.lead_bot_id AND a.granted_by=w.creator_id AND a.space_id=w.space_id
 JOIN torchling_governance.ai_organizations o ON a.ai_org_id=o.id AND o.org=a.org AND o.owner_id=a.granted_by AND o.leader=a.bot_id AND o.revision=a.leader_revision AND o.space_id=a.space_id
 JOIN torchling_governance.a_event e ON e.org=w.org AND e.space_id=w.space_id AND e.actor=w.creator_id AND e.stream_id=w.confirm_id::text AND e.kind='review-confirmed'
 WHERE w.org=${org} AND w.id=${id}::uuid AND w.space_id=${spaceId} AND w.creator_id=${userId} AND w.lead_bot_id=${botId} AND w.state='open'
 AND w.revision=${w.revision} AND w.preview_digest=${w.preview_digest} AND e.digest=${review.decisionRef.digest}
 AND NOT EXISTS(SELECT FROM torchling_governance.a_context_pin p WHERE p.org=w.org AND p.space_id=w.space_id AND p.dispatch_id=${runId})
 FOR SHARE OF w,o`;
                return rows.length === 1 && context.permission.allowed && !signal.aborted;
              });
            });
          },
        },
      },
      {
        runId,
        threadId: t.id,
        botId,
        history: [],
        tools: enabled ? [memberDefinition] : [],
        instructions: "",
        prompt,
        model: {
          ...resolvedModelRunFields(config),
          id: model.modelId,
          provider: model.provider,
        },
        onUsage: async (usage) => {
          await recordUsage(prisma, usage, { ...scope, runId });
        },
      },
      prompt,
      { signal },
    )) {
      signal.throwIfAborted();
      if (event.type === "text") text += event.text;
      if (event.type === "done") {
        text = event.text || text;
        done = true;
      }
      check(text.length <= 4000);
    }
    check(done && text.trim());
    return { workId: id, dispatchId: runId, revision: w.revision, summary: text };
  };
  return async () => {
    let result: Awaited<ReturnType<typeof run>> | undefined;
    try {
      const completed = await run();
      await reauthorize();
      result = completed;
      return result;
    } catch (error) {
      if (!(error instanceof WorkError) && !abort.aborted) await reauthorize();
      if (enabled && !abort.aborted) {
        const current = await record((next) => loadOrder(next, id, false));
        if (current.revision !== w.revision || current.state !== "open")
          throw new WorkError(409, false, "stale");
      }
      throw error;
    } finally {
      const receipt = result;
      await record(async (next) => {
        await bindScope(next.tx, eventScope);
        await append(
          next.tx,
          eventScope,
          id,
          runId,
          receipt ? "dispatch-completed" : "dispatch-failed",
          receipt ? reference(id, rev, receipt.summary) : source,
          receipt ? charge : null,
        );
      });
    }
  };
}
