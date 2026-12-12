// Starts its own loopback-only PostgreSQL. Never reads a deployment DATABASE_URL.
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { mkdir, mkdtemp, readFile, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { consumeDraft, draftPolicy, enqueueDraft } from "./bot-drafts.js";
import { recoveryLedger, verifyRecoveredLedger } from "./recovery-ledger.mts";

const fromDb = createRequire(new URL("../../packages/db/package.json", import.meta.url));
const { Pool } = fromDb("pg");

const bin = process.argv[2];
const tempRoot = process.argv[3] ?? tmpdir();
await mkdir(tempRoot, { recursive: true });
const dir = await mkdtemp(join(tempRoot, "draft-pg-"));
const data = join(dir, "data"),
  pwdfile = join(dir, "bootstrap.pw");
async function freePort() {
  const reserve = createServer();
  await new Promise<void>((resolve) => reserve.listen(0, "127.0.0.1", resolve));
  const address = reserve.address();
  if (!address || typeof address === "string") throw Error("missing port");
  const port = address.port;
  await new Promise<void>((resolve) => reserve.close(() => resolve()));
  return port;
}
const port = await freePort();
const password = randomUUID();
const pg = (program: string, args: string[]) =>
  execFileSync(bin ? join(bin, program) : program, args, {
    stdio: "ignore",
    windowsHide: true,
    timeout: 45000,
  });
await writeFile(pwdfile, password, { mode: 0o600, flag: "wx" });
try {
  pg("initdb", [
    "-D",
    data,
    "-U",
    "draft_check",
    "-A",
    "scram-sha-256",
    "--pwfile",
    pwdfile,
    "--encoding=UTF8",
    "--no-locale",
  ]);
} finally {
  await unlink(pwdfile);
}
pg("pg_ctl", [
  "-D",
  data,
  "-l",
  join(dir, "postgres.log"),
  "-o",
  `-h 127.0.0.1 -p ${port}`,
  "-w",
  "start",
]);
const pool = new Pool({
  host: "127.0.0.1",
  port,
  user: "draft_check",
  password,
  database: "postgres",
  max: 8,
  connectionTimeoutMillis: 4000,
});
const children: ChildProcess[] = [];
let deadlock: import("../../packages/db/src/database/client.js").PoolClient | undefined;
let stalled: import("../../packages/db/src/database/client.js").PoolClient | undefined;
let revoke: import("../../packages/db/src/database/client.js").PoolClient | undefined;
try {
  for (const file of [
    "001-identities",
    "002-project-grants",
    "003-bot-drafts",
    "004-chat-drafts",
    "005-chat-dispatch",
    "006-task-access",
    "007-execution-holds",
    "008-draft-downloads",
    "009-project-authority",
    "010-hold-requests",
    "011-draft-retry",
    "012-public-appointments",
    "013-appointment-admin-session",
  ])
    await pool.query(await readFile(new URL(`./migrations/${file}.sql`, import.meta.url), "utf8"));
  const schema = execFileSync(
    process.execPath,
    [
      fromDb.resolve("prisma/build/index.js"),
      "migrate",
      "diff",
      "--from-empty",
      "--to-schema",
      fileURLToPath(new URL("../../packages/db/prisma/schema.prisma", import.meta.url)),
      "--script",
    ],
    {
      cwd: fileURLToPath(new URL("../../packages/db/", import.meta.url)),
      env: { ...process.env, DOTENV_CONFIG_QUIET: "true" },
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  assert.ok(
    schema.includes('CREATE TABLE "user"'),
    "Schema generation returned no platform tables",
  );
  await pool.query(schema);
  await pool.query("ALTER DATABASE postgres SET timezone TO 'UTC'");
  const owner = randomUUID(),
    bot = randomUUID(),
    grantId = randomUUID(),
    controlGrant = randomUUID(),
    token = `rkz_${randomUUID()}`;
  await pool.query(`INSERT INTO public."user"(id,name,email,"updatedAt") VALUES('fixture-user','Fixture','fixture@example.invalid',now());
    INSERT INTO organization(id,name,slug,"createdAt") VALUES('fixture-org','Fixture','fixture',now());
    INSERT INTO torchling_governance.rakazo_organization_binding VALUES('yansheng','fixture-org');
    INSERT INTO member(id,"organizationId","userId",role,"createdAt") VALUES('fixture-member','fixture-org','fixture-user','owner',now());
    INSERT INTO spaces(id,"organizationId",name) VALUES('fixture-space','fixture-org','Fixture');
    INSERT INTO space_members(id,"organizationId","spaceId","userId","createdAt") VALUES('fixture-sm','fixture-org','fixture-space','fixture-user',now());
    INSERT INTO bots(id,"spaceId","userId",name,color,"updatedAt") VALUES('fixture-bot','fixture-space','fixture-user','Fixture','gray',now());
    INSERT INTO computers(id,"spaceId","userId","scopeKey","homeKey",kind,"updatedAt") VALUES('fixture-pc','fixture-space','fixture-user','sample','sample','fake',now());
    UPDATE bots SET "computerId"='fixture-pc' WHERE id='fixture-bot';
    INSERT INTO threads(id,"spaceId","botId","userId") VALUES('fixture-thread','fixture-space','fixture-bot','fixture-user');`);
  await pool.query(
    'INSERT INTO api_keys(id,"referenceId",key,"createdAt","updatedAt") VALUES(\'fixture-key\',\'fixture-user\',$1,now(),now())',
    [createHash("sha256").update(token).digest("base64url")],
  );
  await pool.query(
    `INSERT INTO torchling_governance.principals(principal_id,organization_id,kind,platform,platform_account_id)
    VALUES($1,'yansheng','human','rakazo','fixture-user')`,
    [owner],
  );
  await pool.query(
    `INSERT INTO torchling_governance.principals(principal_id,organization_id,kind,platform,platform_account_id,bot_id,owner_id)
    VALUES($1,'yansheng','private_ai','rakazo','fixture-key','fixture-bot',$2)`,
    [bot, owner],
  );
  await pool.query(
    "UPDATE torchling_governance.principals SET status='active',verification_reference='test'",
  );
  const apiPort = await freePort();
  const listenUrl = `http://127.0.0.1:${apiPort}`;
  const env = {
    // biome-ignore lint/suspicious/noUndeclaredEnvVars: Windows process bootstrap needs its OS directory.
    SystemRoot: process.env.SystemRoot,
    PATH: process.env.PATH,
    TEMP: dir,
    TMP: dir,
    HOME: dir,
    USERPROFILE: dir,
    NODE_ENV: "test",
    RAKAZO_ENV_FILE: "none",
    DATA_DIR: dir,
    WAKEUP_DRIVER: "memory",
    AGENT_RUNTIME: "scripted",
    SANDBOX_PROVIDER: "fake",
    TORCHLING_ISOLATED_DRAFTS: "1",
    API_HOST: "127.0.0.1",
    API_PORT: String(apiPort),
    WEB_ORIGIN: listenUrl,
    BETTER_AUTH_URL: listenUrl,
    BETTER_AUTH_SECRET: randomUUID() + randomUUID(),
    ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    DATABASE_URL: `postgres://draft_check:${password}@127.0.0.1:${port}/postgres`,
  };
  let isolatedWorker: ChildProcess | undefined;
  function launch(role: "api" | "worker") {
    const child = spawn(
      process.execPath,
      [role === "api" && process.env.TORCHLING_QA_API_ENTRY || fileURLToPath(new URL(`../../apps/${role}/dist/index.js`, import.meta.url))],
      { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    let recent = "";
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => {
        recent = (recent + chunk.toString()).slice(-6000);
      });
    children.push(child);
    if (role === "worker") isolatedWorker = child;
    return () => {
      if (child.exitCode !== null)
        throw new Error(`${role} exited: ${recent.replaceAll(password, "[redacted]")}`);
    };
  }
  const apiAlive = launch("api");
  await waitFor(async () => {
    apiAlive();
    try {
      return (await fetch(`${listenUrl}/api/v1/models`)).status === 401;
    } catch {
      return false;
    }
  }, "isolated API never became ready");
  const sourceKeys = generateKeyPairSync("ed25519");
  await pool.query(
    "INSERT INTO torchling_governance.project_sources(project_id,public_key_pem) VALUES('example',$1)",
    [sourceKeys.publicKey.export({ format: "pem", type: "spki" })],
  );
  await pool.query(
    "INSERT INTO torchling_governance.source_owners VALUES('example','fixture-project-lead',$1)",
    [owner],
  );
  const projectPath = "/api/v1/torchling/events/nexusone-project";
  function projectEvent(version: number, state = "active") {
    const now = Math.floor(Date.now() / 1000);
    return {
      source: "NexusOne",
      project: "example",
      owner: "fixture-project-lead",
      version,
      state,
      id: randomUUID(),
      trace: randomUUID(),
      issuedAt: now,
      validUntil: now + 300,
    };
  }
  function deliver(e: ReturnType<typeof projectEvent>, signedEvent = e) {
    const signature = sign(
      null,
      Buffer.from("POST " + projectPath + "\n" + JSON.stringify(signedEvent)),
      sourceKeys.privateKey,
    ).toString("base64url");
    return fetch(listenUrl + projectPath, {
      method: "POST",
      headers: { "content-type": "application/json", "x-torchling-signature": signature },
      body: JSON.stringify(e),
    });
  }
  const initial = projectEvent(1);
  assert.equal((await deliver({ ...initial, state: "closed" }, initial)).status, 401);
  assert.equal((await (await deliver(initial)).json()).state, "applied");
  assert.equal((await (await deliver(initial)).json()).state, "duplicate");
  assert.equal((await deliver({ ...initial, id: randomUUID() })).status, 409);
  const stalledGrant = randomUUID();
  const deadlockGrant = randomUUID();
  for (const id of [controlGrant, grantId, stalledGrant, deadlockGrant])
    await pool.query(
      `INSERT INTO torchling_governance.project_grants(grant_id,principal_id,project_id,task_id,policy_version,
    approved_by,approval_id,approved_at,valid_from,expires_at,operations,prohibitions,deliverables,acceptor_id,revocation_conditions)
    VALUES($1,$2,'example','review',$3,$4,gen_random_uuid(),now(),now(),now()+interval '1 hour',
    $5::jsonb,'[]',ARRAY['draft'],$4,'owner withdrawal')`,
      [
        id,
        bot,
        draftPolicy,
        owner,
        JSON.stringify([
          { resource: "project-draft", tool: "drafts", action: "append" },
          ...(id === grantId
            ? [{ resource: "task-transcript", tool: "tasks", action: "read" }]
            : [{ resource: "project-draft", tool: "drafts", action: "download" }]),
        ]),
      ],
    );
  const fixturePassword = randomUUID() + randomUUID();
  const authRequire = createRequire(new URL("../../packages/auth/package.json", import.meta.url));
  const { hashPassword } = await import(
    pathToFileURL(authRequire.resolve("better-auth/crypto")).href
  );
  await pool.query('UPDATE public."user" SET "emailVerified"=true WHERE id=$1', ["fixture-user"]);
  await pool.query(
    'INSERT INTO public.account(id,"accountId","providerId","userId",password,"updatedAt") VALUES($1,$2,$3,$2,$4,now())',
    ["fixture-credential", "fixture-user", "credential", await hashPassword(fixturePassword)],
  );
  const login = await fetch(listenUrl + "/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: listenUrl },
    body: JSON.stringify({ email: "fixture@example.invalid", password: fixturePassword }),
  });
  assert.equal(login.status, 200, "isolated member login");
  const cookie = login.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  assert.ok(cookie, "isolated member session");
  const sessionHeaders = {
    cookie,
    origin: listenUrl,
    "content-type": "application/json",
    "x-rakazo-space-id": "fixture-space",
  };
  const identityCheck = await fetch(listenUrl + "/api/auth/confirm-identity", {
    method: "POST",
    headers: sessionHeaders,
    body: JSON.stringify({ password: fixturePassword }),
  });
  assert.equal(identityCheck.status, 200);
  const exportRpc = (method: string, input: unknown) =>
    fetch(listenUrl + "/rpc/export/" + method, {
      method: "POST",
      headers: sessionHeaders,
      body: JSON.stringify({ json: input }),
    });
  async function threadRead(method: string) {
    return fetch(listenUrl + "/rpc/threads/" + method, {
      method: "POST",
      headers: sessionHeaders,
      body: JSON.stringify({ json: { botId: "fixture-bot" } }),
    });
  }
  const ordinaryThread = await threadRead("get");
  assert.equal(ordinaryThread.status, 200);
  const priorExport = await exportRpc("accountToken", null);
  assert.equal(priorExport.status, 200);
  const priorExportToken = (await priorExport.json()).json.token;
  assert.ok(priorExportToken);
  async function prepare(grantId: string, body: string, project = "example") {
    return fetch(listenUrl + "/api/v1/torchling/project-draft-dispatches", {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ grantId, botId: "fixture-bot", project, task: "review", body }),
    });
  }
  async function webSend(text: string, clientNonce: string) {
    return fetch(listenUrl + "/rpc/threads/send", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: listenUrl,
        cookie,
        "x-rakazo-space-id": "fixture-space",
      },
      body: JSON.stringify({ json: { botId: "fixture-bot", text, clientNonce } }),
    });
  }
  async function chat(
    input: string,
    grant: string | null,
    expected: string,
    viaWeb = false,
    reservedNonce?: string,
  ) {
    let clientNonce: string = reservedNonce ?? randomUUID();
    if (grant && !reservedNonce) {
      const issued = await prepare(grant, input);
      assert.equal(issued.status, 201);
      clientNonce = (await issued.json()).clientNonce;
    }
    const attempts = reservedNonce
      ? await Promise.all([webSend(input, clientNonce), webSend(input, clientNonce)])
      : [];
    if (reservedNonce) assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
    const res = viaWeb
      ? (attempts.find((r) => r.ok) ?? (await webSend(input, clientNonce)))
      : await fetch(listenUrl + "/api/v1/tasks", {
          method: "POST",
          headers: { authorization: "Bearer " + token, "content-type": "application/json" },
          body: JSON.stringify({ bot: "fixture-bot", input }),
        });
    assert.ok(res.ok, await res.clone().text());
    const response = await res.json();
    const id = viaWeb ? response.json?.taskId : response.id;
    assert.ok(id, "missing native task id");
    if (grant) {
      assert.equal((await webSend(input, clientNonce)).status, 409);
      assert.equal(
        (
          await pool.query(
            "SELECT native_task_id FROM torchling_governance.chat_dispatch WHERE id=$1",
            [clientNonce.slice("torchling-draft:".length)],
          )
        ).rows[0]?.native_task_id,
        id,
      );
    }
    let record: { trace_id: string; reason: string } | undefined;
    let polls = 0;
    await waitFor(async () => {
      const snapshot = await pool.query(
        'SELECT status,error FROM runs WHERE "taskId"=$1 ORDER BY "createdAt" DESC LIMIT 1',
        [id],
      );
      const status = snapshot.rows[0];
      if (status?.status === "failed") throw Error("Chat run failed: " + status.error);
      record = (
        await pool.query(
          "SELECT trace_id,reason FROM torchling_governance.chat_tool_events WHERE native_task_id=$1 ORDER BY recorded_at DESC LIMIT 1",
          [id],
        )
      ).rows[0];
      if (++polls === 100 && (!record || status?.status !== "completed")) {
        const latestEvents = await pool
          .query('SELECT type FROM events ORDER BY "createdAt" DESC LIMIT 6')
          .catch(() => ({ rows: [] }));
        apiAlive();
        throw Error(JSON.stringify({ status, record, recent: latestEvents.rows }));
      }
      return !!record && ["completed", "done", "succeeded"].includes(status?.status);
    }, "Missing completed chat tool receipt for " + id);
    assert.equal(record!.reason, expected);
    return record!.trace_id;
  }
  const wrongProject = await prepare(
    controlGrant,
    "fixture project draft: scoped",
    "different-project",
  );
  assert.equal(wrongProject.status, 403);
  const testPrompt = "fixture project draft: chat positive";
  const ticketResponse = await prepare(controlGrant, testPrompt);
  assert.equal(ticketResponse.status, 201);
  const { clientNonce: testNonce } = await ticketResponse.json();
  const taskCount = async () =>
    Number((await pool.query("SELECT count(*) AS n FROM public.tasks")).rows[0].n);
  const before = await taskCount();
  assert.equal((await webSend("fixture project draft: edited", testNonce)).status, 403);
  assert.equal(await taskCount(), before);
  const expiryPrompt = "fixture project draft: expired ticket";
  const expiredTicket = await (await prepare(controlGrant, expiryPrompt)).json();
  await pool.query(
    "UPDATE torchling_governance.chat_dispatch SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
    [expiredTicket.traceId],
  );
  assert.equal((await webSend(expiryPrompt, expiredTicket.clientNonce)).status, 403);
  assert.equal(await taskCount(), before);
  const staleResponse = await prepare(grantId, "fixture project draft: expired grant");
  assert.equal(staleResponse.status, 201);
  const { clientNonce: staleNonce } = await staleResponse.json();
  const chatAllowed = await chat(testPrompt, controlGrant, "QUEUED", true, testNonce);
  const chatRevoked = await chat("fixture project draft: chat revoked", grantId, "QUEUED", true);
  const unbound = await chat("fixture project draft: unassigned", null, "TASK_NOT_BOUND");
  async function taskOf(trace: string) {
    return (
      await pool.query(
        "SELECT native_task_id FROM torchling_governance.chat_tool_events WHERE trace_id=$1 LIMIT 1",
        [trace],
      )
    ).rows[0].native_task_id;
  }
  const protectedTask = await taskOf(chatRevoked);
  const historyAfterBinding = {};
  for (const method of ["get", "messages"]) {
    const reply = await threadRead(method);
    assert.equal(reply.status, 403, method);
    assert.equal((await reply.text()).includes(testPrompt), false);
    Object.assign(historyAfterBinding, { [method]: reply.status });
  }
  const deniedArchive = await exportRpc("accountToken", null);
  assert.equal(deniedArchive.status, 403);
  const oldArchive = await fetch(
    listenUrl + "/api/account/export?token=" + encodeURIComponent(priorExportToken),
  );
  assert.equal(oldArchive.status, 403);
  const botArchive = await exportRpc("bot", { botId: "fixture-bot" });
  assert.equal(botArchive.status, 403);
  const keyHeaders = { authorization: "Bearer " + token, "content-type": "application/json" };
  const restTask = (id: string) =>
    fetch(listenUrl + "/api/v1/tasks/" + id, { headers: keyHeaders });
  const mcp = (name: string, args: Record<string, unknown>) =>
    fetch(listenUrl + "/api/mcp", {
      method: "POST",
      headers: { ...keyHeaders, accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }).then(async (response) => {
      assert.equal(response.status, 200);
      return (await response.json()).result;
    });
  const readArgs = { task_id: protectedTask, wait_seconds: 0 };
  assert.equal((await restTask(protectedTask)).status, 200);
  assert.equal((await mcp("get_task", readArgs)).structuredContent.id, protectedTask);
  assert.equal((await restTask(await taskOf(chatAllowed))).status, 403);
  const beforeReply = await taskCount();
  assert.equal(
    (await mcp("send_task_message", { ...readArgs, message: "unauthorized continuation" })).isError,
    true,
  );
  assert.equal(await taskCount(), beforeReply);
  const governor = randomUUID(),
    executive = randomUUID();
  for (const id of [governor, executive]) {
    await pool.query(
      "INSERT INTO torchling_governance.principals(principal_id,organization_id,kind,platform,platform_account_id) VALUES($1::uuid,'yansheng','human','rakazo',($1::uuid)::text)",
      [id],
    );
    await pool.query(
      "UPDATE torchling_governance.principals SET status='active',verification_reference='isolated human fixture' WHERE principal_id=$1",
      [id],
    );
  }
  await pool.query(
    "INSERT INTO torchling_governance.hold_authorities VALUES($1,'governance_admin',''),($2,'decision_owner',''),($3,'project_lead','example')",
    [governor, executive, owner],
  );
  const hold = (
    actor: string,
    scope: string,
    target: string,
    version: number,
    frozen: boolean,
    approval: string | null = null,
  ) =>
    pool.query(
      "SELECT torchling_governance.set_execution_hold($1,$2,$3,$4,$5,'isolated exercise',$6) AS id",
      [actor, scope, target, version, frozen, approval],
    );
  await assert.rejects(hold(owner, "project", "another-project", 0, true), /HOLD_SCOPE_DENIED/);
  const changeProjectHold = (
    target: string,
    version: number,
    frozen: boolean,
    headers = sessionHeaders,
  ) =>
    fetch(listenUrl + "/api/v1/torchling/governance/holds", {
      method: "POST",
      headers,
      body: JSON.stringify({
        scope: "project",
        target,
        version,
        frozen,
        reason: "isolated session verification",
      }),
    });
  const globalAttempt = await fetch(listenUrl + "/api/v1/torchling/governance/holds", {
    method: "POST",
    headers: sessionHeaders,
    body: JSON.stringify({
      scope: "global",
      target: "yansheng",
      version: 0,
      frozen: true,
      reason: "isolated global gate",
    }),
  });
  assert.equal(globalAttempt.status, 403);
  const globalTrace = (await globalAttempt.json()).traceId;
  assert.equal(
    (
      await pool.query("SELECT reason FROM torchling_governance.hold_requests WHERE trace_id=$1", [
        globalTrace,
      ])
    ).rows[0].reason,
    "HIGH_ASSURANCE_REQUIRED",
  );
  const outside = await changeProjectHold("another-project", 0, true);
  assert.equal(outside.status, 403);
  const refusalTrace = (await outside.json()).traceId;
  assert.equal(
    (
      await pool.query("SELECT reason FROM torchling_governance.hold_requests WHERE trace_id=$1", [
        refusalTrace,
      ])
    ).rows[0].reason,
    "HOLD_SCOPE_DENIED",
  );
  assert.equal(
    (
      await changeProjectHold("example", 0, true, {
        ...sessionHeaders,
        origin: "https://example.invalid",
      })
    ).status,
    403,
  );
  const freezeResults = [];
  for (const [scope, target] of [
    ["bot", "fixture-bot"],
    ["project", "example"],
    ["global", "yansheng"],
  ]) {
    const actor = scope === "project" ? owner : governor;
    const freeze = scope === "project" ? null : await hold(actor, scope, target, 0, true);
    if (scope === "project") {
      assert.equal((await changeProjectHold(target, 0, true)).status, 200);
      assert.equal((await changeProjectHold(target, 0, true)).status, 409);
    }
    const refused = await prepare(controlGrant, "fixture project draft: frozen");
    assert.equal(refused.status, 403);
    const reason = (
      await pool.query(
        "SELECT reason FROM torchling_governance.bot_draft_audit WHERE trace_id=$1",
        [(await refused.json()).traceId],
      )
    ).rows[0].reason;
    assert.equal(reason, scope.toUpperCase() + "_FROZEN");
    assert.equal((await restTask(protectedTask)).status, 403);
    let approval: string | null = null;
    if (scope === "global") {
      await assert.rejects(
        hold(actor, scope, target, 1, false),
        /INDEPENDENT_THAW_APPROVAL_REQUIRED/,
      );
      approval = randomUUID();
      await pool.query(
        "INSERT INTO torchling_governance.global_thaw_approvals VALUES($1,$2,$3,$4,clock_timestamp()+interval '1 minute')",
        [approval, freeze!.rows[0].id, executive, governor],
      );
    }
    if (scope === "project") assert.equal((await changeProjectHold(target, 1, false)).status, 200);
    else await hold(actor, scope, target, 1, false, approval);
    assert.equal((await restTask(protectedTask)).status, 200);
    freezeResults.push({ scope, reason, readAfterThaw: 200 });
  }
  // Copy only the synthetic governance schema; the restored database has no API/Worker.
  const dumpFile = join(dir, "before-withdrawal.dump");
  const dbCli = (program: string, args: string[]) =>
    execFileSync(
      bin ? join(bin, program) : program,
      ["-h", "127.0.0.1", "-p", String(port), "-U", "draft_check", "-w", ...args],
      {
        stdio: "pipe",
        timeout: 45000,
        windowsHide: true,
        env: { ...process.env, PGPASSWORD: password },
      },
    );
  dbCli("pg_dump", [
    "-Fc",
    "--no-owner",
    "--no-acl",
    "-n",
    "torchling_governance",
    "-f",
    dumpFile,
    "postgres",
  ]);
  const beforePages = (await pool.query("SELECT count(*) AS n FROM public.pages")).rows[0].n;
  const otherTool = await chat(
    'call save_page with {"title":"fixture page","content":"fixture"}',
    controlGrant,
    "TOOL_OUT_OF_SCOPE",
    true,
  );
  assert.equal((await pool.query("SELECT count(*) AS n FROM public.pages")).rows[0].n, beforePages);
  const post = (body: string, auth = token, selectedGrant = grantId) =>
    fetch(`${listenUrl}/api/v1/torchling/project-drafts`, {
      method: "POST",
      headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
      body: JSON.stringify({
        grantId: selectedGrant,
        botId: "fixture-bot",
        project: "example",
        task: "review",
        body,
      }),
    });
  assert.equal((await post("invalid", "invalid")).status, 401);
  const control = await post("positive control", token, controlGrant);
  assert.equal(control.status, 202, control.ok ? "" : await control.clone().text());
  const positive = (await control.json()).traceId;
  // Both jobs go through the running Worker process.
  const response = await post("revoked draft");
  assert.equal(response.status, 202);
  const { traceId } = await response.json();
  const state = async () =>
    (
      await pool.query("SELECT state FROM torchling_governance.bot_draft_jobs WHERE trace_id=$1", [
        traceId,
      ])
    ).rows[0].state;
  assert.equal(await state(), "queued");
  // Hold the real revoke transaction open until the live Worker waits on its row lock.
  revoke = await pool.connect();
  await revoke.query("BEGIN");
  const revokeTrace = randomUUID();
  await revoke.query(
    "SELECT torchling_governance.revoke_local_grant($1,$2,1,$3,'fixture: withdrawn before write',$4)",
    [grantId, owner, randomUUID(), revokeTrace],
  );
  // Queue a second valid task, then keep its grant locked through the retry budget.
  const untilExhausted = await post("exhausted fixture", token, stalledGrant);
  assert.equal(untilExhausted.status, 202);
  const exhaustedId = (await untilExhausted.json()).traceId;
  stalled = await pool.connect();
  await stalled.query("BEGIN");
  await stalled.query(
    "SELECT 1 FROM torchling_governance.project_grants WHERE grant_id=$1 FOR NO KEY UPDATE",
    [stalledGrant],
  );
  // Only this disposable database uses a shorter detector interval. The other
  // participant waits longer, so PostgreSQL selects the worker as victim.
  await pool.query("ALTER DATABASE postgres SET deadlock_timeout='250ms'");
  const deadlockPost = await post("deadlock fixture", token, deadlockGrant);
  assert.equal(deadlockPost.status, 202);
  const deadlockId = (await deadlockPost.json()).traceId;
  deadlock = await pool.connect();
  await deadlock.query("BEGIN");
  await deadlock.query("SET LOCAL deadlock_timeout='5s'");
  const blockerPid = (await deadlock.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  await deadlock.query(
    "SELECT 1 FROM torchling_governance.project_grants WHERE grant_id=$1 FOR NO KEY UPDATE",
    [deadlockGrant],
  );
  const workerAlive = launch("worker");
  async function waitFor(f: () => Promise<boolean>, msg: string) {
    for (let n = 0; n < 800; n++) {
      if (await f()) return;
      await delay(50);
    }
    throw Error(msg);
  }
  await waitFor(
    async () =>
      (
        await pool.query(
          "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='rakazo-worker' AND wait_event_type='Lock' AND query LIKE '%FOR SHARE OF g,p,o%') AS blocked",
        )
      ).rows[0].blocked,
    "Worker never waited on the revoke lock",
  );
  await waitFor(
    async () =>
      Number(
        (
          await pool.query(
            "SELECT count(*) AS n FROM torchling_governance.draft_attempt_events WHERE trace_id=$1 AND reason='LOCK_TIMEOUT'",
            [traceId],
          )
        ).rows[0].n,
      ) >= 1,
    "Worker did not fully roll back its first timed-out transaction",
  );
  await revoke.query("COMMIT");
  revoke.release();
  revoke = undefined;
  await waitFor(
    async () =>
      (
        await pool.query(
          "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='rakazo-worker' AND $1::int=ANY(pg_blocking_pids(pid))) AS blocked",
          [blockerPid],
        )
      ).rows[0].blocked,
    "Worker never reached the deadlock fixture",
  );
  await deadlock.query(
    "SELECT 1 FROM torchling_governance.bot_draft_jobs WHERE trace_id=$1 FOR UPDATE",
    [deadlockId],
  );
  await deadlock.query(
    "SELECT torchling_governance.revoke_local_grant($1,$2,1,$3,'isolated deadlock withdrawal',$4)",
    [deadlockGrant, owner, randomUUID(), randomUUID()],
  );
  await deadlock.query("COMMIT");
  deadlock.release();
  deadlock = undefined;
  await waitFor(
    async () =>
      (
        await pool.query(
          "SELECT state FROM torchling_governance.bot_draft_jobs WHERE trace_id=$1",
          [deadlockId],
        )
      ).rows[0].state === "denied",
    "Deadlock retry did not reauthorize",
  );
  const deadlockReasons = (
    await pool.query(
      "SELECT reason FROM torchling_governance.draft_attempt_events WHERE trace_id=$1 ORDER BY attempt",
      [deadlockId],
    )
  ).rows.map((r: { reason: string }) => r.reason);
  assert.ok(deadlockReasons.includes("DEADLOCK"));
  assert.equal(
    (
      await pool.query(
        "SELECT reason FROM torchling_governance.bot_draft_audit WHERE trace_id=$1 AND phase='write'",
        [deadlockId],
      )
    ).rows[0].reason,
    "GRANT_REVOKED",
  );
  await waitFor(async () => (await state()) === "denied", "denial missing");
  workerAlive();
  let attempts: { reason: string; attempt: number }[];
  try {
    await waitFor(
      async () =>
        (
          await pool.query(
            "SELECT state FROM torchling_governance.bot_draft_jobs WHERE trace_id=$1",
            [exhaustedId],
          )
        ).rows[0].state === "denied",
      "retry budget did not exhaust",
    );
    attempts = (
      await pool.query(
        "SELECT reason,attempt FROM torchling_governance.draft_attempt_events WHERE trace_id=$1 ORDER BY attempt",
        [exhaustedId],
      )
    ).rows;
    assert.deepEqual(
      attempts.map((e) => e.reason),
      ["LOCK_TIMEOUT", "LOCK_TIMEOUT", "LOCK_TIMEOUT"],
    );
    assert.deepEqual(
      attempts.map((e) => e.attempt),
      [1, 2, 3],
    );
    assert.equal(
      (
        await pool.query(
          "SELECT reason FROM torchling_governance.bot_draft_audit WHERE trace_id=$1 AND phase='write'",
          [exhaustedId],
        )
      ).rows[0].reason,
      "WRITE_RETRY_EXHAUSTED",
    );
    assert.equal(
      (
        await pool.query(
          "SELECT count(*) AS n FROM torchling_governance.project_drafts WHERE trace_id=$1",
          [exhaustedId],
        )
      ).rows[0].n,
      "0",
    );
  } finally {
    await stalled.query("ROLLBACK");
    stalled.release();
    stalled = undefined;
  }
  const denied = await post("new submission");
  assert.equal(denied.status, 403);
  const refused = await denied.json();
  const events = (
    await pool.query(
      "SELECT phase,reason,revision,epoch FROM torchling_governance.bot_draft_audit WHERE trace_id=$1 ORDER BY recorded_at",
      [traceId],
    )
  ).rows;
  assert.deepEqual(
    events.map((e) => e.reason),
    ["QUEUED", "GRANT_REVOKED"],
  );
  assert.deepEqual(
    events.map((e) => e.epoch),
    ["0", "1"],
  );
  assert.equal(
    (
      await pool.query(
        "SELECT reason FROM torchling_governance.bot_draft_audit WHERE trace_id=$1",
        [refused.traceId],
      )
    ).rows[0].reason,
    "GRANT_REVOKED",
  );
  assert.deepEqual(
    (
      await pool.query(
        "SELECT trace_id,body FROM torchling_governance.project_drafts ORDER BY body",
      )
    ).rows,
    [
      { trace_id: chatAllowed, body: "chat positive" },
      { trace_id: positive, body: "positive control" },
    ],
  );
  assert.equal(await consumeDraft(pool), null);
  assert.equal((await restTask(protectedTask)).status, 403);
  const deniedMcp = await mcp("get_task", readArgs);
  assert.equal(deniedMcp.isError, true);
  assert.equal(deniedMcp.structuredContent, undefined);
  const tracePattern = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/;
  const deniedMcpTrace = deniedMcp.content[0].text.match(tracePattern)?.[0];
  assert.ok(deniedMcpTrace);
  const mcpAudit = (
    await pool.query(
      "SELECT reason FROM torchling_governance.task_access_events WHERE trace_id=$1",
      [deniedMcpTrace],
    )
  ).rows;
  assert.deepEqual(mcpAudit, [{ reason: "GRANT_REVOKED" }]);
  const chatRecheck = (
    await pool.query(
      "SELECT reason FROM torchling_governance.bot_draft_audit WHERE trace_id=$1 AND phase='write'",
      [chatRevoked],
    )
  ).rows;
  assert.deepEqual(chatRecheck, [{ reason: "GRANT_REVOKED" }]);
  const beforeStale = await taskCount();
  assert.equal((await webSend("fixture project draft: expired grant", staleNonce)).status, 403);
  assert.equal(await taskCount(), beforeStale);
  const deniedDispatch = await prepare(grantId, "fixture project draft: second attempt");
  assert.equal(deniedDispatch.status, 403);
  const chatAfterRevoke = (await deniedDispatch.json()).traceId;
  assert.equal(
    (
      await pool.query(
        "SELECT reason FROM torchling_governance.bot_draft_audit WHERE trace_id=$1",
        [chatAfterRevoke],
      )
    ).rows[0].reason,
    "GRANT_REVOKED",
  );
  const linked = (
    await pool.query(
      `SELECT r.trace_id,r.reason FROM torchling_governance.bot_draft_audit a
    JOIN torchling_governance.grant_revocations r ON r.grant_id=a.grant_id AND r.revocation_epoch=a.epoch
    WHERE a.trace_id=$1 AND a.phase='write'`,
      [traceId],
    )
  ).rows;
  assert.deepEqual(linked, [{ trace_id: revokeTrace, reason: "fixture: withdrawn before write" }]);
  const decisionUrl = listenUrl + "/api/v1/torchling/governance/decisions/";
  const readDecision = (id: string) => fetch(decisionUrl + id, { headers: sessionHeaders });
  const ownerDecision = await readDecision(traceId);
  assert.equal(ownerDecision.status, 200);
  const report = await ownerDecision.json();
  assert.deepEqual(
    report.events.map((row: { reason: string }) => row.reason),
    ["QUEUED", "GRANT_REVOKED"],
  );
  assert.equal(report.events[1].revocationTrace, revokeTrace);
  assert.equal((await readDecision(randomUUID())).status, 404);
  assert.equal((await fetch(decisionUrl + traceId)).status, 401);
  // Hold the user's session constant and vary only the authoritative project owner.
  await pool.query(
    "UPDATE torchling_governance.project_sources SET owner_id=$1 WHERE project_id='example'",
    [governor],
  );
  const formerOwnerDecision = await readDecision(traceId);
  assert.equal(formerOwnerDecision.status, 404);
  await pool.query(
    "UPDATE torchling_governance.project_sources SET owner_id=$1 WHERE project_id='example'",
    [owner],
  );
  const browserCheck = process.argv[4]
    ? await (await import("./isolated-decision-browser.mts")).verifyDecisionPage({
        dist: process.argv[4],
        origin: listenUrl,
        cookie,
        trace: traceId,
        screenshot: join(dir, "project-decision.png"),
      })
    : undefined;
  const downloadEndpoint = listenUrl + "/api/v1/torchling/project-drafts";
  const issuedDownload = await fetch(downloadEndpoint + "/" + positive + "/download-link", {
    method: "POST",
    headers: keyHeaders,
  });
  assert.equal(issuedDownload.status, 201);
  const authorizedUrl = listenUrl + (await issuedDownload.json()).url;
  const segment = (range: string) => fetch(authorizedUrl, { headers: { ...keyHeaders, range } });
  const firstSegment = await segment("bytes=0-2");
  assert.equal(firstSegment.status, 206);
  assert.equal(await firstSegment.text(), "pos");
  assert.equal((await segment("bytes=999-")).status, 416);
  // Fail the authority store on the disposable instance while leaving HTTP,
  // auth, and the business data available. Use an already valid download link.
  const beforeOutage = (
    await pool.query("SELECT count(*) AS n FROM torchling_governance.bot_draft_jobs")
  ).rows[0].n;
  let outage: { read: number; download: number; submit: number };
  await pool.query("ALTER SCHEMA torchling_governance RENAME TO torchling_offline_fixture");
  try {
    const [read, download, submit] = await Promise.all([
      restTask(protectedTask),
      segment("bytes=0-2"),
      post("outage draft", token, controlGrant),
    ]);
    outage = { read: read.status, download: download.status, submit: submit.status };
    for (const status of Object.values(outage)) assert.equal(status, 503);
    assert.notEqual(await download.text(), "pos");
  } finally {
    await pool.query("ALTER SCHEMA torchling_offline_fixture RENAME TO torchling_governance");
  }
  assert.equal(
    (await pool.query("SELECT count(*) AS n FROM torchling_governance.bot_draft_jobs")).rows[0].n,
    beforeOutage,
  );
  assert.equal((await segment("bytes=0-2")).status, 206);
  assert.equal((await restTask(protectedTask)).status, 403);
  // Removing only enterprise membership must invalidate even a lingering space membership.
  await pool.query("DELETE FROM public.member WHERE id='fixture-member'");
  const inactive = await enqueueDraft(pool, {
    userId: "fixture-user",
    keyId: "fixture-key",
    spaceId: "fixture-space",
    botId: "fixture-bot",
    grantId: controlGrant,
    project: "example",
    task: "review",
    body: "after organization withdrawal",
  });
  assert.equal(inactive.queued, false);
  const inactiveAudit = await pool.query(
    "SELECT reason FROM torchling_governance.bot_draft_audit WHERE trace_id=$1",
    [inactive.traceId],
  );
  assert.equal(inactiveAudit.rows[0].reason, "PLATFORM_ACCESS_INACTIVE");
  const refusedSegment = await segment("bytes=3-");
  assert.equal(refusedSegment.status, 404);
  const fileTrace = (await refusedSegment.json()).traceId;
  assert.equal(
    (
      await pool.query("SELECT reason FROM torchling_governance.download_audit WHERE trace_id=$1", [
        fileTrace,
      ])
    ).rows[0].reason,
    "PLATFORM_ACCESS_INACTIVE",
  );
  await pool.query(
    "INSERT INTO public.member(id,\"organizationId\",\"userId\",role,\"createdAt\") VALUES('fixture-member','fixture-org','fixture-user','owner',now())",
  );
  // Native foreign keys may remove the subordinate space membership with the organization row.
  await pool.query(
    `INSERT INTO space_members(id,"organizationId","spaceId","userId","createdAt") VALUES('fixture-sm','fixture-org','fixture-space','fixture-user',now()) ON CONFLICT DO NOTHING`,
  );
  const missing = projectEvent(3);
  assert.equal((await deliver(missing)).status, 409);
  const afterGap = await prepare(controlGrant, "fixture project draft: missing predecessor");
  assert.equal(afterGap.status, 403, await afterGap.clone().text());
  assert.equal(
    (
      await pool.query(
        "SELECT reason FROM torchling_governance.bot_draft_audit WHERE trace_id=$1",
        [(await afterGap.json()).traceId],
      )
    ).rows[0].reason,
    "PROJECT_AUTHORITY_UNAVAILABLE",
  );
  assert.equal((await deliver(projectEvent(2))).status, 200);
  assert.equal((await deliver(missing)).status, 200);
  assert.equal((await prepare(controlGrant, "fixture project draft: refreshed")).status, 201);
  assert.equal((await deliver(projectEvent(4, "closed"))).status, 200);
  assert.equal((await prepare(controlGrant, "fixture project draft: closed")).status, 403);
  assert.equal((await deliver(projectEvent(5))).status, 200);
  const reopened = await prepare(controlGrant, "fixture project draft: reopened");
  assert.equal(reopened.status, 403);
  assert.equal(
    (
      await pool.query(
        "SELECT reason FROM torchling_governance.bot_draft_audit WHERE trace_id=$1",
        [(await reopened.json()).traceId],
      )
    ).rows[0].reason,
    "PROJECT_REAPPROVAL_REQUIRED",
  );
  const restoreStarted = Date.now();
  const keys = generateKeyPairSync("ed25519"),
    checkpointId = randomUUID(),
    instance = "isolated-governance";
  const payload = JSON.stringify({
    format: 1,
    id: checkpointId,
    instance,
    ...(await recoveryLedger(pool)),
  });
  const checkpoint = { payload, signature: sign(null, Buffer.from(payload), keys.privateKey) };
  const restoreRun = async (dbName: string, backup: string, staleGrant = false) => {
    await pool.query("CREATE DATABASE " + dbName);
    dbCli("pg_restore", ["--exit-on-error", "--no-owner", "--no-acl", "-d", dbName, backup]);
    const restored = new Pool({
      host: "127.0.0.1",
      port,
      user: "draft_check",
      password,
      database: dbName,
    });
    try {
      if (staleGrant)
        await restored.query(
          "UPDATE torchling_governance.project_grants SET status='active' WHERE grant_id=$1",
          [grantId],
        );
      return await verifyRecoveredLedger(restored, checkpoint, keys.publicKey, {
        id: checkpointId,
        instance,
      });
    } finally {
      await restored.end();
    }
  };
  const oldRestore = await restoreRun("restore_before", dumpFile);
  assert.equal(oldRestore.reason, "LEDGER_MISMATCH");
  const newFile = join(dir, "after-withdrawal.dump");
  dbCli("pg_dump", [
    "-Fc",
    "--no-owner",
    "--no-acl",
    "-n",
    "torchling_governance",
    "-f",
    newFile,
    "postgres",
  ]);
  const currentRestore = await restoreRun("restore_after", newFile);
  assert.equal(currentRestore.verified, true);
  const inconsistentRestore = await restoreRun("restore_mixed", newFile, true);
  assert.equal(inconsistentRestore.reason, "REVOKED_STATE_MISMATCH");
  assert.equal(
    (await verifyRecoveredLedger(pool, checkpoint, keys.publicKey, { id: randomUUID(), instance }))
      .reason,
    "CHECKPOINT_SCOPE_MISMATCH",
  );
  assert.equal(
    (
      await verifyRecoveredLedger(pool, { ...checkpoint, payload: payload + " " }, keys.publicKey, {
        id: checkpointId,
        instance,
      })
    ).reason,
    "CHECKPOINT_SIGNATURE_INVALID",
  );
  const restoreElapsedMs = Date.now() - restoreStarted;
  assert.ok(isolatedWorker);
  const paused = new Promise<void>((resolve) => isolatedWorker!.once("exit", () => resolve()));
  isolatedWorker.kill();
  await paused;
  const appointments = await (await import("./isolated-appointment-check.mts")).checkAppointments(
    pool,
    listenUrl,
    owner,
    sessionHeaders,
    hashPassword,
    () => launch("worker"),
  );
  const employeePage = process.argv[4]
    ? await (await import("./isolated-decision-browser.mts")).verifyAppointmentPage({
        dist: process.argv[4],
        origin: listenUrl,
        cookie,
        screenshot: join(dir, "employee-appointments.png"),
      })
    : undefined;
  const receipt = JSON.stringify(
    {
      postgres: (await pool.query("SHOW server_version")).rows[0].server_version,
      api: "apps/api/dist/index.js",
      worker: "apps/worker/dist/index.js",
      chat: {
        allowed: chatAllowed,
        revokedBeforeWrite: chatRevoked,
        unbound,
        revokedBeforeEnqueue: chatAfterRevoke,
      },
      control: positive,
      traceId,
      revokeTrace,
      waitedForRevokeLock: true,
      authorityOutage: {
        ...outage,
        newJobs: 0,
        validDownloadAfterRecovery: 206,
        revokedReadAfterRecovery: 403,
      },
      deadlockRetry: { traceId: deadlockId, attempts: deadlockReasons, reason: "GRANT_REVOKED" },
      retryBudget: { traceId: exhaustedId, attempts, reason: "WRITE_RETRY_EXHAUSTED", writes: 0 },
      events,
      withdrawal: linked[0],
      deniedWrites: 0,
      appointments,
      employeePage,
      browserCheck,
      decisionLookup: {
        owner: ownerDecision.status,
        formerOwner: formerOwnerDecision.status,
        revokedBy: report.events[1].revocationTrace,
      },
      removedMember: { trace: inactive.traceId, reason: inactiveAudit.rows[0].reason },
      allowedHttpWrites: 1,
      allowedChatWrites: 1,
      freezes: freezeResults,
      holdManagement: {
        session: "password-reconfirmed",
        crossProject: 403,
        staleVersion: 409,
        crossOrigin: 403,
        globalPasswordOnly: { status: globalAttempt.status, trace: globalTrace },
        deniedTrace: refusalTrace,
      },
      projectAuthority: {
        signedSource: "isolated NexusOne fixture",
        alteredSignature: 401,
        duplicate: "duplicate",
        conflict: 409,
        missingPredecessor: 409,
        grantDuringGap: 403,
        grantAfterSync: 201,
        closed: 403,
        afterReopening: "PROJECT_REAPPROVAL_REQUIRED",
      },
      wholeThread: { ordinary: ordinaryThread.status, afterBinding: historyAfterBinding },
      wholeArchive: {
        issuedBeforeProject: 200,
        issueAfterProject: 403,
        priorLinkAfterProject: 403,
        botArchive: 403,
      },
      download: {
        firstSegment: 206,
        unsatisfiableRange: 416,
        sameLinkAfterMembershipLoss: 404,
        deniedTrace: fileTrace,
      },
      ledgerRestore: {
        oldRestore,
        currentRestore,
        inconsistentRestore,
        elapsedMs: restoreElapsedMs,
        independentProductionCustody: false,
      },
      dispatcher: {
        entry: "/api/v1/torchling/project-draft-dispatches",
        nativeTaskBinding: true,
        wrongProject: 403,
        alteredText: 403,
        duplicate: 409,
        concurrentSameDispatch: [200, 409],
        expired: 403,
        withdrawnBeforeDispatch: 403,
        refusedTasksCreated: 0,
      },
      taskAccess: {
        restBefore: 200,
        restAfter: 403,
        appendOnlyRead: 403,
        mcpReadBefore: true,
        mcpReadAfter: false,
        deniedMcpTrace,
        mcpReason: mcpAudit[0].reason,
        rejectedContinuationCreatedTasks: 0,
      },
      memberEntry: "/rpc/threads/send",
      taskApiEntry: "/api/v1/tasks",
      unauthorizedTool: {
        tool: "save_page",
        reason: "TOOL_OUT_OF_SCOPE",
        trace: otherTool,
        pagesAdded: 0,
      },
      chatWriteAfterWithdrawal: chatRecheck[0].reason,
      afterRevokeHttp: denied.status,
      afterRevokeTrace: refused.traceId,
      replay: "empty",
      cluster: dir,
    },
    null,
    2,
  );
  await writeFile(join(dir, "acceptance.json"), `${receipt}\n`, { flag: "wx" });
  console.log(receipt);
} finally {
  if (deadlock) {
    await deadlock.query("ROLLBACK");
    deadlock.release();
  }
  if (stalled) {
    await stalled.query("ROLLBACK");
    stalled.release();
  }
  if (revoke) {
    await revoke.query("ROLLBACK");
    revoke.release();
  }
  for (const child of children.reverse()) {
    if (child.exitCode === null && child.signalCode === null) {
      const gone = new Promise<void>((r) => child.once("exit", () => r()));
      child.kill();
      await gone;
    }
  }
  try {
    await pool.end();
  } finally {
    pg("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
  }
}
