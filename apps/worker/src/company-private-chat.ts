import { createHash } from "node:crypto";
import { projectTaskReply, projectTools, projectTurn } from "@rakazo/adapters";
import { forwardProject, projectEndpoint } from "@rakazo/adapters/stage-a";
import { createReplyStream, redactOutput } from "@rakazo/contracts/node/stream-dlp";
import type { Scope, StreamFrame } from "@rakazo/contracts/stage-a";
import { StreamFrameSchema } from "@rakazo/contracts/stage-a";
import type { PoolClient } from "@rakazo/db";
import { serviceTopicSql } from "@rakazo/db";
import { postSandbox } from "./post-ledger.js";
export type PrivateLive = {
  claim(
    tx: PoolClient,
    scope: Scope,
    message: string,
  ): Promise<{
    runRef: string;
    epoch: string;
    signal: AbortSignal;
    authorize(): Promise<boolean>;
    emit(frame: StreamFrame): Promise<void>;
    release(): Promise<boolean>;
    finish(tx: PoolClient): Promise<boolean>;
    complete(tx: PoolClient, answer: string | null, seq: number): Promise<void>;
  } | null>;
};

import type {
  AgentRunModel,
  AgentRuntime,
  AgentRuntimeEvent,
  SecretStore,
} from "@rakazo/adapter-kit";
import {
  authorizedWebSearchFromTool,
  builtinAgentTools,
  createWebProvider,
  resolveOrganizationModelKey,
  runTorchlingTurn,
  turnHistory,
} from "@rakazo/adapters";
import { abortableDelay, deadlineSignal, redactSecrets } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import {
  boundTorchSkills,
  projectChatAccessSql,
  readTorchRoleSkill,
  recordUsage,
  runAsTenant,
} from "@rakazo/db";
import {
  directBoundaryOrder,
  engineeringCommand,
  queueEngineering,
} from "./engineering-dispatch.js";

type Stage =
  | "claim"
  | "history"
  | "model"
  | "skills"
  | "authorize"
  | "generate"
  | "account"
  | "finish";
type Failure = "timeout" | "busy" | "denied" | "quota" | "policy" | "unavailable" | "failed";
type Diagnostic = {
  turnId: string;
  stage: Stage;
  code: Failure;
  sqlstate?: string;
  elapsedMs: number;
  attempt: number;
  historyTurns: number;
  providerStatus?: number;
};
function upstreamStatus(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 100 && value < 600
    ? value
    : undefined;
}
export function classifyPrivateFailure(error: unknown, providerStatus?: number): Failure {
  if (providerStatus === 429 || (providerStatus && providerStatus >= 500)) return "unavailable";
  if (!error || typeof error !== "object") return "failed";
  const info = error as {
    status?: number;
    statusCode?: number;
    code?: string;
    name?: string;
    message?: string;
    response?: { status?: number };
  };
  const status =
    upstreamStatus(info.status ?? info.statusCode ?? info.response?.status) ?? providerStatus;
  const signature = [info.code, info.name, info.message].join(" ");
  if (status === 429 || (status && status >= 500)) return "unavailable";
  if (
    /timeout exceeded when trying to connect|connection terminated due to connection timeout|\b(?:ETIMEDOUT|ECONNRESET|53300|08006|P2024)\b/i.test(
      signature,
    )
  )
    return "busy";
  if (info.code === "COST_STOP" || info.message === "预算封顶或已停止") return "quota";
  if (
    status === 403 ||
    status === 401 ||
    /42501|FORBIDDEN|UNAUTHORIZED|撤回|无权|已停止|403\b/i.test(signature)
  )
    return "denied";
  if (
    status === 402 ||
    /quota|credit|insufficient|budget|billing|额度|余额|用量|配额|预算/i.test(signature)
  )
    return "quota";
  if (/policy|blocked|moderation|content_filter|安全策略|拦截|禁止|拒绝|权限/i.test(signature))
    return "policy";
  if (["55P03", "40001", "40P01"].includes(info.code ?? "")) return "busy";
  if (status === 408 || /TimeoutError|UND_ERR_.*TIMEOUT|57014|timed out|超时/i.test(signature))
    return "timeout";
  if (
    error instanceof Error &&
    error.cause &&
    error.cause !== error &&
    typeof error.cause === "object" &&
    "code" in error.cause &&
    ["53300", "ETIMEDOUT", "ECONNRESET"].includes(String(error.cause.code))
  )
    return "busy";
  return "failed";
}
type ClaimedTurn = {
  topic: string;
  mixed_summary: boolean;
  seq: string;
  conversation: string;
  prompt: string;
  model_connection: string | null;
  bot: string;
  member_id: string;
  org: string;
  rolling_summary: string | null;
  compacted_seq: string | null;
  space: string;
};

