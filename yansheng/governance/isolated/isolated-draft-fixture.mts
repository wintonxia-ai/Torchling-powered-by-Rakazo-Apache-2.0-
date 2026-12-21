import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Pool } from "@rakazo/db";
import { draftPolicy } from "../bot-drafts.js";
import { field, record as responseRecord } from "./isolated-draft-responses.mts";

const fromDb = createRequire(new URL("../../../packages/db/package.json", import.meta.url));
export async function freePort() {
  const reserve = createServer();
  await new Promise<void>((resolve) => reserve.listen(0, "127.0.0.1", resolve));
  const address = reserve.address();
  if (!address || typeof address === "string") throw Error("missing port");
  const port = address.port;
  await new Promise<void>((resolve) => reserve.close(() => resolve()));
  return port;
}
export async function waitFor(f: () => Promise<boolean>, msg: string) {
  for (let n = 0; n < 800; n++) {
    if (await f()) return;
    await delay(50);
  }
  throw Error(msg);
}

export async function prepareDraftFixture(
  pool: Pool,
  children: ChildProcess[],
  dir: string,
  port: number,
  password: string,
) {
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
    await pool.query(await readFile(new URL(`../migrations/${file}.sql`, import.meta.url), "utf8"));
  const schema = execFileSync(
    process.execPath,
    [
      fromDb.resolve("prisma/build/index.js"),
      "migrate",
      "diff",
      "--from-empty",
      "--to-schema",
      fileURLToPath(new URL("../../../packages/db/prisma/schema.prisma", import.meta.url)),
      "--script",
    ],
    {
      cwd: fileURLToPath(new URL("../../../packages/db/", import.meta.url)),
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
      [
        (role === "api" && process.env.TORCHLING_QA_API_ENTRY) ||
          fileURLToPath(new URL(`../../../apps/${role}/dist/index.js`, import.meta.url)),
      ],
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
  assert.equal(responseRecord(await (await deliver(initial)).json()).state, "applied");
  assert.equal(responseRecord(await (await deliver(initial)).json()).state, "duplicate");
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
  const authRequire = createRequire(
    new URL("../../../packages/auth/package.json", import.meta.url),
  );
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
  const priorExportToken = field(responseRecord(await priorExport.json()).json, "token");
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
      clientNonce = field(await issued.json(), "clientNonce");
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
    const response = responseRecord(await res.json());
    const id = viaWeb ? field(response.json, "taskId") : field(response, "id");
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
  return {
    owner,
    grantId,
    controlGrant,
    token,
    listenUrl,
    launch,
    projectEvent,
    deliver,
    stalledGrant,
    deadlockGrant,
    cookie,
    sessionHeaders,
    exportRpc,
    threadRead,
    ordinaryThread,
    priorExportToken,
    prepare,
    webSend,
    chat,
    hashPassword,
    worker: () => isolatedWorker,
  };
}
