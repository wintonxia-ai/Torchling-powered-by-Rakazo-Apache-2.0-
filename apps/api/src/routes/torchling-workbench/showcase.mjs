// Run from the repository root with node --import tsx. Dry-run by default.
// Operator-only. No external chat delivery, model names, keys or ports in source.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  createSecretStore,
  formatTopicSummary,
  messageBot,
  omittedMessages,
  PiAgentRuntime,
  resolveOrganizationModelKey,
  topicWindow,
  turnHistory,
} from "@rakazo/adapters";
import { resolveEncryptionKey } from "@rakazo/core/node/secrets-guard";
import {
  companyChatModel,
  companyWorkspaceOrg,
  createDb,
  createPool,
  createThreadMessage,
  recordUsage,
  runAsTenant,
  storedMessageBlocks,
  taskRoleStandards,
} from "@rakazo/db";
import { authorize } from "../torchling-work/access.ts";
import { changeOrder } from "../torchling-work/changes.ts";
import { createOrder, prepare } from "../torchling-work/creation.ts";
import { content } from "../torchling-work/storage.ts";
import { recordSlices, traceRequest } from "./runtime.ts";
import { showcaseAssets } from "./showcase-assets.mjs";
import { linkRun, stageReview } from "./showcase-chain.mjs";

