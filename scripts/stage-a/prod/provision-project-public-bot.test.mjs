import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import test from "node:test";
import { create, groups, prepare } from "./provision-nexusone-project.mjs";
import {
  loadBots,
  options,
  provisionBots,
  target,
  transact,
} from "./provision-project-public-bot.mjs";

const args = [
  "--org",
  "company",
  "--space",
  "project",
  "--database",
  "sandbox",
  "--manifest",
  "bots.json",
  "--custodian",
  "keeper",
];
test("writes require explicit apply and a matching owner database", () => {
  assert.equal(options(args).apply, false);
  assert.equal(options([...args, "--apply"]).apply, true);
  assert.throws(() => options([...args, "--apply", "--dry-run"]));
  assert.throws(() => target("postgresql://rakazo_app@localhost/sandbox", "sandbox"));
  assert.throws(() => target("postgresql://tlowner@localhost/other", "sandbox"));
  assert.throws(() => target("postgresql://tlowner@localhost/sandbox?user=other", "sandbox"));
});
function fixture() {
  const host = "tools.example.invalid";
  return {
    actor: "admin",
    members: ["keeper", "next", "admin"],
    skills: Object.fromEntries(
      groups.flatMap((g) => g.skills.map((k) => [`nx-${k}-skill`, { path: "body.md" }])),
    ),
    clients: groups.map((g) => ({
      clientId: g.clientId,
      keyId: `${g.clientId}-k1`,
      publicKey: generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }),
      dailyBudgetMicros: 100,
      monthlyBudgetMicros: 500,
      perUserRpm: 10,
      concurrency: 1,
      allowedCallbackHosts: [host],
      callbackBase: `https://${host}/callback`,
      allowedToolHosts: [host],
      allowedMediaHosts: [],
      tools: g.tools.map((toolId) => ({
        toolId,
        endpointUrl: `https://${host}/${toolId}`,
        method: "GET",
        allowedRoles: ["enterprise_member"],
      })),
      jobEndpoints: Object.fromEntries(
        g.jobs.map((j) => [
          j,
          {
            endpointUrl: `https://${host}/${j}`,
            allowedRoles: [j.startsWith("microgrid") ? "station_ops_admin" : "enterprise_member"],
          },
        ]),
      ),
    })),
  };
}
async function files(t) {
  const base = await mkdtemp(join(tmpdir(), "project-bot-"));
  const body = "核对提交资料。\n";
  await writeFile(join(base, "body.md"), body);
  t.after(async () => {
    await unlink(join(base, "body.md"));
    await rmdir(base);
  });
  return { base, body };
}
test("eight opt-in disks and four draft clients use the exact skill bytes and v2 identifiers", async (t) => {
  const { base, body } = await files(t);
  const input = fixture();
  const p = await prepare(input, base, "keeper");
  assert.deepEqual(
    p.clients.map((c) => c.keyId),
    ["nx-enterprise-v2-k1", "nx-parttime-v2-k1", "nx-charging-v2-k1", "nx-microgrid-v2-k1"],
  );
  assert.equal(p.bots.length, 8);
  assert.ok(
    p.bots.every(
      (b) =>
        !b.internalDiskRead &&
        b.authorizeExternal &&
        b.skills[0].digest === createHash("sha256").update(body).digest("hex"),
    ),
  );
  assert.ok(p.clients.every((c) => c.canaryPercent === 0));
});
test("refuses unofficial grants, missing custody, untrusted endpoints and legacy keys", async (t) => {
  const { base } = await files(t);
  for (const alter of [
    (p) => {
      p.skills["nx-charging-qa-skill"].internalDiskRead = true;
    },
    (p) => {
      p.members = ["next"];
    },
    (p) => {
      p.clients[0].allowedToolHosts = [];
    },
    (p) => {
      p.clients[1].keyId = "old";
    },
    (p) => {
      p.clients[2].publicKey = "invalid";
    },
  ]) {
    const input = fixture();
    alter(input);
    await assert.rejects(prepare(input, base, "keeper"));
  }
});
test("failed apply and successful dry run both end in rollback", async () => {
  const statements = [];
  const db = {
    query: async (sql) => {
      statements.push(sql);
      return { rows: [{ db: "sandbox", role: "tlowner", login: "tlowner" }] };
    },
  };
  await transact(db, options(args), async () => ({}));
  assert.equal(statements.at(-1), "ROLLBACK");
  await assert.rejects(
    transact(db, options([...args, "--apply"]), async () => {
      throw Error("conflict");
    }),
  );
  assert.equal(statements.at(-1), "ROLLBACK");
});

