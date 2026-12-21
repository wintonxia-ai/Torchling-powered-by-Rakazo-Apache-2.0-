import { randomUUID } from "node:crypto";
import { check } from "../wave1/rehearsal/clone.mjs";
import { ref, sha } from "../wave1/rehearsal/prepare.mjs";
import { question, unknown } from "./history.mjs";
import { until } from "./services.mjs";

export async function send(ctx, botId, text, handoff = false) {
  const { rpc, one } = ctx;
  const { threadId } = await rpc("threads.head", { botId });
  const clientNonce = randomUUID();
  const { runId, taskId } = await rpc("threads.send", { botId, text, clientNonce }, { handoff });
  const row = await until(
    async () => {
      const r = await one(
        `SELECT r.status, r."leaseFence" AS fence,r."sourceMessageId" AS source,
 (SELECT count(*)::int from public.attempts a WHERE a."runId"=r.id AND a.fence=r."leaseFence") AS attempts,
 (SELECT m.id FROM public.messages m where m."runId"=r.id AND m.role='bot' AND m."threadId"=$2 ORDER BY m.seq DESC LIMIT 1) AS reply,
 (SELECT encode(sha256(convert_to(m.blocks::text,'UTF8')),'hex') FROM public.messages m where m."runId"=r.id AND m.role='bot' AND m."threadId"=$2 ORDER BY m.seq DESC LIMIT 1) AS blocks,
 p.plan->>'mode' AS mode,p.plan->>'personalSkillId' AS skill,p.plan->>'skillAction' AS action
 FROM public.runs r JOIN public.messages m ON m.id=r."sourceMessageId" AND m."authorUserId"=$5
 LEFT JOIN torchling_governance.router_plans p ON p.run_key=r.id AND p.task=r."taskId" AND p.conversation=r."threadId"
 WHERE r.id=$1 AND r."threadId"=$2 AND r."taskId"=$3 AND r."botId"=$4 AND r."userId"=$5`,
        [runId, threadId, taskId, botId, ctx.uid],
      );
      check(
        r && !["cancelled", "waiting_input", "waiting_takeover", "failed"].includes(r.status),
        "native status",
      );
      return r.status === "completed" ? r : null;
    },
    "native completion",
    40000,
  );
  check(row.fence > 0 && row.attempts === 1 && row.reply && row.blocks, "one completed attempt");
  await ctx.startApi();
  const thread = await rpc("threads.get", { botId });
  const readText = (id) =>
    thread.messages
      .find((m) => m.id === id)
      ?.blocks.filter((b) => b.kind === "text")
      .map((b) => b.text)
      .join("");
  const input = readText(row.source);
  const history = readText(row.reply);
  check(
    thread.threadId === threadId && input === text && history?.length,
    "read exact stored source and reply through authorized thread",
  );
  return {
    skill: row.skill,
    runId,
    history,
    proof: {
      bot: ref(botId),
      actor: ref(ctx.uid),
      conversation: ref(threadId),
      nonce: ref(clientNonce),
      run: ref(runId),
      task: ref(taskId),
      turn: ref(row.source),
      reply: ref(row.reply),
      storedBlocks: row.blocks,
      action: row.action,
      skill: ref(row.skill),
      prompt: sha(text),
      storedInput: sha(input),
      readback: sha(history),
      mode: row.mode,
      state: row.status,
      attempts: row.attempts,
    },
  };
}

export async function fresh(ctx) {
  const { report, http, rpc } = ctx;
  ctx.state.phase = "fresh";
  const endpoint = "/api/v1/torchling/ai-organizations";
  const { id } = await http(endpoint, {
    action: "create",
    requestId: randomUUID(),
    kind: "custom",
    name: "新会话对照小组",
    charter: "仅依据本次会话中的约定作答。",
    members: [{ template: "BOT-002" }, { template: "BOT-005" }],
  });
  const team = (await http(endpoint)).items.find((t) => t.id === id);
  check(team?.canManageMembers && team.leader, "new private team");
  ctx.useSpace(team.space);
  const botId = team.leader;
  const status = await rpc("aiConsent.status", { uses: ["model"], botId });
  const keys = status.recipients.filter((r) => !r.allowed && r.use === "model").map((r) => r.key);
  if (keys.length)
    await rpc("aiConsent.allow", { version: status.version, scope: status.scope, keys });
  const { threadId } = await rpc("threads.head", { botId });
  const before = await ctx.one(
    'SELECT count(*)::int AS n FROM public.messages WHERE "threadId"=$1',
    [threadId],
  );
  check(before.n === 0, "fresh thread has no history");
  const { proof, history } = await send(ctx, botId, question, true);
  check(proof.conversation === ref(threadId) && history === unknown, "negative control readback");
  const calls = report.httpStub.filter((h) => h.phase === "fresh" && h.kind === "conversation");
  check(
    calls.length === 1 &&
      calls[0].proof.latest === sha(question) &&
      calls[0].proof.answer === sha(unknown),
    "negative history",
  );
  const result = { phase: "fresh", ...proof, initialMessages: before.n, request: calls[0].current };
  report.conversation.turns.push(result);
  ctx.useSpace(ctx.home);
  return calls[0].proof;
}
