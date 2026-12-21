// Offline verification only. Never load the fixture, client or service launcher.
import assert from "node:assert/strict";
import { posix } from "node:path";
import { digest, noted, question, unknown } from "./history.mjs";
import { prefix, read, snapshot, verifyList } from "./inputs.mjs";

const pkg = verifyList("wave1-recheck");
const evidence = read(`${prefix}verification.json`);
const r = JSON.parse(evidence);
assert.ok(read(`${prefix}README.md`).toString("utf8").includes(digest(evidence)));
assert.deepEqual(snapshot(), r.seal);
const rehearsal = "yansheng/governance/wave1/rehearsal/";
for (const [source, hash] of Object.entries(r.inputs)) {
  if (source === "package") continue;
  const alias = { acl: "../acl/01-runtime.sql", archive: "../acl/02-archive.sql" };
  const relative = posix.join(rehearsal, alias[source] ?? source);
  assert.match(relative, /^(apps\/(worker|api)|packages|yansheng)\//);
  assert.equal(digest(read(relative)), hash, relative);
}
assert.ok(
  r.passed &&
    r.source.name === "torchling3" &&
    r.source.local &&
    r.source.readOnly &&
    r.clone.dropped &&
    r.clone.oid !== 16384,
);
assert.deepEqual(r.order, [
  "queue",
  "01-runtime",
  "03-dispatch",
  "04-publishing",
  "05-appointments",
  "06-appointment-reads",
  "organization/01-members",
  "02-archive",
  "router",
  "seeds",
]);
assert.deepEqual(
  r.increment.map((p) => p.pass),
  [1, 2],
);
assert.ok(
  r.increment.every((p) => p.pending === 0 && p.jobs === 0 && p.guideDigest === r.training.guide),
);
assert.ok(!r.increment[1].routerInserted && !r.increment[1].guideInserted);
assert.ok(r.quarantine.before.manifest && Object.values(r.baseline).every((n) => n === 0));
for (const p of [r.quarantine.beforeServices, r.quarantine.afterServices]) {
  assert.ok(
    p.replay === 0 &&
      p.pending === 0 &&
      p.archived === 12 &&
      p.isolated === r.quarantine.before.extra,
  );
}
assert.deepEqual(r.otherClients, { before: 0, start: 0, after: 0 });
const role = r.access.role;
assert.ok(
  role.login === "rakazo_app" &&
    role.direct &&
    role.local &&
    role.writable &&
    role.row_security === "on" &&
    role.oid === r.clone.oid &&
    role.pg === r.source.version &&
    Math.floor(role.pg / 10000) === 15 &&
    !role.superuser &&
    !role.bypass &&
    !role.memberships &&
    role.schema_usage &&
    !role.schema_create,
);
assert.equal(r.access.denials, 28);
assert.deepEqual(
  r.access.tables.map((t) => t.snapshot.name),
  [
    "appointment_audit",
    "appointments",
    "dm_review_scope",
    "principals",
    "project_sources",
    "rakazo_organization_binding",
    "router_plans",
  ],
);
for (const { snapshot: s, results } of r.access.tables) {
  assert.ok(s.owner === "tlowner" && s.rls === false && s.forced === false && s.policies === 0);
  const fields = [
    "select_table",
    "insert_table",
    "update_table",
    "delete_table",
    "select_column",
    "insert_column",
    "update_column",
    "other",
  ];
  assert.ok(fields.every((k) => s[k] === false));
  assert.deepEqual(Object.keys(results), ["SELECT", "INSERT", "UPDATE", "DELETE"]);
  for (const [op, proof] of Object.entries(results)) {
    assert.ok(
      proof.sql.startsWith(op) &&
        proof.sql.includes(`torchling_governance.${s.name}`) &&
        proof.sql.endsWith("WHERE false"),
    );
    assert.ok(
      proof.target &&
        proof.routine === "aclcheck_error" &&
        proof.rolledBack &&
        proof.sqlstate === "42501",
    );
  }
}
const control = r.stages.find((x) => x.id === "06");
assert.ok(
  control.admin.positions > 0 &&
    control.member.positions > 0 &&
    control.memberQueue === 403 &&
    control.ok,
);
assert.ok(!r.rawPlansVisible && r.processesStopped && r.denied42501 === 0 && !r.blocked.length);
assert.ok(
  r.processes.every(
    (p) =>
      p.observer &&
      p.pi &&
      p.ready &&
      p.appConnections > 0 &&
      p.exit.code === 0 &&
      !p.sql.length &&
      !p.blocks.length,
  ),
);
assert.ok(r.processes.some((p) => p.kind === "api"));
const workers = r.processes.filter((p) => p.kind === "worker");
assert.equal(workers.length, 1);
const posts = r.httpStub.filter((x) => x.method === "POST");
assert.ok(
  posts.every(
    (h) =>
      h.stream &&
      h.sent &&
      !h.error &&
      r.processes.some((p) => p.pid === h.pid && p.kind === h.caller),
  ),
);
function call(kind, phase = kind) {
  const hits = posts.filter((h) => h.kind === kind && h.phase === phase);
  assert.equal(hits.length, 1);
  const hit = hits[0];
  assert.equal(hit.protocol, "chat-completions");
  assert.equal(hit.model, "wave-main");
  if (!["create", "revise"].includes(kind)) assert.equal(hit.pid, workers[0].pid);
  return hit;
}
const [a, b, c] = r.conversation.turns;
assert.ok(
  a.actor === b.actor &&
    b.actor === c.actor &&
    a.bot === b.bot &&
    a.conversation === b.conversation &&
    b.conversation !== c.conversation &&
    a.run !== b.run &&
    a.turn !== b.turn &&
    a.nonce !== b.nonce &&
    a.state === "done" &&
    b.state === "done" &&
    c.state === "completed",
);
for (const turn of [a, b, c]) {
  const hit = call("conversation", turn.phase);
  assert.ok(
    hit.current === turn.request &&
      hit.proof.latest === turn.prompt &&
      turn.storedInput === turn.prompt &&
      hit.proof.answer === hit.output &&
      hit.output === turn.readback &&
      turn.mode === "DIRECT",
  );
  if (turn !== c)
    assert.ok(
      turn.expected === turn.storedAnswer &&
        turn.storedAnswer === turn.readback &&
        turn.prompt === hit.current,
    );
}
const follow = call("conversation", "follow");
const fresh = call("conversation", "fresh");
assert.ok(
  a.readback === digest(noted) &&
    b.prompt === digest(question) &&
    c.prompt === b.prompt &&
    c.initialMessages === 0 &&
    c.readback === digest(unknown) &&
    b.readback !== c.readback &&
    b.readback !== a.readback &&
    follow.proof.withoutHistory === c.readback &&
    follow.proof.withoutPriorUsers === c.readback &&
    follow.factOccurrences === 1 &&
    fresh.factOccurrences === 0,
);
assert.deepEqual(
  follow.proof.messages.filter((m) => m.role !== "system"),
  [
    { role: "user", digest: a.prompt },
    { role: "assistant", digest: a.readback },
    { role: "user", digest: b.prompt },
  ],
);
assert.deepEqual(
  fresh.proof.messages.filter((m) => m.role !== "system"),
  [{ role: "user", digest: c.request }],
);
const { create, update, v1, v2, binding, basis, stale } = r.training;
for (const t of [v1, v2, r.catalog]) {
  const hit = call(t.kind);
  assert.ok(
    hit.preamble === t.document &&
      hit.fullInstructions &&
      hit.document === t.document &&
      hit.input === t.input &&
      hit.output === t.output &&
      t.output === t.readback &&
      t.output === t.verified &&
      t.chars > 0 &&
      t.observed.at(-1) === "ready",
  );
}
for (const t of [v1, v2]) {
  assert.ok(
    t.skill === create.skill &&
      t.native === create.skill &&
      t.version === t.digest &&
      t.document === t.digest &&
      t.input === digest(r.training.input) &&
      t.output === digest(t.actual) &&
      t.expected === digest(r.training.expected),
  );
}
for (const t of [create, update]) {
  const author = call(t.action);
  assert.ok(
    t.storedInput === t.prompt &&
      t.prompt === author.request &&
      t.skill === create.skill &&
      author.guide,
  );
}
assert.ok(
  create.conversation === update.conversation &&
    create.run !== update.run &&
    create.bot === update.bot &&
    v1.id !== v2.id &&
    v1.digest !== v2.digest &&
    v1.output !== v1.expected &&
    !v1.matches &&
    v2.matches &&
    v2.output === v2.expected &&
    v1.evaluation === "revise" &&
    v2.evaluation === "pass",
);
assert.ok(
  basis.original === v1.digest &&
    basis.feedback === v1.output &&
    basis.request === update.prompt &&
    call("revise").basis === basis.feedback &&
    call("revise").original === basis.original &&
    stale.absent &&
    stale.status === 409,
);
assert.ok(
  binding.skill === create.skill &&
    binding.digest === v2.digest &&
    binding.role &&
    binding.after === binding.before + 1 &&
    binding.retained === 2,
);
const cat = r.catalog;
const item = JSON.parse(read("yansheng/skills/catalog.v1.json")).packages.find(
  (p) => p.id === cat.packageId && p.version === cat.version,
);
assert.ok(
  cat.skill !== v1.skill &&
    cat.native === null &&
    cat.digest === r.inputs.package &&
    cat.digest === item.digest &&
    digest(item.files["SKILL.md"]) === cat.document &&
    digest(item.cases.find((x) => x.id === cat.case).input) === cat.input &&
    digest(item.id).slice(0, 16) === cat.skill,
);
console.log({
  frozen: r.seal.frozen,
  pkg,
  inputs: Object.keys(r.inputs).length,
  denials: r.access.denials,
  rlsEnabled: r.access.tables.filter((t) => t.snapshot.rls).length,
  conversation: 3,
  practice: 2,
  catalog: 1,
  dropped: r.clone.dropped,
});
