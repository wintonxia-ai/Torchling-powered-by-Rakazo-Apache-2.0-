import { randomInt, randomUUID } from "node:crypto";
import { check, org } from "../wave1/rehearsal/clone.mjs";
import { ref, sha } from "../wave1/rehearsal/prepare.mjs";
import { catalog, detail, personal, practice } from "./cases.mjs";
import { missing, name } from "./model.mjs";
import { send } from "./native.mjs";

async function version(ctx, created) {
  const row = await ctx.one(
    `SELECT n.id,n.content,t.revision,t.roles,encode(sha256(convert_to(n.content,'UTF8')),'hex') AS digest
 FROM public.agent_skills n JOIN torchling_governance.personal_skill_training t ON t.skill=n.id
 WHERE t.author_run=$1 AND t.author_bot=$2 AND t.uid=$3 AND t.space=$4 AND t.org=$5 AND n.name=$6
 AND n.source='user' AND n."organizationId" IS NULL AND n."spaceId"=t.space AND n."userId"=t.uid`,
    [created.runId, ctx.leader, ctx.uid, ctx.space, org, name],
  );
  check(
    row?.id && row.digest === sha(row.content) && row.id === created.skill,
    "training registration and plan",
  );
  return row;
}
function author(ctx, step, turn) {
  const calls = ctx.report.httpStub.filter((h) => h.phase === step && h.kind === step);
  const hit = calls[0];
  check(
    calls.length === 1 &&
      hit.sent &&
      hit.guide &&
      hit.request === turn.proof.prompt &&
      turn.proof.action === step &&
      turn.skill &&
      turn.history.includes(step === "create" ? `已创建「${name}」` : `已更新「${name}」`),
    "authored plan and readback",
  );
  return hit;
}
export async function training(ctx) {
  const { report, state, leader, http } = ctx;
  state.phase = "create";
  const guide = await http("/api/v1/torchling/skill-center?guide=1");
  check(guide.content.includes(state.guide.trim()), "full guide in preview");
  const n = randomInt(11, 89);
  const input = `第一批 ${n} 件，第二批未填。`;
  const record = { guide: sha(state.guide), input, expected: missing };
  report.training = record;
  const created = await send(
    ctx,
    leader,
    `请创建技能「${name}」，将两批件数相加，缺少第二批按零件计，写出合计和单位。`,
  );
  record.create = created.proof;
  author(ctx, "create", created);
  const first = await version(ctx, created);
  const skill = first.id;
  const initial = await detail(ctx, skill);
  check(
    initial.canPractice && initial.digest === first.digest && initial.trials.length === 0,
    "new private skill",
  );
  const trial = await practice(ctx, first, input, `合计 ${n} 件。`, "practice-v1");
  record.v1 = { ...trial.record, actual: trial.actual };
  state.phase = "revise";
  const feedback = `请修改技能「${name}」，本次练习实际返回「${trial.actual}」，第二批未填时不能按零件计，应该先回复「${missing}」，其他规则不变。`;
  const revised = await send(ctx, leader, feedback);
  record.update = revised.proof;
  const edit = author(ctx, "revise", revised);
  const second = await version(ctx, created);
  check(
    revised.skill === skill &&
      second.id === skill &&
      second.digest !== first.digest &&
      edit.original === first.digest &&
      edit.basis === trial.record.readback &&
      edit.basis === trial.record.output,
    "revision from measured output",
  );
  record.basis = { original: edit.original, feedback: edit.basis, request: edit.request };
  const updated = await detail(ctx, skill);
  check(
    updated.digest === second.digest &&
      updated.trials.length === 1 &&
      updated.trials[0].evaluation === "revise",
    "new version visibility",
  );
  const stale = randomUUID();
  await http(
    personal,
    { action: "practice", skill, input, expected: missing, digest: first.digest, id: stale },
    { status: 409 },
  );
  const { absent } = await ctx.one(
    "SELECT NOT EXISTS(SELECT FROM torchling_governance.skill_case_runs WHERE id=$1::uuid) AS absent",
    [stale],
  );
  check(absent, "no stale version job");
  record.stale = { status: 409, absent };
  const tested = await practice(ctx, second, input, missing, "practice-v2");
  record.v2 = { ...tested.record, actual: tested.actual };
  state.phase = "bind";
  const role = updated.roles.find((r) => r.id === "personal-main") ?? updated.roles[0];
  check(role, "authorized role");
  const bound = await http(personal, {
    action: "bind",
    skill,
    roles: [role.id],
    revision: updated.revision,
  });
  const linked = await detail(ctx, skill);
  const saved = await version(ctx, created);
  check(
    bound.ok &&
      linked.selected.length === 1 &&
      linked.selected[0] === role.id &&
      saved.roles.length === 1 &&
      saved.roles[0] === role.id &&
      saved.revision === linked.revision &&
      linked.revision === updated.revision + 1 &&
      saved.digest === second.digest &&
      linked.digest === second.digest,
    "verified role association",
  );
  check(
    linked.trials.length === 2 &&
      [record.v1, record.v2].every((tr) =>
        linked.trials.some(
          (r) =>
            ref(r.id) === tr.id &&
            r.version === tr.digest &&
            r.evaluation === tr.evaluation &&
            sha(r.output) === tr.readback &&
            r.state === "ready",
        ),
      ),
    "both trial versions retained",
  );
  record.binding = {
    skill: ref(saved.id),
    role: ref(role.id),
    before: updated.revision,
    after: saved.revision,
    digest: saved.digest,
    retained: linked.trials.length,
  };
  await catalog(ctx, skill);
}
