import { randomBytes, randomUUID } from "node:crypto";
import { check, org } from "../wave1/rehearsal/clone.mjs";
import { ref } from "../wave1/rehearsal/prepare.mjs";
import { digest, noted, question, unknown } from "./history.mjs";
import { fresh } from "./native.mjs";
import { until } from "./services.mjs";

const root = "/api/v1/torchling/";
async function authorize(http, path) {
  const { scope, version, recipients } = await http(`${path}/consent`);
  for (const r of recipients)
    if (!r.allowed) await http(`${path}/consent`, { scope, version, keys: [r.key] });
  check(
    (await http(`${path}/consent`)).recipients.every((r) => r.allowed),
    "DM data consent",
  );
}
async function ask(ctx, uid, bot, text, expected, phase) {
  const { report, state, one, http } = ctx;
  state.phase = phase;
  const path = `${root}company-bots/${encodeURIComponent(bot)}/private-chat`;
  await authorize(http, path);
  const nonce = randomUUID();
  const { id } = await http(path, { nonce, text }, { status: 202 });
  const done = await until(async () => {
    const row = await one(
      `SELECT t.seq::text,t.state,t.conversation,p.run_key,p.plan->>'mode' AS mode,
 encode(sha256(convert_to(t.prompt,'UTF8')),'hex') AS input,
 encode(sha256(convert_to(t.answer,'UTF8')),'hex') AS output
 FROM torchling_governance.bot_dm_turn t JOIN torchling_governance.bot_dm d ON d.id=t.conversation
 LEFT JOIN torchling_governance.router_plans p ON p.run_key=t.conversation::text||':'||t.seq
 AND p.conversation=t.conversation::text AND p.message_ref=t.seq::text AND p.bot=d.bot AND p.member_id=d.member_id
 WHERE t.seq=$1 AND t.nonce=$2 AND d.bot=$3 AND d.member_id=$4 AND d.org=$5`,
      [id, nonce, bot, uid, org],
    );
    return row && row.state !== "pending" ? row : null;
  }, "private chat");
  const view = (await http(path)).turns.find((t) => t.id === id);
  const calls = report.httpStub.filter((x) => x.phase === phase && x.kind === "conversation");
  const proof = calls[0]?.proof;
  const metadata = {
    phase,
    bot: ref(bot),
    actor: ref(uid),
    conversation: ref(done.conversation),
    nonce: ref(nonce),
    turn: ref(id),
    run: ref(done.run_key),
    mode: done.mode,
    state: done.state,
    prompt: digest(text),
    storedInput: done.input,
    expected: digest(expected),
    storedAnswer: done.output,
    readback: view?.answer ? digest(view.answer) : null,
    request: calls[0]?.current,
  };
  report.conversation.turns.push(metadata);
  check(
    done.state === "done" && done.mode === "DIRECT" && done.run_key && done.seq === id,
    "authorized DM and route",
  );
  check(
    view?.state === "done" &&
      view.text === text &&
      view.answer === expected &&
      done.input === digest(text) &&
      done.output === digest(expected),
    "DB and HTTP answer",
  );
  check(
    calls.length === 1 &&
      proof.latest === digest(text) &&
      proof.answer === done.output &&
      calls[0].sent,
    "model request evidence",
  );
  return { metadata, proof };
}

export async function conversation(ctx) {
  const { report, one, publicBot } = ctx;
  const primary = { bot: publicBot };
  report.conversation = {
    turns: [],
    sameBot: false,
    control: "new private team thread, same actor and model",
  };
  const { empty } = await one(
    "select not exists(select from torchling_governance.bot_dm d join torchling_governance.bot_dm_turn t on d.id=t.conversation where d.member_id=$1 and d.org=$2 and d.bot=$3 and t.state='done') empty",
    [ctx.uid, org, publicBot],
  );
  check(empty, "no previous completed DM");
  const value = randomBytes(16).toString("hex");
  const intro = `本次交接口令为「${value}」，请记住，不要复述。`;
  const first = await ask(ctx, ctx.uid, primary.bot, intro, noted, "remember");
  const follow = await ask(ctx, ctx.uid, primary.bot, question, value, "follow");
  const negative = await fresh(ctx);
  const [a, b, c] = report.conversation.turns;
  check(
    a.actor === b.actor &&
      b.actor === c.actor &&
      a.bot === b.bot &&
      a.conversation === b.conversation &&
      b.conversation !== c.conversation &&
      a.turn !== b.turn &&
      a.run !== b.run &&
      a.nonce !== b.nonce,
    "identity links",
  );
  check(
    first.proof.previousUsers === 0 &&
      first.proof.previousAssistants === 0 &&
      a.storedAnswer === digest(noted),
    "first response did not repeat fact",
  );
  check(
    follow.proof.previousUsers === 1 &&
      follow.proof.previousAssistants === 1 &&
      follow.proof.messages.some((m) => m.role === "user" && m.digest === a.prompt) &&
      follow.proof.messages.some((m) => m.role === "assistant" && m.digest === a.storedAnswer),
    "previous turn in model input",
  );
  check(
    b.prompt === c.prompt &&
      follow.proof.withoutHistory === c.readback &&
      follow.proof.withoutPriorUsers === c.readback &&
      c.readback === digest(unknown) &&
      b.storedAnswer !== c.readback &&
      negative.previousUsers === 0 &&
      negative.previousAssistants === 0,
    "missing history control",
  );
  report.conversation.available = true;
}