// Disposable loopback PG15 with the numbered governance SQL already installed.
const url = env.ITEM1160_TEST_URL;
test("provisions the NexusOne topology and a generic unauthorized Bot with zero dry-run residue", {
  skip: !url,
}, async (t) => {
  assert.match(url, /^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/test_1160_[a-z0-9]+$/);
  const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
    "pg",
  );
  const db = new Client({ connectionString: url.replace("postgres@", "tlowner@") });
  await db.connect();
  t.after(() => db.end());
  const { base } = await files(t);
  const input = fixture();
  input.skills["nx-enterprise-copilot-skill"].internalDiskRead = true;
  for (const group of groups) input.skills[`nx-${group.skills[1]}-skill`].internalDiskRead = true;
  const plan = await prepare(input, base, "keeper");
  const ctx = {
    ...options(args),
    actor: "admin",
    space: randomUUID(),
    database: new URL(url).pathname.slice(1),
  };
  const summary = await transact(db, ctx, async (tx, scope) => {
    await tx.query(`SET search_path=pg_catalog,torchling_governance,public,pg_temp;
SET app.org_id='company'; SET app.user_id='admin'; SET app.space_id='shared'; SET app.rls_bypass='off';
INSERT INTO public.organization(id,name,slug,"createdAt") VALUES('company','Test','company',now());
INSERT INTO public.spaces(id,"organizationId",name) VALUES('shared','company','Shared');
INSERT INTO company_workspaces(org,shared) VALUES('company','shared');
SELECT bind_company_domain('company');
INSERT INTO public."user"(id,name,email,"updatedAt") SELECT u,u,u||'@example.invalid',now() FROM unnest(ARRAY['admin','keeper','next','outside']) u;
INSERT INTO public.member(id,"organizationId","userId",role,"createdAt")
SELECT 'm-'||id,'company',id,CASE WHEN id='admin' THEN 'owner' ELSE 'member' END,now() FROM public."user";
INSERT INTO public.space_members(id,"organizationId","spaceId","userId",role,"createdAt")
SELECT gen_random_uuid()::text,'company','shared',id,'member',now() FROM public."user";
SELECT register_company_human('company',id,true) FROM public."user";
INSERT INTO public.session(id,"userId",token,"expiresAt","updatedAt") SELECT 'session-'||id,id,gen_random_uuid()::text,now()+interval '1 day',now() FROM public."user";
INSERT INTO public.organization_model_connections(id,"organizationId","modelId",provider,label,"secretId",ciphertext)
 VALUES('fake','company','test','test','Test','fixture','dummy');
INSERT INTO enterprise_model_map(org,source,model,connection,alias) VALUES('company','test','test','fake','reply_'||repeat('a',64));
INSERT INTO enterprise_model_roles(org,role,position,connection) VALUES('company','main',0,'fake');`);
    const result = await create(tx, scope, plan);
    const generic = await loadBots(
      [{ name: "Internal", skills: [{ id: "local", name: "local", path: "body.md" }] }],
      base,
    );
    const [extra] = await provisionBots(tx, scope, generic);
    assert.equal(extra.authorized, false);
    const count = async (sql) => (await tx.query(sql)).rowCount;
    assert.equal(
      await count("SELECT FROM a_project_public_bots WHERE external_publish_authorized"),
      8,
    );
    assert.equal(
      await count(
        "SELECT FROM a_public_bot_task_policy WHERE bot_scope='project_public' AND strict_task_mode",
      ),
      8,
    );
    assert.equal(
      await count(
        "SELECT FROM a_external_service_clients WHERE status='draft' AND canary_percent=0 AND review_routes<>'{}'",
      ),
      4,
    );
    assert.equal(
      await count("SELECT FROM a_org_linked_public_bots WHERE source_file_space_id IS NULL"),
      8,
    );
    assert.equal(await count("SELECT FROM public_bot_catalog"), 0);
    assert.equal(
      await count(
        "SELECT FROM space_grants g JOIN a_project_public_bots p ON p.bot_id=g.subject_id WHERE g.subject_type='bot' AND g.role='access'",
      ),
      5,
    );
    assert.equal(
      await count(
        `SELECT FROM public.bots b JOIN a_project_public_bots p ON p.bot_id=b.id WHERE b."computerId" IS NOT NULL`,
      ),
      0,
    );
    assert.equal(
      await count("SELECT FROM visible_workspaces('company','outside') WHERE kind='project'"),
      0,
    );
    assert.equal(
      await count("SELECT FROM visible_workspaces('company','next') WHERE kind='project'"),
      1,
    );
    assert.equal(
      await count(
        "SELECT FROM torchling_projects.defaults d JOIN a_project_public_bots p ON p.bot_id=d.bot",
      ),
      0,
    );
    await assert.rejects(create(tx, scope, plan), /Project already exists/);
    return result;
  });
  assert.equal(summary.mode, "dry-run");
  assert.ok(summary.bots.every((b) => b.botId !== summary.coordinatorId));
  assert.equal((await db.query("SELECT FROM public.organization WHERE id='company'")).rowCount, 0);
});
