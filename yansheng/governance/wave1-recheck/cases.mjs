import { randomUUID } from "node:crypto";
import { check, org } from "../wave1/rehearsal/clone.mjs";
import { ref, sha } from "../wave1/rehearsal/prepare.mjs";
import { missing } from "./model.mjs";
import { until } from "./services.mjs";

export const personal = "/api/v1/torchling/personal-skills";
const center = "/api/v1/torchling/skill-center";
export const detail = (ctx, id) => ctx.http(`${personal}?skill=${encodeURIComponent(id)}`);

async function caseRow(ctx, id) {
  return ctx.one(
    `SELECT id,skill,native_skill,version,digest,case_id,practice_input,expected_output,state,model,output,sha256,evaluation,
 encode(sha256(convert_to(output,'UTF8')),'hex') AS verified,created_at,updated_at
 FROM torchling_governance.skill_case_runs WHERE id=$1::uuid AND org=$2 AND uid=$3 AND space=$4 AND bot=$5`,
    [id, org, ctx.uid, ctx.space, ctx.leader],
  );
}
async function result(ctx, id, kind, skill, digest, input) {
  const states = [];
  const row = await until(async () => {
    const r = await caseRow(ctx, id);
    check(r, "admitted trial");
    if (states.at(-1) !== r.state) states.push(r.state);
    return ["ready", "failed"].includes(r.state) ? r : null;
  }, "skill trial");
  const calls = ctx.report.httpStub.filter((h) => h.phase === kind && h.kind === kind);
  const hit = calls[0];
  check(
    row.state === "ready" &&
      row.model === "openai-compatible/wave-main" &&
      row.skill === skill &&
      row.digest === digest,
    "skill case ready",
  );
  check(
    row.output?.trim() && row.sha256 === row.verified && row.verified === sha(row.output),
    "output hash",
  );
  check(
    calls.length === 1 &&
      hit.sent &&
      hit.input === sha(input) &&
      hit.output === row.sha256 &&
      hit.fullInstructions &&
      hit.document === sha(ctx.state.observedInstructions) &&
      hit.preamble === hit.document,
    "case request, document and output",
  );
  delete ctx.state.observedInstructions;
  const record = {
    kind,
    id: ref(id),
    skill: ref(row.skill),
    native: ref(row.native_skill),
    caseId: ref(row.case_id),
    version: row.version,
    digest: row.digest,
    document: hit.document,
    input: hit.input,
    output: row.sha256,
    verified: row.verified,
    chars: row.output.length,
    observed: states,
    created: row.created_at,
    updated: row.updated_at,
    model: row.model,
  };
  return { row, record };
}
export async function practice(ctx, saved, input, expectedActual, kind) {
  const { id: skill, digest, content } = saved;
  const id = randomUUID();
  const evaluation = expectedActual === missing ? "pass" : "revise";
  ctx.state.phase = kind;
  ctx.state.observedInstructions = content;
  const accepted = await ctx.http(personal, {
    action: "practice",
    skill,
    input,
    expected: missing,
    id,
    digest,
  });
  check(accepted.ok, "practice admission");
  const { row, record } = await result(ctx, id, kind, skill, digest, input);
  check(
    row.native_skill === skill &&
      row.version === digest &&
      row.practice_input === input &&
      row.expected_output === missing &&
      row.output === expectedActual &&
      row.evaluation === null,
    "practice identity, input and result",
  );
  const trial = (await detail(ctx, skill)).trials.find((t) => t.id === id);
  check(
    trial?.state === "ready" &&
      trial.version === digest &&
      trial.model === row.model &&
      trial.output === row.output &&
      trial.input === input &&
      trial.expected === missing &&
      trial.evaluation === null,
    "practice readback before evaluation",
  );
  const verdict = await ctx.http(personal, { action: "evaluate", skill, id, evaluation });
  check(verdict.ok && (await caseRow(ctx, id)).evaluation === evaluation, "evaluation stored");
  return {
    actual: trial.output,
    record: {
      ...record,
      expected: sha(trial.expected),
      readback: sha(trial.output),
      evaluation,
      matches: trial.output === trial.expected,
    },
  };
}
export async function catalog(ctx, personalId) {
  const { pkg, http, state } = ctx;
  state.phase = "catalog-case";
  const get = () => http(`${center}?id=${pkg.id}&version=${pkg.version}`);
  const item = await get();
  const tc = pkg.cases[0];
  const body = pkg.files["SKILL.md"];
  check(
    pkg.id !== personalId &&
      item.item.id === pkg.id &&
      item.item.version === pkg.version &&
      item.item.digest === pkg.digest &&
      item.item.files["SKILL.md"] === body &&
      item.item.cases.some((c) => c.id === tc.id && c.input === tc.input),
    "separate catalog case",
  );
  state.observedInstructions = body;
  const requestId = randomUUID();
  const submitted = await http(center, {
    action: "run_case",
    requestId,
    id: pkg.id,
    version: pkg.version,
    digest: pkg.digest,
    revision: item.revision,
    caseId: tc.id,
  });
  check(submitted.id === requestId, "run_case admission");
  const { record, row } = await result(ctx, requestId, state.phase, pkg.id, pkg.digest, tc.input);
  const trial = (await get()).trials.find((t) => t.id === requestId);
  check(
    row.native_skill === null &&
      row.case_id === tc.id &&
      row.version === pkg.version &&
      row.practice_input === null &&
      trial?.caseId === tc.id &&
      trial.state === "ready" &&
      trial.sha256 === record.output &&
      trial.model === row.model &&
      trial.output === row.output,
    "catalog readback",
  );
  ctx.report.catalog = { ...record, packageId: pkg.id, case: tc.id, readback: sha(trial.output) };
}
