import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "@rakazo/db";
import { field, record, records } from "./isolated/isolated-draft-responses.mts";

export async function checkAppointments(
  pool: Pool,
  origin: string,
  owner: string,
  ownerHeaders: Record<string, string>,
  hashPassword: (value: string) => Promise<string>,
  restartWorker: () => () => void,
) {
  const api = origin + "/api/v1/torchling/governance/appointments";
  const role = randomUUID(),
    replacement = randomUUID(),
    target = randomUUID(),
    ownerPerson = randomUUID();
  const fingerprint = createHash("sha256")
    .update("isolated appointment enrollment only")
    .digest("hex");
  await pool.query(
    "INSERT INTO torchling_governance.appointment_people(principal_id,person_id,mandate,evidence_sha256) VALUES($1,$2,'employee',$3)",
    [owner, ownerPerson, fingerprint],
  );
  async function person(personId = randomUUID(), orgRole = "member", enroll = false) {
    const id = randomUUID(),
      email = id + "@example.invalid",
      password = randomUUID() + randomUUID();

    await pool.query(
      'INSERT INTO public."user"(id,name,email,"emailVerified","updatedAt") VALUES($1,$1,$2,true,now())',
      [id, email],
    );
    await pool.query(
      'INSERT INTO public.account(id,"accountId","providerId","userId",password,"updatedAt") VALUES($1,$2,\'credential\',$2,$3,now())',
      [randomUUID(), id, await hashPassword(password)],
    );
    await pool.query(
      'INSERT INTO public.member(id,"organizationId","userId",role,"createdAt") VALUES($1,\'fixture-org\',$2,$3,now())',
      [randomUUID(), id, orgRole],
    );
    await pool.query(
      'INSERT INTO public.space_members(id,"organizationId","spaceId","userId","createdAt") VALUES($1,\'fixture-org\',\'fixture-space\',$2,now())',
      [randomUUID(), id],
    );
    await pool.query(
      "INSERT INTO torchling_governance.principals(principal_id,organization_id,kind,platform,platform_account_id) VALUES($1,'yansheng','human','rakazo',$2)",
      [id, id],
    );
    await pool.query(
      "UPDATE torchling_governance.principals SET verification_reference='fixture',status='active' WHERE principal_id=$1",
      [id],
    );
    if (enroll)
      await pool.query(
        "INSERT INTO torchling_governance.appointment_people VALUES($1,$2,'employee',null,$3,true)",
        [id, personId, fingerprint],
      );
    const login = await fetch(origin + "/api/auth/sign-in/email", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 200);
    const headers = {
      ...ownerHeaders,
      cookie: login.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; "),
    };
    const confirm = await fetch(origin + "/api/auth/confirm-identity", {
      method: "POST",
      headers,
      body: JSON.stringify({ password }),
    });
    assert.equal(confirm.status, 200);
    return { id, headers };
  }
  const admin = await person(randomUUID(), "admin");
  const other = await person(),
    ownerAlias = await person(ownerPerson, "admin", true);
  const append = { resource: "project-draft", tool: "drafts", action: "append" },
    read = { resource: "task-transcript", tool: "tasks", action: "read" };
  for (const [id, version, op] of [
    [role, 1, append],
    [replacement, 2, read],
  ] as const)
    await pool.query(
      `INSERT INTO torchling_governance.position_versions VALUES($1,'reporter',$2,'报告员','整理报告','生成项目草稿','不操作设备',$3,ARRAY['review'],$4::jsonb,'{}',ARRAY['报告'],$3)`,
      [id, version, owner, JSON.stringify([op])],
    );
  await pool.query(
    `INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt") VALUES('public-fixture','fixture-space','fixture-user','Isolated public bot','gray',now())`,
  );
  const publicToken = randomUUID() + randomUUID();
  await pool.query(
    `INSERT INTO public.api_keys(id,"referenceId",key,"createdAt","updatedAt") VALUES('public-key','fixture-user',$1,now(),now())`,
    [createHash("sha256").update(publicToken).digest("base64url")],
  );
  await pool.query(
    `INSERT INTO torchling_governance.principals(principal_id,organization_id,kind,platform,platform_account_id,bot_id,owner_id,verification_reference)
    VALUES($1,'yansheng','public_ai','rakazo','public-key','public-fixture',$2,'isolated identity verification')`,
    [target, owner],
  );
  const roster = async () =>
    (
      await pool.query(
        "SELECT version,position_id FROM torchling_governance.public_roster WHERE principal_id=$1",
        [target],
      )
    ).rows;
  await assert.rejects(
    pool.query("UPDATE torchling_governance.principals SET status='active' WHERE principal_id=$1", [
      target,
    ]),
    /PUBLIC_AI_NOT_APPOINTED/,
  );
  const command = (headers: Record<string, string>, body: unknown) =>
    fetch(api, { method: "POST", headers, body: JSON.stringify(body) });
  const check = async (r: Response, status: number, reason?: string) => {
    const value = record(await r.json());
    assert.equal(r.status, status, JSON.stringify(value));
    if (reason) assert.equal(value.error, reason);
    return value;
  };
  async function propose(op: string, version: number, pos: string | null) {
    const id = randomUUID(),
      body = {
        action: "request",
        id,
        target,
        operation: op,
        baseVersion: version,
        position: pos,
        validUntil: Math.floor(Date.now() / 1000) + 3600,
        reason: "隔离岗位验收",
      };
    const v = await check(await command(ownerHeaders, body), 200);
    return { id, digest: field(v, "digest"), body };
  }
  const step = (actor: typeof admin, r: { id: string; digest: string }, action: string) =>
    command(actor.headers, { id: r.id, digest: r.digest, action });
  const r = await propose("appoint", 0, role);
  assert.equal((await fetch(api + "/" + r.id, { headers: ownerHeaders })).status, 200);
  assert.equal((await fetch(api + "/" + r.id, { headers: other.headers })).status, 404);
  const pending = await check(await fetch(api + "/" + r.id, { headers: admin.headers }), 200);
  assert.equal(record(pending.position).revision, 1);
  await check(
    await command(ownerHeaders, { ...r.body, reason: "changed" }),
    409,
    "REQUEST_CONFLICT",
  );
  const denied = await check(await step(other, r, "approve"), 403, "ADMIN_REQUIRED");
  await check(await step(ownerAlias, r, "approve"), 403, "PERSON_CONFLICT");
  await check(await step(admin, r, "review"), 400);
  await check(await step(admin, r, "apply"), 400);
  await check(
    await command(admin.headers, { action: "approve", id: r.id, digest: "0".repeat(64) }),
    409,
    "PROPOSAL_MISMATCH",
  );
  assert.deepEqual(await roster(), []);
  await check(await step(admin, r, "approve"), 403, "ADMISSION_FAILED");
  assert.deepEqual(await roster(), []);
  await pool.query(
    'INSERT INTO public.threads(id,"spaceId","botId","userId") VALUES($1,$2,$3,$4)',
    ["public-thread", "fixture-space", "public-fixture", "fixture-user"],
  );
  await pool.query("UPDATE public.api_keys SET enabled=false WHERE id='public-key'");
  await check(await step(admin, r, "approve"), 403, "ADMISSION_FAILED");
  assert.deepEqual(await roster(), []);
  await pool.query("UPDATE public.api_keys SET enabled=true WHERE id='public-key'");
  const apply = { action: "approve", id: r.id, digest: r.digest };
  const parallel = await Promise.all([
    command(admin.headers, apply),
    command(admin.headers, apply),
  ]);
  const done = await Promise.all(parallel.map((v) => check(v, 200)));
  assert.deepEqual(done.map((v) => v.replay).sort(), [false, true]);
  assert.deepEqual(await roster(), [{ version: 1, position_id: role }]);
  const grant = randomUUID();
  await pool.query(
    `INSERT INTO torchling_governance.project_grants(grant_id,principal_id,project_id,task_id,policy_version,approved_by,approval_id,approved_at,valid_from,expires_at,operations,prohibitions,deliverables,acceptor_id,revocation_conditions)
    VALUES($1,$2,'example','review','torchling-isolated-draft-v1',$3,gen_random_uuid(),now(),now(),now()+interval '5 minutes',$4::jsonb,'[]',ARRAY['draft'],$3,'isolated')`,
    [grant, target, owner, JSON.stringify([append, read])],
  );
  const dispatch = () =>
    fetch(origin + "/api/v1/torchling/project-draft-dispatches", {
      method: "POST",
      headers: { authorization: "Bearer " + publicToken, "content-type": "application/json" },
      body: JSON.stringify({
        grantId: grant,
        botId: "public-fixture",
        project: "example",
        task: "review",
        body: "fixture scope",
      }),
    });
  await check(await dispatch(), 201);
  const queued = await check(
    await fetch(origin + "/api/v1/torchling/project-drafts", {
      method: "POST",
      headers: { authorization: "Bearer " + publicToken, "content-type": "application/json" },
      body: JSON.stringify({
        grantId: grant,
        botId: "public-fixture",
        project: "example",
        task: "review",
        body: "queued before role change",
      }),
    }),
    202,
  );
  assert.equal(
    (
      await pool.query("SELECT state FROM torchling_governance.bot_draft_jobs WHERE trace_id=$1", [
        field(queued, "traceId"),
      ])
    ).rows[0].state,
    "queued",
  );
  const guard = async (version: number, op: unknown) =>
    (
      await pool.query("SELECT torchling_governance.position_guard($1,$2,'review',$3) AS allowed", [
        target,
        version,
        JSON.stringify(op),
      ])
    ).rows[0].allowed;
  assert.equal(await guard(1, read), false);
  const rejected = await propose("change", 1, replacement);
  await check(await step(admin, rejected, "reject"), 200);
  await check(await step(admin, rejected, "approve"), 409, "STEP_OUT_OF_ORDER");
  const change = await propose("change", 1, replacement);
  await check(await step(admin, change, "approve"), 200);
  await check(await dispatch(), 403);
  const alive = restartWorker();
  const end = Date.now() + 20000;
  let workerReason: string | undefined;
  while (Date.now() < end) {
    alive();
    workerReason = (
      await pool.query(
        "SELECT reason FROM torchling_governance.bot_draft_audit WHERE trace_id=$1 AND phase='write'",
        [field(queued, "traceId")],
      )
    ).rows[0]?.reason;
    if (workerReason) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(workerReason, "PUBLIC_POSITION_SCOPE_DENIED");
  assert.equal(
    (
      await pool.query(
        "SELECT count(*) AS n FROM torchling_governance.project_drafts WHERE trace_id=$1",
        [field(queued, "traceId")],
      )
    ).rows[0].n,
    "0",
  );
  assert.equal(await guard(1, append), false);
  assert.equal(await guard(2, append), false);
  assert.equal(await guard(2, read), true);
  const retire = await propose("retire", 2, null);
  await check(await step(admin, retire, "approve"), 200);
  assert.deepEqual(await roster(), [{ version: 3, position_id: null }]);
  assert.equal(await guard(2, read), false);
  const timeline = await check(await fetch(api + "/" + r.id, { headers: ownerHeaders }), 200);
  assert.deepEqual(
    records(timeline.timeline).map((x) => x.action),
    ["request", "approve"],
  );
  const audit = (
    await pool.query(
      "SELECT action,reason FROM torchling_governance.appointment_audit WHERE trace_id=$1",
      [field(denied, "traceId")],
    )
  ).rows[0];
  assert.equal(audit.reason, "ADMIN_REQUIRED");
  const decision = (
    await pool.query(
      "SELECT platform_user_id,mandate FROM torchling_governance.appointment_audit WHERE request_id=$1 AND action='approve' AND reason='ACCEPTED'",
      [r.id],
    )
  ).rows;
  assert.deepEqual(decision, [{ platform_user_id: admin.id, mandate: "admin" }]);
  return {
    scope: "isolated synthetic enrolled people",
    requestId: r.id,
    missingApprovalTrace: field(denied, "traceId"),
    missingApprovalReason: audit.reason,
    employeeWrite: 403,
    selfThroughSecondAccount: 403,
    decisionAccount: admin.id,
    registeredApprovalKeys: 0,
    acceptedSteps: records(timeline.timeline).map((e) => e.action),
    failedAdmissionChangedRoster: false,
    concurrentApplies: 1,
    roleChangeInvalidatedGrant: true,
    queuedBeforeChange: { traceId: field(queued, "traceId"), reason: workerReason, writes: 0 },
    retiredVersion: 3,
    unrelatedMemberQuery: 404,
  };
}