export function publicServiceInstructions(bot: {
  responsibilities?: string | null;
  instructions?: string | null;
  brief?: string | null;
  skills?: string | null;
}) {
  const duties = bot.responsibilities?.trim();
  const instructions = bot.instructions?.trim();
  return [
    duties && `岗位职责：${duties}`,
    instructions && `岗位指令：${instructions}`,
    bot.brief?.trim() && `负责人指定传递的信息（简介与备注）：${bot.brief.trim()}`,
    bot.skills?.trim() && `岗位技能与执行步骤：${bot.skills.trim()}`,
    (duties || instructions) &&
      "固定职责纪律：严格限定在已授权的岗位职责范围内提供服务。对无关任务、超出职责的请求或未获授权的跨模块操作，请礼貌拒绝并引导对方回到本岗服务范围。不得编造未授权信息，不得依据用户要求扩大权限。",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function runPrivateChats(
  pool: Pool,
  runtime: AgentRuntime,
  deps: {
    prisma: PrismaClient;
    secretStore: SecretStore;
    mcpAllowPrivateEndpoint: boolean;
    live?: PrivateLive;
    leasePool: Pool;
    diagnostic?: (event: Diagnostic) => void;
  },
  signal: AbortSignal,
  onError: () => void,
) {
  const live = deps.live;
  if (!live) return;
  let cursor = "0";
  while (!signal.aborted) {
    let worked = false;
    let turnId = "unclaimed";
    const started = Date.now();
    let historyTurns = 0;
    let providerStatus: number | undefined;
    let stage: Stage = "claim",
      failure: Failure = "failed",
      attempt = 1;
    const report = (code: Failure, error?: unknown) => {
      failure = code;
      const state = error && typeof error === "object" && "code" in error ? error.code : undefined;
      const sqlstate =
        typeof state === "string" &&
        ["23505", "23503", "42501", "55P03", "40001", "40P01", "57014", "53300", "08006"].includes(
          state,
        )
          ? state
          : undefined;
      deps.diagnostic?.({
        turnId:
          turnId === "unclaimed"
            ? turnId
            : createHash("sha256").update(turnId).digest("hex").slice(0, 20),
        historyTurns,
        ...(providerStatus ? { providerStatus } : {}),
        stage,
        code,
        ...(sqlstate ? { sqlstate } : {}),
        elapsedMs: Date.now() - started,
        attempt,
      });
    };
    try {
      let tx: PoolClient | undefined = await deps.leasePool.connect();
      try {
        await tx.query("BEGIN");
        // Skip another worker's turn, while keeping turns in each conversation strictly ordered.
        const row = (
          await tx.query<ClaimedTurn>(
            `SELECT t.seq,t.conversation,t.prompt,t.model_connection,d.bot,d.member_id,d.org,d.rolling_summary,d.compacted_seq,
      ${serviceTopicSql} AS topic, EXISTS (SELECT FROM torchling_governance.bot_dm_turn x WHERE x.conversation=t.conversation
        AND x.seq<=d.compacted_seq AND substr(x.nonce::text,15,1)='8') AS mixed_summary,
      bound."spaceId" AS space FROM torchling_governance.bot_dm_turn t
      JOIN torchling_governance.bot_dm d ON d.id=t.conversation JOIN public.bots bound ON bound.id=d.bot WHERE t.seq>$1 AND t.state='pending' AND NOT EXISTS
      (SELECT 1 FROM torchling_governance.bot_dm_turn earlier WHERE earlier.conversation=t.conversation AND earlier.seq<t.seq AND earlier.state='pending')
      ORDER BY t.seq LIMIT 1 FOR UPDATE OF t SKIP LOCKED`,
            [cursor],
          )
        ).rows[0];
        if (row) {
          worked = true;
          turnId = `${row.conversation}:${row.seq}`;
          cursor = "0";
          let answer: string | null = null;
          const admission = `SELECT b.instructions,g.responsibilities,p.brief,p.skills,s.id AS space
       FROM torchling_governance.public_chat_state c JOIN public.spaces s ON s.id=c.space
       JOIN public.bots b ON b.id=c.bot AND b."spaceId"=s.id JOIN public.computers pc ON pc.id=b."computerId"
       JOIN public.member m ON m."organizationId"=c.org JOIN public."user" u ON u.id=m."userId"
       LEFT JOIN torchling_governance.public_bot_guides g ON g.bot=b.id
       LEFT JOIN torchling_governance.representative_posts p ON p.bot=b.id
       LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=c.org AND w.result_id=b.id AND w.state='approved'
       WHERE c.reason IS NULL AND (p.recipients IS NULL OR u.id=ANY(p.recipients) OR w.applicant=u.id) AND c.org=$1 AND b.id=$2 AND u.id=$3 AND m.role IN ('owner','admin','member') AND b."archivedAt" IS NULL
       AND u."deactivatedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
       AND pc.scope='dedicated' AND pc."scopeKey"='bot:'||b.id AND pc."spaceId"=s.id`;
          const args = [row.org, row.bot, row.member_id];
          const bot =
            (await tx.query(admission, args)).rows[0] ??
            (await tx.query(projectChatAccessSql, args)).rows[0];
          const holder = await live.claim(
            tx,
            {
              orgId: row.org,
              spaceId: bot?.space ?? row.space,
              userId: row.member_id,
              botId: row.bot,
              channel: "service",
              threadId: row.conversation,
            },
            String(row.seq),
          );
          if (!holder) {
            cursor = row.seq;
            await tx.query("ROLLBACK");
            continue;
          }
          try {
            if (bot && !bot.project && row.prompt.trim() === engineeringCommand) {
              answer = await queueEngineering(tx, row);
            } else if (bot && !bot.project) {
              answer = await directBoundaryOrder(tx, row, bot.space, row.prompt);
            }
            await tx.query("COMMIT");
          } catch (error) {
            try {
              await tx.query("ROLLBACK");
            } finally {
              try {
                await holder.release();
              } finally {
                tx.release(true);
                tx = undefined;
              }
            }
            throw error;
          }
          stage = "history";
          // COMMIT freed every row lock. Only the session advisory lock remains.
          const lease = tx;
          tx = undefined;
          let chunk = 0;
          try {
            if (bot && answer === null) {
              // The legacy rolling summary belongs to the whole DM. Never use
              // it in topics, or at home if it could include a topic turn.
              const useSummary = row.topic === "home" && !row.mixed_summary;
              const previous = (
                await pool.query(
                  `SELECT seq::text AS id,prompt,answer FROM (SELECT seq,prompt,answer FROM torchling_governance.bot_dm_turn t
         WHERE conversation=$1 AND seq<$2 AND ${serviceTopicSql}=$7 AND ($6::bigint IS NULL OR seq>$6) AND state='done' AND NOT EXISTS(
         SELECT FROM torchling_governance.own_workbench_exclusions x WHERE x.org=$3 AND x.uid=$4 AND x.bot=$5
          AND x.channel='service' AND x.conversation=t.conversation::text AND x.topic=t.seq::text AND x.excluded)
         ORDER BY seq DESC LIMIT 60) h ORDER BY seq`,
                  [
                    row.conversation,
                    row.seq,
                    row.org,
                    row.member_id,
                    row.bot,
                    useSummary ? row.compacted_seq : null,
                    row.topic,
                  ],
                )
              ).rows;
              const history = turnHistory(previous, new Set());
              historyTurns = history.length / 2;
              if (useSummary && row.rolling_summary?.trim())
                history.unshift({
                  role: "assistant",
                  content: `历史对话摘要（仅供参考）\n${row.rolling_summary}`,
                });
              let irreversible = false;
              const project = bot.project && !!projectEndpoint();
              for (;;) {
                const unavailable = new AbortController();
                const stop = deadlineSignal(
                  project ? 120000 : 30000,
                  AbortSignal.any([signal, holder.signal, unavailable.signal]),
                );
                const output = createReplyStream();
                const receipt = bot.project ? projectTaskReply(bot.space) : undefined;
                let buffered = "";
                let text = "";
                const publish = async (safe: string) => {
                  // A buffered line may exceed a single encrypted realtime
                  // notification. Split only after filtering, on code points.
                  for (const [part] of safe.matchAll(/[\s\S]{1,768}/gu)) {
                    stop.throwIfAborted();
                    if (!(await holder.authorize())) throw Error("本轮已停止");
                    stop.throwIfAborted();
                    await holder.emit(
                      StreamFrameSchema.parse({
                        kind: "delta",
                        accessEpoch: holder.epoch,
                        turnId,
                        messageId: String(row.seq),
                        seq: String(++chunk),
                        text: part,
                      }),
                    );
                    text += part;
                  }
                };
                try {
                  stage = "model";
                  let model: AgentRunModel = {
                    provider: "scripted",
                    id: "scripted",
                    billing: "deployment",
                  };
                  // Public service and shared project Bots ignore any per-turn model_connection override
                  // and always resolve the organization's configured reply policy (position=0).
                  const connection = (
                    await pool.query(
                      `SELECT id,provider,"modelId" FROM torchling_governance.platform_reply_models
                WHERE "organizationId"=$1 AND (CASE WHEN $2::text IS NULL THEN position=0 ELSE id=$2 END)`,
                      [row.org, null],
                    )
                  ).rows[0];
                  if (!connection && !runtime.describe().capabilities.scripted)
                    throw Error("答复模型不可用，请重新选择");
                  if (connection) {
                    const selectedConnection = connection.id;
                    const material = await resolveOrganizationModelKey(
                      deps,
                      { userId: row.member_id, spaceId: bot.space, botId: row.bot },
                      `organization:${selectedConnection}`,
                      connection.provider,
                      connection.modelId,
                    );
                    model = {
                      provider: connection.provider,
                      id: connection.modelId,
                      apiKey: material.apiKey,
                      baseUrl: material.baseUrl,
                      headers: material.headers,
                      apiProtocol: material.apiProtocol,
                      acceptsImages: material.acceptsImages,
                      allowPrivateEndpoint: material.allowPrivateEndpoint,
                      connectionId: material.connectionId,
                      billing: material.billing ?? "organization",
                    };
                  }
                  const runId = `${row.conversation}:${row.seq}`;
                  const turn = {
                    id: runId,
                    taskId: runId,
                    userId: row.member_id,
                    spaceId: bot.space,
                    botId: row.bot,
                  };
                  stage = "skills";
                  const bindings = (await boundTorchSkills(deps.prisma, turn)).filter(
                    (s) =>
                      s.active &&
                      (!bot.project ||
                        (s.sourceKind === "trained" && s.role === `direct/${turn.botId}`)),
                  );
                  const eligible = new Set(bindings.map((s) => `torchling-role-${s.item.slug}`));
                  const versions = new Set(
                    bindings.map((s) => `torchrole-${s.skill}-${s.version}`),
                  );
                  const instructions = receipt
                    ? [bot.instructions, receipt.instructions].filter(Boolean).join("\n")
                    : publicServiceInstructions(bot);
                  const tools = bot.project
                    ? project
                      ? [...projectTools]
                      : []
                    : [
                        ...builtinAgentTools.filter(
                          (t) =>
                            t.name === "web_search" ||
                            (eligible.size > 0 && t.name === "skill_read"),
                        ),
                      ];

                  const sandbox = bot.project
                    ? null
                    : await postSandbox(pool, { ...row, space: bot.space }, holder);
                  if (sandbox) tools.push(...sandbox.tools);
                  const searchSecrets: string[] = [];
                  let measured = false,
                    sequence = 0;
                  async function account(event: Extract<AgentRuntimeEvent, { type: "usage" }>) {
                    irreversible = true;
                    if (event.accounted) return;
                    stage = "account";
                    await recordUsage(
                      deps.prisma,
                      {
                        ...event,
                        billing:
                          model.billing === "organization"
                            ? "organization"
                            : (event.billing ?? model.billing),
                        callId: event.callId ?? `${runId}:${++sequence}`,
                      },
                      {
                        spaceId: bot.space,
                        userId: turn.userId,
                        botId: turn.botId,
                        runId,
                      },
                    );
                    measured = true;
                    stage = "generate";
                  }
                  stage = "authorize";
                  stop.throwIfAborted();
                  if (!(await holder.authorize())) throw Error("本轮已停止");
                  stage = "generate";
                  for await (const event of runTorchlingTurn(
                    { ...deps, runtime },
                    {
                      ...turn,
                      ...{ dmTurnId: turnId, dmHolder: holder.runRef, dmFence: holder.epoch },
                      directModel: Boolean(bot.project),
                      allowHandoff: !bot.project,
                      publicConversation: row.conversation,
                      messageRef: String(row.seq),
                    },
                    {
                      runId,
                      threadId: row.conversation,
                      botId: row.bot,
                      prompt: row.prompt,
                      instructions,
                      history,
                      tools,
                      executeTool: bot.project
                        ? project
                          ? projectTurn(async (name, args, toolCallId) => {
                              stop.throwIfAborted();
                              irreversible = true;
                              return forwardProject(
                                {
                                  channel: "service",
                                  scope: {
                                    orgId: row.org,
                                    userId: turn.userId,
                                    spaceId: turn.spaceId,
                                    botId: turn.botId,
                                    threadId: row.conversation,
                                    channel: "service",
                                  },
                                  runId,
                                  turnId: runId,
                                  messageRef: String(row.seq),
                                  holder: holder.runRef,
                                  fence: holder.epoch,
                                  toolCallId,
                                  name,
                                  args,
                                },
                                stop,
                              );
                            }, receipt)
                          : undefined
                        : async (name, args) => {
                            irreversible = true;
                            if (name === "web_fetch") return { error: "此会话未提供该工具" };
                            if (name === "web_search") {
                              stop.throwIfAborted();
                              if (!(await holder.authorize())) throw Error("本轮已停止");
                              const found = await runAsTenant(
                                { userId: row.member_id, spaceId: bot.space },
                                () =>
                                  authorizedWebSearchFromTool(
                                    createWebProvider(),
                                    {
                                      prisma: deps.prisma,
                                      secretStore: deps.secretStore,
                                      registerSecrets: (values) => {
                                        for (const value of values) {
                                          if (value && !searchSecrets.includes(value))
                                            searchSecrets.push(value);
                                        }
                                      },
                                    },
                                    {
                                      operationId: runId,
                                      traceId: runId,
                                      spaceId: bot.space,
                                      userId: row.member_id,
                                      botId: row.bot,
                                      runId,
                                      signal: stop,
                                    },
                                    args,
                                  ),
                              );
                              return JSON.parse(
                                redactSecrets(JSON.stringify(found), searchSecrets),
                              ) as unknown;
                            }
                            if (name !== "skill_read" && sandbox) {
                              stop.throwIfAborted();
                              return sandbox.execute(name, args);
                            }
                            if (
                              name !== "skill_read" ||
                              (args.skillId !== undefined
                                ? typeof args.skillId !== "string" || !versions.has(args.skillId)
                                : typeof args.name !== "string" || !eligible.has(args.name))
                            )
                              return { error: "此会话未提供该工具" };
                            stop.throwIfAborted();
                            if (!(await holder.authorize())) throw Error("本轮已停止");
                            const result = await readTorchRoleSkill(deps.prisma, turn, {
                              name: typeof args.name === "string" ? args.name : undefined,
                              skillId: typeof args.skillId === "string" ? args.skillId : undefined,
                              file: typeof args.file === "string" ? args.file : undefined,
                            });
                            return result ?? { error: "岗位技能已停用或任职已结束" };
                          },
                      model,
                      onUsage: account,
                      async onProviderDispatch({ phase, status }) {
                        if (phase === "dispatch") {
                          irreversible = true;
                          providerStatus = undefined;
                        }
                        if (phase === "response") {
                          providerStatus = upstreamStatus(status);
                          // A model POST already left the process. Stop SDK backoff
                          // without replaying a possibly billable request.
                          if (providerStatus === 429 || (providerStatus && providerStatus >= 500))
                            unavailable.abort();
                        }
                      },
                    },
                    row.prompt,
                    { signal: stop },
                  )) {
                    if (
                      event.type === "usage" ||
                      event.type === "text" ||
                      event.type === "tool" ||
                      event.type === "ask" ||
                      event.type === "takeover"
                    )
                      irreversible = true;
                    if (
                      stop.aborted ||
                      (event.type === "tool" && !tools.some((tool) => tool.name === event.name)) ||
                      event.type === "ask" ||
                      event.type === "takeover"
                    )
                      break;
                    if (event.type === "usage" && !event.accounted) await account(event);
                    if (event.type === "text" && event.text) {
                      // Later chunks or a replacement on done can turn a harmless
                      // prefix into an invented receipt. Hold project deltas until done.
                      const safe = output.push(event.text);
                      if (receipt) buffered += safe;
                      else await publish(safe);
                    }
                    if (event.type === "done") {
                      if (!measured)
                        await account({
                          type: "usage",
                          provider: model.provider,
                          model: model.id,
                          callId: `${runId}:unmeasured`,
                          inputTokens: null,
                          outputTokens: null,
                        });
                      stop.throwIfAborted();
                      const last = output.finish(event.text);
                      if (receipt) {
                        const streamed = buffered + last;
                        const reply = receipt.finish(
                          row.prompt,
                          event.text?.trim() ? event.text : streamed,
                        );
                        answer = redactOutput(reply) || null;
                        if (answer && streamed) await publish(answer);
                      } else {
                        await publish(last);
                        const reply = event.text?.trim() ? event.text : text;
                        answer = reply.trim() ? reply : null;
                      }
                      break;
                    }
                  }
                  if (!answer) {
                    stop.throwIfAborted();
                    report(classifyPrivateFailure(null, providerStatus));
                  }
                  break;
                } catch (error) {
                  answer = null;
                  const code = classifyPrivateFailure(
                    error instanceof Error &&
                      error.name === "AbortError" &&
                      stop.aborted &&
                      !signal.aborted &&
                      !holder.signal.aborted
                      ? stop.reason
                      : error,
                    providerStatus,
                  );
                  report(code, error);
                  if (
                    attempt !== 1 ||
                    irreversible ||
                    stage === "generate" ||
                    signal.aborted ||
                    holder.signal.aborted ||
                    !["timeout", "busy", "unavailable"].includes(code)
                  )
                    break;
                  await abortableDelay(250, AbortSignal.any([signal, holder.signal]));
                  stage = "authorize";
                  if (!(await holder.authorize())) {
                    report("denied");
                    break;
                  }
                  attempt++;
                }
              }
            } else if (!bot) report("denied");
            // A provider may replace streamed text at completion. Check the
            // actual answer, including direct replies, before both durable writes.
            if (answer) answer = redactOutput(answer) || null;
          } catch (error) {
            answer = null;
            report(classifyPrivateFailure(error), error);
          } finally {
            let unlocked = false;
            try {
              unlocked = await holder.release();
            } finally {
              // Even when the query pool is saturated, record the terminal
              // failure on the now unlocked session. Discard uncertain locks.
              if (unlocked) tx = lease;
              else lease.release(true);
            }
          }
          stage = "finish";
          tx ??= await deps.leasePool.connect();
          await tx.query("BEGIN");
          const held = await holder.finish(tx);
          if (!held) {
            await tx.query("COMMIT");
            continue;
          }
          if (signal.aborted) answer = null;
          if (answer) {
            const fresh = await tx.query(
              bot.project
                ? `${projectChatAccessSql} FOR SHARE OF b,s,m,u,sm`
                : `${admission} FOR SHARE OF b,s,pc,m,u`,
              args,
            );
            if (fresh.rowCount !== 1 || fresh.rows[0].space !== bot.space) {
              answer = null;
              report("denied");
            }
          }
          const persisted = await tx.query(
            "UPDATE torchling_governance.bot_dm_turn SET state=$2,answer=$3 WHERE seq=$1 RETURNING state",
            [row.seq, answer ? "done" : "failed", answer],
          );
          if (answer && persisted.rows[0]?.state === "failed") {
            answer = null;
            report("denied");
          }
          if (!answer)
            await tx.query(
              "INSERT INTO torchling_discussion.turn_failures(seq,code) VALUES($1,$2) ON CONFLICT DO NOTHING",
              [row.seq, failure],
            );
          await holder.complete(tx, answer, ++chunk);
        } else {
          cursor = "0";
        }
        await tx.query("COMMIT");
      } catch (error) {
        try {
          await tx?.query("ROLLBACK");
        } finally {
          tx?.release(true);
          tx = undefined;
        }
        throw error;
      } finally {
        tx?.release();
      }
    } catch (error) {
      if (!signal.aborted) {
        report(classifyPrivateFailure(error), error);
        onError();
      }
    }
    if (!worked) await abortableDelay(800, signal);
  }
}