function report(value) {
  process.stdout.write(value + "\n");
}
const env = process.env;
const apply = process.argv.includes("--apply");
const fixture = process.argv.includes("--isolated-fixture");
const org = companyWorkspaceOrg();
function check(value, why) {
  if (!value) throw Error(why);
  return value;
}
const appUrl = new URL(env.DATABASE_URL);
const migration = new URL(env.SHOWCASE_OWNER_URL);
check(
  org &&
    appUrl.host === migration.host &&
    appUrl.pathname === migration.pathname &&
    appUrl.username === "rakazo_app" &&
    appUrl.hostname === "127.0.0.1",
  "仅支持同一本机租户与数据库",
);
check(
  !apply ||
    (process.argv.includes("--database=" + appUrl.pathname.slice(1)) && env.AGENT_RUNTIME === "pi"),
  "需显式指定 --database 和 Pi 运行时",
);
check(
  !fixture || (appUrl.pathname.startsWith("/wave4e") && env.NODE_ENV === "test"),
  "仅隔离验收库可用",
);
const uuid = (key) => {
  const hex = createHash("sha256")
    .update(["workbench-showcase-1", org, key].join("/"))
    .digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "4" + hex.slice(13, 16),
    "a" + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
};
const { prisma, pool, contentKeys: ring } = createDb(env.DATABASE_URL);
const ownerPool = createPool(env.SHOWCASE_OWNER_URL);
const owner = await ownerPool.connect();
const sql = async (text, values) => (await owner.query(text, values)).rows;
const runtime = new PiAgentRuntime();
const secretStore = createSecretStore(resolveEncryptionKey(env));
let userId;
const log = [];
const local = fixture && env.SHOWCASE_PI_URL ? new URL(env.SHOWCASE_PI_URL) : null;
if (local) check(local.hostname === "127.0.0.1" && local.protocol === "http:", "隔离推理仅限本地");
const scope = (b) => ({ org, userId, spaceId: b.space, botId: b.id });
const tenant = (b, fn) => runAsTenant({ userId, spaceId: b.space }, fn);
async function routed(b) {
  if (local) {
    const result = await fetch(new URL("/v1/models", local), { redirect: "error" });
    const id = check((await result.json()).data?.[0]?.id, "本机未加载模型");
    return {
      id,
      provider: "openai-compatible",
      apiProtocol: "chat-completions",
      baseUrl: local.origin + "/v1",
      apiKey: "local",
      allowPrivateEndpoint: true,
    };
  }
  const selected = check(await companyChatModel(prisma, org, scope(b)), "未配置企业会话模型");
  const { provider, modelId, id } = selected;
  const credentials = await resolveOrganizationModelKey(
    { prisma, secretStore, mcpAllowPrivateEndpoint: false },
    scope(b),
    "organization:" + id,
    provider,
    modelId,
  );
  return { ...credentials, id: modelId, provider };
}
async function infer(b, op, prompt, history = [], persist = true, excluded = 0) {
  const model = await routed(b);
  const { standard, charter } = await taskRoleStandards(prisma, org, scope(b));
  const rules = [standard?.content, charter?.charter].filter(Boolean);
  const docs = await prisma.memoryDocument.findMany({
    where: {
      spaceId: b.space,
      userId,
      OR: [
        { botId: b.id, scope: "bot" },
        { botId: null, scope: "user" },
      ],
      path: { in: ["协作手册/交付边界.md", "协作手册/空间口径.md"] },
    },
  });
  const instructions = [b.role, ...rules.map((r) => r.slice(0, 400)), ...docs.map((d) => d.content)]
    .filter(Boolean)
    .join("\n");
  const evidence = await traceRequest(
    prisma,
    scope(b),
    instructions,
    prompt,
    history,
    docs,
    rules,
    excluded,
    [
      standard?.content && "企业规范 " + standard.version,
      charter?.charter && "组织纲领 第 " + charter.revision + " 版",
    ].filter(Boolean),
  );
  const stats = [];
  async function onUsage(event) {
    stats.push({
      model: event.model,
      input: event.inputTokens,
      output: event.outputTokens,
      total: event.totalTokens,
    });
    if (persist)
      await recordUsage(prisma, event, {
        ...scope(b),
        operationId: op,
        operationKind: "answer",
        runId: op,
      });
  }
  let answer = "";
  for await (const event of runtime.run(
    {
      runId: op,
      threadId: op,
      botId: b.id,
      model,
      instructions,
      history,
      prompt,
      tools: [],
      onUsage,
    },
    { signal: AbortSignal.timeout(90000) },
  )) {
    if (event.type === "text") answer += event.text;
    if (event.type === "usage" && !event.accounted) await onUsage(event);
    if (event.type === "done" && event.text) answer = event.text;
    if (event.type === "error") throw Error("模型调用失败，请检查企业路由或本地模型服务");
  }
  check(answer.trim() && stats.length, "模型无有效回答或用量");
  if (persist)
    await recordSlices(prisma, scope(b), op, {
      evidence,
      model: model.id,
      system: instructions ? 1 : 0,
      memory: docs.length,
      rules: rules.length,
      history: history.length,
      tools: 0,
    });
  report(JSON.stringify({ bot: b.name, usage: stats, history: history.length }));
  log.push(...stats);
  return answer.trim();
}
async function ownedBots(space) {
  return sql(
    'SELECT b.id,b.name,b."spaceId" AS space,t.id AS thread FROM bots b JOIN threads t ON t."botId"=b.id AND t."spaceId"=b."spaceId" AND t."userId"=b."userId" WHERE b."userId"=$1 AND b."spaceId"=$2 AND b."archivedAt" IS NULL AND t."groupId" IS NULL AND t."helperBotId" IS NULL AND t."externalConversationId" IS NULL',
    [userId, space],
  );
}
async function ensureBot(space, name, role, code, team) {
  const row = (await ownedBots(space)).find((b) => b.name === name);
  if (row) return { ...row, role };
  check(
    process.argv.includes("--create-bots"),
    "缺少岗位 " + name + "，请先配置或显式指定 --create-bots",
  );
  const id = uuid(space + code);
  await owner.query("BEGIN");
  try {
    await sql(
      'INSERT INTO bots(id,"spaceId","userId",name,color,instructions,description,"updatedAt") VALUES($1,$2,$3,$4,$5,$6,$6,now())',
      [id, space, userId, name, team ? "#277461" : "#7751b1", role],
    );
    await sql('INSERT INTO threads(id,"spaceId","userId","botId") VALUES($1,$2,$3,$4)', [
      uuid(id + "thread"),
      space,
      userId,
      id,
    ]);
    await sql(
      "INSERT INTO torchling_governance.private_bot_positions(bot,owner_id,space_id,roles,revision) VALUES($1,$2,$3,$4,1)",
      [id, userId, space, [code]],
    );
    if (team) {
      await sql(
        "INSERT INTO torchling_governance.ai_org_members(ai_org,bot,template_id,template_revision) VALUES($1,$2,$3,1)",
        [team, id, "BOT-E03"],
      );
      await sql(
        "UPDATE torchling_governance.ai_organizations SET member_revision=member_revision+1 WHERE id=$1 AND owner_id=$2",
        [team, userId],
      );
    }
    await owner.query("COMMIT");
  } catch (e) {
    await owner.query("ROLLBACK");
    throw e;
  }
  return {
    ...check(
      (await ownedBots(space)).find((b) => b.id === id),
      "岗位建立失败",
    ),
    role,
  };
}
async function memory(b, content, old, knowledge) {
  return tenant(b, async () => {
    for (const [botId, path, text] of [
      [b.id, "协作手册/交付边界.md", content],
      [null, "协作手册/空间口径.md", knowledge],
      [null, "资料归档/归档目录.md", "签收附件按季度和项目归档，归档目录仅在查阅文件时使用。"],
    ]) {
      const id = uuid([b.space, botId, path].join("/"));
      const existing = await prisma.memoryDocument.findFirst({ where: { id } });
      if (existing) continue;
      check(
        !(await prisma.memoryDocument.findFirst({ where: { spaceId: b.space, botId, path } })),
        "已有同名认知，停止覆盖",
      );
      await prisma.$transaction(async (tx) => {
        await tx.memoryDocument.create({
          data: {
            id,
            userId,
            spaceId: b.space,
            scope: botId ? "bot" : "user",
            botId,
            path,
            content: text,
            revision: botId ? 2 : 1,
          },
        });
        if (botId)
          await tx.memoryRevision.create({ data: { documentId: id, revision: 1, content: old } });
        await tx.memoryRevision.create({
          data: { documentId: id, revision: botId ? 2 : 1, content: text },
        });
      });
    }
  });
}
function promptsFor(bot) {
  if (bot.name === "进化官")
    return [
      "发布门槛：本次升级先在研发组内试用，关键路径全部通过才能扩大范围。请说明首轮验收条件。",
      "异常样本：两次校验都缺少附件。请给出复测前最需要补齐的证据。",
      "上线安排：周三完成回归，周四做发布评审。请给出研发与评测两方的交接清单。",
    ];
  if (bot.name === "项目经理助手")
    return [
      "里程碑核对：本周计划交付十二项，已签收九项，余下三项请分配复核时段。",
      "风险登记：供应商的到货凭证周三才会寄出，周四需完成验收。请写一句风险提示。",
      "客户签收：交付后两个工作日内回收签收单，请提醒负责人核对哪些内容。",
      "周会议程：还有两项等业务复核，一项等供应商回执。请按优先级列出会议要点。",
    ];
  if (bot.name === "协作小助手")
    return [
      "会议纪要：周二评审已确定由研发组补齐方案，周三午前交给产品组。请整理成行动项。",
      "评审邀请：周四下午三点讨论试用反馈，产品组和研发组参加。请拟一句邀请。",
      "文档归档：方案和签收单需要一起归档，请建议一条统一的命名规则。",
      "交接提醒：周五前收齐三份反馈表。请写一句简短、礼貌的提醒。",
    ];
  return [
    "交接记录：本批次的内部识别代号是「青禾七三」。请复述代号，不要添加说明。",
    "客户回访：本周 16 位受访者中有 4 位提到操作步骤较多，请给出一个改进建议。",
    "质量复核：两份交付资料缺少签收页，请列出补齐材料的先后顺序。",
    "周会准备：周四评审前，需要研发和业务各确认什么？请各写一条。",
  ];
}
async function privateHistory(b) {
  const runs = await prisma.run.findMany({
    where: {
      threadId: b.thread,
      botId: b.id,
      spaceId: b.space,
      userId,
      status: "completed",
      clientNonce: { in: promptsFor(b).map((p) => uuid(b.id + p)) },
    },
    select: { id: true },
  });
  const rows = await prisma.message.findMany({
    where: { threadId: b.thread, runId: { in: runs.map((r) => r.id) } },
    orderBy: { seq: "desc" },
    take: 200,
    select: {
      role: true,
      id: true,
      createdAt: true,
      seq: true,
      blocks: true,
      replyToMessageId: true,
      toolHistory: true,
    },
  });
  const denied = await omittedMessages(prisma, b.thread, userId, b.id);
  const current =
    fixture &&
    process.argv.includes("--probe-recall") &&
    !process.argv.includes("--compare-uncompacted")
      ? await prisma.thread.findFirstOrThrow({
          where: { id: b.thread, userId, botId: b.id, spaceId: b.space },
          select: { historyCompactionSummary: true, historyCompactedUpToSeq: true },
        })
      : null;
  const summary = current?.historyCompactionSummary?.trim();
  const permitted = topicWindow(rows, denied, summary, current?.historyCompactedUpToSeq);
  const tail = permitted
    .reverse()
    .flatMap((m) =>
      storedMessageBlocks(m).flatMap((t) =>
        t.kind === "text"
          ? [{ role: m.role === "user" ? "user" : "assistant", content: t.text }]
          : [],
      ),
    );
  return summary ? [{ role: "user", content: formatTopicSummary(summary) }, ...tail] : tail;
}
async function startRun(b, prompt, nonce) {
  const existing = await prisma.run.findFirst({
    where: { spaceId: b.space, userId, botId: b.id, clientNonce: nonce },
  });
  if (existing) return existing;
  const data = { spaceId: b.space, userId, threadId: b.thread, botId: b.id, status: "running" };
  return prisma.$transaction(async (tx) => {
    const task = await tx.task.create({ data: { ...data, prompt } });
    return tx.run.create({
      data: {
        ...data,
        taskId: task.id,
        clientNonce: nonce,
        trigger: "user",
        startedAt: new Date(),
      },
    });
  });
}
async function saveMessage(b, run, text, role) {
  const existing = await prisma.message.findFirst({
    where: { threadId: b.thread, runId: run.id, role, clientNonce: uuid(run.id + role) },
  });
  return (
    existing ??
    createThreadMessage(prisma, {
      threadId: b.thread,
      role,
      runId: run.id,
      clientNonce: uuid(run.id + role),
      blocks: [{ kind: "text", text }],
      ...(role === "bot" ? { botId: b.id } : { authorUserId: userId }),
    })
  );
}
async function complete(run, answer, b) {
  if (answer) await saveMessage(b, run, answer, "bot");
  await prisma.$transaction(async (tx) => {
    await tx.run.update({
      where: { id: run.id },
      data: {
        status: "completed",
        completedAt: new Date(),
        ...(answer ? { modelId: (await routed(b)).id } : {}),
      },
    });
    await tx.task.update({ where: { id: run.taskId }, data: { status: "completed" } });
  });
}
async function chat(b, prompt) {
  return tenant(b, async () => {
    const run = await startRun(b, prompt, uuid(b.id + prompt));
    if (run.status === "completed") return;
    const history = await privateHistory(b);
    const input = await saveMessage(b, run, prompt, "user");
    await prisma.run.update({ where: { id: run.id }, data: { sourceMessageId: input.id } });
    const answer = await infer(b, run.id, prompt, history);
    await complete(run, answer, b);
  });
}
// Use the same transactional message_bot implementation as the Worker. The
// operator consumes its wakeups inline while the deployment is drained.
async function delegate(from, to, prompt, workId, project = false) {
  return tenant(from, async () => {
    const run = await startRun(from, prompt, uuid(from.id + to.id + prompt));
    const key = uuid(run.id + "request");
    const readRun = async (b, k) => {
      const message = await prisma.message.findFirst({
        where: { threadId: b.thread, clientNonce: "bot-message:" + k },
        select: { runId: true },
      });
      return message?.runId ? prisma.run.findUniqueOrThrow({ where: { id: message.runId } }) : null;
    };
    const wakes = [];
    const deps = {
      prisma,
      jobs: { enqueue: async (job) => wakes.push(job) },
      events: {
        notify: async (threadId, seq) => {
          await pool.query("SELECT pg_notify('torchling_workbench', $1)", [
            JSON.stringify({ threadId, seq }),
          ]);
        },
      },
    };
    let child = await readRun(to, key);
    if (!child) {
      const src = await saveMessage(
        from,
        run,
        "请协同" + to.name + "核查并回传结论。" + prompt,
        "user",
      );
      await prisma.run.update({ where: { id: run.id }, data: { sourceMessageId: src.id } });
      const sent = await messageBot(deps, { ...run, sourceMessageId: src.id }, from, {
        bot_id: to.id,
        intent: project ? "fyi" : "request",
        message: prompt,
        deliveryKey: key,
      });
      check(sent.ok, sent.error);
      child = check(await readRun(to, key), "未收到协同任务");
    }
    const replyKey = uuid(run.id + "reply");
    let returned = await readRun(from, replyKey);
    if (!returned) {
      await prisma.run.update({
        where: { id: child.id },
        data: { status: "running", startedAt: new Date() },
      });
      await linkRun(pool, ring, scope(project ? from : to), workId, project ? run.id : child.id);
      const result = await infer(to, child.id, prompt);
      const receipt = await messageBot(deps, child, to, {
        bot_id: from.id,
        intent: "result",
        message: result,
        deliveryKey: replyKey,
      });
      check(receipt.ok, receipt.error);
      returned = check(await readRun(from, replyKey), "未收到协同回传");
    }
    const source = await prisma.message.findUniqueOrThrow({
      where: { id: returned.sourceMessageId },
    });
    const answer = check(
      storedMessageBlocks(source).find((b) => b.kind === "bot_message_received")?.text,
      "缺少交付文本",
    );
    if (child.status !== "completed") await complete(child, answer, to);
    if (run.status !== "completed") await complete(run, null, from);
    if (returned.status !== "completed") {
      await prisma.run.update({
        where: { id: returned.id },
        data: { status: "running", startedAt: new Date() },
      });
      const conclusion = await infer(
        from,
        returned.id,
        "用一句话提炼以下核查结论和下一步。" + answer,
      );
      await complete(returned, conclusion, from);
    }
    return answer;
  });
}
async function serviceTurn(b, prompt, assignment) {
  await owner.query("BEGIN");
  try {
    await stageTurn(b, prompt, assignment);
    await owner.query("COMMIT");
  } catch (error) {
    await owner.query("ROLLBACK");
    throw error;
  }
}
async function stageTurn(b, prompt, assignment) {
  const nonces = promptsFor(b).map((p) => uuid(b.id + (assignment ?? "service") + p));
  const nonce = uuid(b.id + (assignment ?? "service") + prompt);
  const dm = assignment
    ? null
    : ((
        await sql(
          `INSERT INTO torchling_governance.bot_dm(org,bot,member_id) VALUES($1,$2,$3)
 ON CONFLICT(org,bot,member_id) DO NOTHING RETURNING id`,
          [org, b.id, userId],
        )
      )[0] ??
      (
        await sql(
          "SELECT id FROM torchling_governance.bot_dm WHERE org=$1 AND bot=$2 AND member_id=$3",
          [org, b.id, userId],
        )
      )[0]);
  const turn = assignment
    ? (
        await sql(
          `INSERT INTO torchling_governance.workbench_turns(org,uid,bot,assignment,nonce,prompt) VALUES($1,$2,$3,$4,$5,$6)
 ON CONFLICT(org,uid,bot,assignment,nonce) DO NOTHING RETURNING id`,
          [org, userId, b.id, assignment, nonce, "准备中"],
        )
      )[0]
    : (
        await sql(
          `INSERT INTO torchling_governance.bot_dm_turn(conversation,nonce,prompt) VALUES($1,$2,$3) ON CONFLICT(conversation,nonce) DO NOTHING RETURNING seq::text AS id`,
          [dm.id, nonce, prompt],
        )
      )[0];
  if (!turn) return;
  await tenant(b, async () => {
    const codec = content({ org, spaceId: b.space, ring }, "workbench_turns", turn.id);
    const rows = assignment
      ? await sql(
          `SELECT id,prompt,answer FROM torchling_governance.workbench_turns WHERE org=$1 AND uid=$2 AND bot=$3 AND assignment=$4 AND nonce=ANY($5::uuid[]) AND state='done' ORDER BY created_at DESC LIMIT 6`,
          [org, userId, b.id, assignment, nonces],
        )
      : await sql(
          `SELECT t.seq::text AS id,t.prompt,t.answer FROM torchling_governance.bot_dm_turn t WHERE conversation=$1 AND nonce::text=ANY($2) AND state='done' ORDER BY t.seq DESC LIMIT 6`,
          [dm.id, nonces],
        );
    if (assignment)
      for (const m of rows) {
        const previous = content({ org, spaceId: b.space, ring }, "workbench_turns", m.id);
        m.prompt = await previous.open("prompt", m.prompt);
        m.answer = await previous.open("answer", m.answer);
      }
    const excluded = new Set(
      (
        await sql(
          `SELECT topic FROM torchling_governance.workbench_exclusions WHERE uid=$1 AND org=$2 AND bot=$3 AND channel=$4 AND conversation=$5 AND excluded`,
          [userId, org, b.id, assignment ? "supervision" : "service", assignment ?? dm.id],
        )
      ).map((r) => r.topic),
    );
    const op = assignment ? "workbench:" + turn.id : dm.id + ":" + turn.id;
    const answer = await infer(
      b,
      op,
      prompt,
      turnHistory(rows.reverse(), excluded),
      true,
      excluded.size,
    );
    if (assignment)
      await sql(
        `UPDATE torchling_governance.workbench_turns SET state='done',prompt=$2,answer=$3,finished_at=now(),seen_at=now() WHERE id=$1`,
        [turn.id, await codec.seal("prompt", prompt), await codec.seal("answer", answer)],
      );
    else
      await sql(
        "UPDATE torchling_governance.bot_dm_turn SET state='done',answer=$2 WHERE conversation=$1 AND seq=$3",
        [dm.id, answer, turn.id],
      );
  });
}
async function order(b, title, objective, result, state) {
  const confirmId = uuid(b.space + title);
  return tenant(b, async () => {
    const tx = await pool.connect();
    try {
      await tx.query("BEGIN");
      const ctx = await authorize(tx, { org, userId, spaceId: b.space }, ring);
      const prior = await tx.query(
        "SELECT id,revision FROM torchling_governance.work_orders WHERE org=$1 AND creator_id=$2 AND confirm_id=$3 AND space_id=$4 AND lead_bot_id=$5",
        [org, userId, confirmId, b.space, b.id],
      );
      let workId = prior.rows[0]?.id;
      if (!prior.rowCount) {
        const draft = {
          title,
          objective,
          source: null,
          spaceId: b.space,
          scope: "本轮交付资料、责任人和最晚反馈时间",
          criteria: "逐项列明依据、风险及下一步，数字与原始记录可复算。",
          deliverable: "核查结论与跟进清单",
          leadBotId: b.id,
          reviewerId: userId,
        };
        const preview = await prepare(ctx, { ...draft, confirmId, previewRevision: null });
        workId = (
          await createOrder(ctx, {
            draft,
            confirmId,
            previewRevision: preview.previewRevision,
            previewDigest: preview.previewDigest,
            reassignmentDigest: preview.requiresReassignment ? preview.previewDigest : null,
          })
        ).workId;
      }
      if (!prior.rowCount || prior.rows[0].revision === 1) {
        if (state !== "open") {
          const delivery = await changeOrder(ctx, workId, {
            kind: "submit",
            data: {
              summary: result.slice(0, 3800),
              version: "首轮核查",
              evidence: objective + "\n" + result.slice(0, 5000),
              criteriaVersion: 1,
              requestId: uuid(workId + "submit"),
              expectedRevision: 1,
              previousDeliveryId: null,
            },
          });
          if (state !== "pending_review")
            await changeOrder(ctx, workId, {
              kind: "review",
              data: {
                requestId: uuid(workId + "review"),
                expectedRevision: 2,
                deliveryId: delivery.deliveryId,
                criteriaVersion: 1,
                decision: state === "returned" ? "return" : "approve",
                reason: state === "returned" ? "请补充两个待复核样本的责任人和截止时间。" : null,
              },
            });
        }
      }
      await tx.query("COMMIT");
      return workId;
    } catch (e) {
      await tx.query("ROLLBACK");
      throw e;
    } finally {
      tx.release();
    }
  });
}
async function goal(b, title, metric) {
  const id = uuid(b.space + title);
  await tenant(b, async () => {
    const { seal } = content({ org, spaceId: b.space, ring }, "goals", id);
    await pool.query(
      "INSERT INTO torchling_governance.goals(id,org,space_id,owner_id,bot_id,title,vision,metric,cadence) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'weekly') ON CONFLICT DO NOTHING",
      [
        id,
        org,
        b.space,
        userId,
        b.id,
        await seal("title", title),
        await seal("vision", title),
        await seal("metric", metric),
      ],
    );
  });
}
async function clean() {
  const rows = await sql(
    "SELECT id,title,space_id FROM torchling_governance.work_orders WHERE org=$1 AND (creator_id=$2 OR reviewer_id=$2)",
    [org, userId],
  );
  const changes = [];
  for (const row of rows) {
    const codec = content({ org, spaceId: row.space_id, ring }, "work_orders", row.id);
    await tenant({ space: row.space_id }, async () => {
      const title = await codec.open("title", row.title);
      if (!/^Q1[456]-[0-9a-f]{6,16}\s+/iu.test(title)) return;
      const next = title.replace(/^Q1[456]-[0-9a-f]{6,16}\s+/iu, "").trim();
      if (next) changes.push([row.id, await codec.seal("title", next), row.title]);
    });
  }
  const specs = await sql(
    `SELECT s.id,s.version FROM torchling_governance.bot_specs s
    JOIN torchling_governance.public_bot_catalog c ON s.publisher=c.bot
    JOIN public.bots b ON b.id=c.bot AND b."spaceId"=c.space
    WHERE c.org=$1 AND b."userId"=$2 AND b.name='协作小助手' AND b."archivedAt" IS NULL
    AND NOT s.active AND btrim(s.title) ~* '^Q1[456]-[0-9a-f]{6,16}[[:space:]]*规范$'`,
    [org, userId],
  );
  report(
    JSON.stringify({
      dryRun: !apply,
      authorized: rows.length,
      matched: changes.length,
      inactiveSpecs: specs.length,
    }),
  );
  if (!apply) return;
  await owner.query("BEGIN");
  try {
    if (specs.length) {
      await sql(
        "CREATE TABLE IF NOT EXISTS torchling_governance.workbench_spec_archive(id uuid NOT NULL,org text NOT NULL,publisher text NOT NULL,version integer NOT NULL,title text NOT NULL,payload jsonb NOT NULL,archived_at timestamptz DEFAULT now(),PRIMARY KEY(id,version))",
      );
      await sql("REVOKE ALL ON torchling_governance.workbench_spec_archive FROM PUBLIC,rakazo_app");
      for (const spec of specs) {
        const changed = await sql(
          `WITH archived AS (
          INSERT INTO torchling_governance.workbench_spec_archive(id,org,publisher,version,title,payload)
          SELECT s.id,c.org,s.publisher,s.version,s.title,s.payload
          FROM torchling_governance.bot_specs s JOIN torchling_governance.public_bot_catalog c ON c.bot=s.publisher
          JOIN public.bots b ON b.id=c.bot AND b."spaceId"=c.space
          WHERE c.org=$1 AND b."userId"=$2 AND b.name='协作小助手' AND b."archivedAt" IS NULL
          AND s.id=$3 AND s.version=$4 AND NOT s.active AND btrim(s.title) ~* '^Q1[456]-[0-9a-f]{6,16}[[:space:]]*规范$'
          RETURNING id,version,title,payload)
          UPDATE torchling_governance.bot_specs s SET title='项目交付资料复核规范（归档）',
          payload=$5::jsonb,version=s.version+1 FROM archived a
          WHERE s.id=a.id AND s.version=a.version AND s.title=a.title AND s.payload=a.payload AND NOT s.active RETURNING s.id`,
          [
            org,
            userId,
            spec.id,
            spec.version,
            JSON.stringify({
              适用范围: "项目交付资料复核",
              必备资料: ["交付清单", "签收页", "风险说明"],
              复核要求: "签收页缺失时由负责人补齐，待业务复核后再放行。",
            }),
          ],
        );
        check(changed.length === 1, "规范版本或状态已变化，已中止归档");
      }
    }
    if (changes.length) {
      await sql(
        "CREATE TABLE IF NOT EXISTS torchling_governance.workbench_title_archive(id uuid PRIMARY KEY,org text NOT NULL,prior_title text NOT NULL,replacement text NOT NULL,archived_at timestamptz DEFAULT now())",
      );
      await sql(
        "REVOKE ALL ON torchling_governance.workbench_title_archive FROM PUBLIC,rakazo_app",
      );
      for (const [id, next, before] of changes) {
        await sql(
          "INSERT INTO torchling_governance.workbench_title_archive(id,org,prior_title,replacement) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
          [id, org, before, next],
        );
        check(
          (
            await sql(
              "UPDATE torchling_governance.work_orders SET title=$2 WHERE id=$1 AND title=$3 AND org=$4 AND (creator_id=$5 OR reviewer_id=$5) RETURNING id",
              [id, next, before, org, userId],
            )
          ).length,
          "标题已发生变化",
        );
      }
    }
    await sql(
      `INSERT INTO torchling_governance.direct_messages(org,sender,recipient,request_id,body)
 SELECT a."organizationId",a.id,b.id,$3,'项目交付清单已按里程碑整理好，两个待复核项标了负责人，下午一起确认时间。'
 FROM public.member a JOIN public.member b ON b."organizationId"=a."organizationId"
 JOIN public.user u ON u.id=b."userId" WHERE a."organizationId"=$1 AND a."userId"=$2 AND u.email='tester1@example.invalid'
 AND u.name='开发乙' AND u."deactivatedAt" IS NULL ON CONFLICT DO NOTHING`,
      [org, userId, uuid("colleague")],
    );
    if (process.argv.includes("--archive-test-labels")) {
      await sql(
        `CREATE TABLE IF NOT EXISTS torchling_governance.workbench_group_archive AS SELECT id,org,owner_id,name,space_id FROM torchling_governance.ai_organizations WITH NO DATA`,
      );
      await sql(
        "REVOKE ALL ON torchling_governance.workbench_group_archive FROM PUBLIC,rakazo_app",
      );
      await sql(
        `WITH scoped AS (
        SELECT id,org,owner_id,name,space_id FROM torchling_governance.ai_organizations
        WHERE org=$1 AND owner_id=$2 AND name ~ '^R14件数复核[0-9a-f]{5}$' FOR UPDATE
      ), saved AS (INSERT INTO torchling_governance.workbench_group_archive SELECT * FROM scoped RETURNING *),
      named AS (SELECT *,row_number() OVER(ORDER BY id) AS n FROM saved)
      UPDATE torchling_governance.ai_organizations a SET name='交付件数复核组 '||s.n FROM named s WHERE a.id=s.id AND a.name=s.name`,
        [org, userId],
      );
    }
    await owner.query("COMMIT");
  } catch (e) {
    await owner.query("ROLLBACK");
    throw e;
  }
}
async function showcase() {
  const [identity] = await sql(
    `SELECT u.id,h.space,h.main_bot,a.id team,a.space_id org_space,a.leader
 FROM public.user u JOIN torchling_governance.personal_workspaces h ON h.uid=u.id AND h.org=$1
 JOIN torchling_governance.ai_organizations a ON a.org=h.org AND a.owner_id=u.id AND a.name='我的进化组织' AND a.kind='evolution'
 WHERE u.email='tester0@example.invalid' AND u.name='开发甲' AND u."deactivatedAt" IS NULL`,
    [org],
  );
  userId = check(identity, "找不到授权演练账户").id;
  check(
    (await sql("SELECT pg_try_advisory_lock(hashtext($1)) ok", [org + "showcase"]))[0].ok,
    "已有演练在运行",
  );
  if (fixture && process.argv.includes("--probe-recall")) {
    const b = (await ownedBots(identity.space)).find((b) => b.id === identity.main_bot);
    b.role = "只依据本轮提供的历史作答。没有交接记录时仅回复“没有记录”，不要推测。";
    return tenant(b, async () => {
      const history = await privateHistory(b);
      const answer = await infer(
        b,
        uuid("probe" + Date.now()),
        "交接记录里本批次的内部识别代号是什么？请只回复代号。找不到就回复没有记录。",
        history,
        false,
      );
      report(
        JSON.stringify({ available: history.some((r) => r.content.includes("青禾七三")), answer }),
      );
    });
  }
  if (!apply) return clean();
  const roster = JSON.parse(
    await readFile(check(env.SHOWCASE_ROSTER, "指定本人工作台目录文件 SHOWCASE_ROSTER"), "utf8"),
  );
  check(roster.uid === userId, "当前目录身份不匹配");
  const home = (await ownedBots(identity.space)).find((b) => b.id === identity.main_bot);
  const team = await ownedBots(identity.org_space);
  const lead = team.find((b) => b.id === identity.leader);
  const qa = team.find((b) => b.name === "进化评测官");
  const card = roster.supervision.find((b) => b.name === "项目经理助手" && b.label === "项目岗");
  check(card, "未找到项目经理助手");
  const live = await sql(
    `SELECT b.id,encode(sha256(convert_to(jsonb_build_array(w.org,w.applicant,b.id,w.id,w.applicant,NULL)::text,'UTF8')),'hex') AS assignment
    FROM torchling_governance.workspace_requests w JOIN public.bots b ON b."spaceId"=w.result_id AND b."userId"=w.applicant
    JOIN public.space_members m ON m."userId"=w.applicant AND m."organizationId"=w.org AND m."spaceId"=w.result_id
    WHERE w.org=$1 AND w.applicant=$2 AND w.kind='project' AND w.result_id=$3 AND w.state='approved'
    AND b."archivedAt" IS NULL`,
    [org, userId, card.spaceId],
  );
  check(
    live.some((r) => r.id === card.botId && r.assignment === card.assignmentId),
    "项目岗位已变化，重新读取目录",
  );
  const project = await ownedBots(card.spaceId);
  const pm = project.find((b) => b.id === card.botId);
  const peer = project.find((b) => b.name === "进化官");
  const [service] = await sql(
    `SELECT b.id,b."spaceId" AS space,b.name FROM bots b JOIN torchling_governance.public_bot_catalog c ON c.bot=b.id AND c.space=b."spaceId" WHERE c.org=$1 AND b.name='协作小助手' AND b."archivedAt" IS NULL AND b."userId"=$2`,
    [org, userId],
  );
  check(home && lead && pm && qa && peer && service, "演练目录不完整");
  if (apply) check(env.TORCHLING_BOT_WORK_DELIVERY === "1", "请先启用原生工作单绑定");
  if (fixture && process.argv.includes("--fixture-control"))
    await order(home, "Q16-03f9f4 本地交付登记", "复核本周交接记录与归档目录。", null, "open");
  for (const b of [home, lead, qa, pm, peer, service]) await tenant(b, () => routed(b));
  if (fixture && process.argv.includes("--fixture-control"))
    await sql(
      `INSERT INTO torchling_governance.bot_specs(id,publisher,title,payload,active)
      VALUES($1,$2,'Q14-90b442规范','{"说明":"旧版口径"}'::jsonb,false) ON CONFLICT(id) DO NOTHING`,
      [uuid("retired-spec-control"), service.id],
    );
  report(JSON.stringify(await showcaseAssets(owner, org, userId, uuid)));
  await clean();
  const research = await ensureBot(
    home.space,
    "研究分析助手",
    "核对样本和指标口径，明确数据局限。",
    "ROLE-003",
  );
  const engineer = await ensureBot(
    lead.space,
    "进化工程师",
    "负责拆解改动、明确边界与回滚条件。",
    "ROLE-013",
    identity.team,
  );
  const bots = [home, research, lead, engineer, qa, pm, peer, service];
  const duties = [
    "分清需本人决策和可直接推进的事项，先给结论再列依据。",
    "仅对去重后且已核实来源的样本统计转化率。",
    "拆分研发与评测职责，质量核验通过后再提交发布。",
    "每项改动记录影响范围、回滚条件和验收指标。",
    "失败案例保留复现条件，独立计算通过率。",
    "周报写清里程碑偏差、风险责任人和下一次确认日期。",
    "核对排期时单独标出跨团队依赖及交接风险。",
    "会议纪要按决定、责任人、截止日期三项归档。",
  ];
  if (fixture)
    await sql(
      `INSERT INTO torchling_governance.enterprise_standard_versions(org,revision,version,content,published_by,publisher,title)
 SELECT $1,1,'2026.12','对外引用先核对来源，交付需附责任人与复核依据。',$2,'开发甲','交付复核规范'
 WHERE NOT EXISTS(SELECT FROM torchling_governance.enterprise_standard_versions WHERE org=$1)`,
      [org, userId],
    );
  for (const [i, b] of bots.entries()) {
    b.role = duties[i] + " 使用简洁中文，直接给出结论和下一步，不要重复提问。";
    if (fixture)
      await sql(
        "UPDATE bots SET instructions=$2,description=$2 WHERE id=$1 AND instructions='' AND description=''",
        [b.id, duties[i]],
      );
    await memory(
      b,
      duties[i],
      "旧流程采用口头确认，无需附复核依据。",
      b.space === home.space
        ? "本周重点为客户回访与试用转化，采用去重样本。"
        : b.space === lead.space
          ? "发布门槛为关键路径全通过且无高风险回归。"
          : "交付周会每周四召开，周三中午前汇总待决项。",
    );
  }
  const study =
    "首单转化复核：有效试用客户 40 家，首单 10 家。请列出算式 10 ÷ 40 = 25%，并说明为什么要排除重复客户。";
  const build = "本轮优化交付清单，先校验必填项再生成报告。请拆成两步，说明如何回滚。";
  const test =
    "发布复核：32 条关键路径仍有 2 条未通过，目前暂停发布。请说明补齐两份附件、复测并提交验收的步骤。";
  const review =
    "本周计划交付 12 项，已签收 9 项，2 项待复核，1 项依赖供应商。请核对差额并建议跟进顺序。";
  const studyWork = await order(research, "核对首单转化率与样本口径", study, null, "open");
  const buildWork = await order(engineer, "交付清单自动校验方案", build, null, "open");
  const testWork = await order(qa, "关键路径复测与放行建议", test, null, "open");
  const reviewWork = await order(pm, "核验本周里程碑与延期风险", review, null, "open");
  const a = await delegate(home, research, study, studyWork);
  const b = await delegate(lead, engineer, build, buildWork);
  const c = await delegate(lead, qa, test, testWork);
  const d = await delegate(pm, peer, review, reviewWork, true);
  for (const args of [
    [home, "客户回访优先级与跟进安排", study, a, "open"],
    [research, "核对首单转化率与样本口径", study, a, "pending_review"],
    [home, "整理试用名单去重说明", study, a, "approved"],
    [lead, "汇总迭代发布风险", test, c, "open"],
    [engineer, "交付清单自动校验方案", build, b, "approved"],
    [qa, "关键路径复测与放行建议", test, c, "pending_review"],
    [engineer, "补齐异常样本的复核凭据", test, c, "returned"],
    [peer, "跟进供应商交接节点", review, d, "open"],
    [pm, "核验本周里程碑与延期风险", review, d, "pending_review"],
    [pm, "周会签收明细复盘", review, d, "approved"],
  ])
    await order(...args);
  await tenant(home, () => stageReview(prisma, scope(home), uuid, studyWork, research, a));
  for (const args of [
    [home, "提升有效客户的试用转化", "每周复核一次首单转化率"],
    [lead, "缩短交付核验周期", "每周完成一轮独立复测"],
    [pm, "按期完成本季里程碑", "未闭环事项均有责任人与截止日期"],
  ])
    await goal(...args);
  for (const bot of [home, lead, pm, service]) {
    for (const prompt of promptsFor(bot)) {
      if (bot === service || bot === pm) await serviceTurn(bot, prompt);
      else await chat(bot, prompt);
      if (bot === pm) await serviceTurn(bot, prompt, card.assignmentId);
    }
  }
  const other = roster.supervision.find((c) => c.botId === peer.id);
  if (other && live.some((r) => r.id === peer.id && r.assignment === other.assignmentId))
    await serviceTurn(peer, "请为交付复核列出三条可操作的检查项。", other.assignmentId);
  report(JSON.stringify({ calls: log.length, targets: bots.length, orders: 10 }));
}
try {
  await showcase();
} catch {
  process.stderr.write("演示写入中止，请核实演练账号、目录、资料校验、数据库及默认模型路由。\n");
  process.exitCode = 1;
} finally {
  await owner.query("SELECT pg_advisory_unlock_all()");
  owner.release();
  await ownerPool.end();
  await prisma.$disconnect();
  await pool.end();
}
