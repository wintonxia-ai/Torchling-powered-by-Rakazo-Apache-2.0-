import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { check, checkName, verifyOwner, withRuntime } from "../acl/local.mjs";
import { seedWave1Builtins } from "./seed.mjs";
import { adapters, api, db, probe } from "./test-workspace.mjs";

const { engineeringGuide, mountSkillCenter } = api;
const { skillReadFromTool } = adapters;
const { createDb, runAsTenant, skillEngineeringGuide } = db;
const { packagedGuide: releases } = probe;
const { Hono } = createRequire(new URL("../../../../apps/api/package.json", import.meta.url))(
  "hono",
);
const sha = (text) => createHash("sha256").update(text).digest("hex");

function readers(prisma, home) {
  const actor = { userId: home.userId, spaceId: home.spaceId };
  const app = new Hono();
  app.onError(() => new Response(null, { status: 500 }));
  mountSkillCenter(app, prisma, "https://example.invalid", async () => ({ actor }));
  const read = (db = prisma) =>
    runAsTenant(actor, () =>
      skillReadFromTool(
        db,
        actor,
        { name: "torchling/skill-engineering" },
        { runId: "guide-test", botId: home.botId },
        true,
      ),
    );
  const preview = () =>
    runAsTenant(actor, () => app.request("/api/v1/torchling/skill-center?guide=1"));
  return {
    read,
    preview,
    async expectSelected(digest) {
      let actual;
      await read({
        async $queryRaw(...args) {
          const rows = await prisma.$queryRaw(...args);
          actual = rows[0]?.content === null ? null : sha(rows[0].content);
          return rows;
        },
      });
      check(actual === digest, "raw guide source");
      console.log("selected SQL digest", actual);
    },
    async expectBoth(label, content) {
      const result = await read();
      check(result.content === content, `${label} skill_read`);
      const response = await preview();
      check(response.status === 200, `${label} API ${response.status}`);
      check((await response.json()).content === content, `${label} API body`);
      console.log("skill_read + API", label, sha(content));
    },
    async expectDenied(label) {
      const result = await read();
      check(result.error && !("content" in result), label);
      console.log("denied", label);
    },
  };
}

async function verifyUpgrade(client, db, home, api, method) {
  const current = releases.digests.at(-1);
  const previous = "synthetic previous release";
  const old = sha(previous);
  const blank = " \t\n\u00a0\u3000\ufeff";
  const local = "  local guide\n";
  const unknown = "same title, unknown release\n";
  const insert = (title, text, date) =>
    client.query(
      `INSERT INTO torchling_governance.skill_center_guides(org,digest,title,content,imported_at)
     VALUES($1,$2,$3,$4,$5)`,
      [home.org, sha(text), title, text, date],
    );
  // The repository has one approved digest. Extend only this test process's
  // in-memory history to represent a previous release. Never edit the manifest.
  releases.digests.unshift(old);
  try {
    await client.query(
      "DELETE FROM torchling_governance.skill_center_guides WHERE org=$1 AND digest=$2",
      [home.org, current],
    );
    await insert("blank", blank, "2100-02-01");
    await api.expectBoth("blank only", method);
    await insert(releases.title, previous, "2100-01-01");
    await api.expectBoth("previous only", method);
    await api.expectSelected(null);
    const seed = () => seedWave1Builtins(client, db, home.org);
    check((await seed()).guideInserted === 1, "upgrade insert");
    check((await seed()).guideInserted === 0, "upgrade replay");
    await api.expectBoth("upgrade", method);
    await api.expectSelected(current);
    await insert("local", local, "2001-01-01");
    await api.expectBoth("custom over upgrade", skillEngineeringGuide(local));
    await insert(releases.title, unknown, "2002-01-01");
    await seed();
    await api.expectBoth("unknown title match", skillEngineeringGuide(unknown));
    await api.expectSelected(sha(unknown));
    const {
      rows: [row],
    } = await client.query(
      `SELECT count(*)::int n, bool_and(digest=encode(sha256(convert_to(content,'UTF8')),'hex')) intact,
          count(*) FILTER (WHERE digest=$2 AND imported_at='2100-01-01')::int history
       FROM torchling_governance.skill_center_guides WHERE org=$1`,
      [home.org, old],
    );
    assert.deepEqual(row, { n: 5, intact: true, history: 1 });
    await client.query(
      "DELETE FROM torchling_governance.skill_center_guides WHERE org=$1 AND digest=ANY($2::text[])",
      [home.org, [old, sha(blank), sha(local), sha(unknown)]],
    );
  } finally {
    releases.digests.shift();
  }
}

const second = {
  org: "guide-org",
  userId: "guide-user",
  spaceId: "guide-space",
  botId: "guide-bot",
};

async function secondCompany(client) {
  // Every modified user, bot and space below is created here, on the disposable clone.
  await client.query(`
    INSERT INTO public.organization(id,name,slug,"createdAt") VALUES ('guide-org','Guide','guide-org',now());
    INSERT INTO public.spaces(id,name,"organizationId") VALUES
      ('guide-shared','shared','guide-org'),('guide-space','private','guide-org');
    INSERT INTO torchling_governance.company_workspaces(org,shared) VALUES ('guide-org','guide-shared');
    INSERT INTO public."user"(id,name,email,"updatedAt") VALUES ('guide-user','Guide','guide-user@example.invalid',now());
    INSERT INTO public.member(id,"userId","organizationId",role,"createdAt")
      VALUES ('guide-member','guide-user','guide-org','member',now());
    INSERT INTO public.space_members(id,"userId","spaceId","organizationId","createdAt")
      VALUES ('guide-membership','guide-user','guide-space','guide-org',now()) ON CONFLICT DO NOTHING;
    INSERT INTO public.bots(id,name,color,"spaceId","userId","updatedAt")
      VALUES ('guide-bot','Guide','blue','guide-space','guide-user',now());
    INSERT INTO torchling_governance.ai_organizations(org,owner_id,space_id,leader,kind,name,charter,request_id)
      VALUES ('guide-org','guide-user','guide-space','guide-bot','custom','Guide','fixture',gen_random_uuid());
  `);
}

async function permissionDenied(fn) {
  await assert.rejects(fn, (e) =>
    [e.code, e.meta?.code, e.meta?.driverAdapterError?.cause?.originalCode].includes("42501"),
  );
}

async function verifyScope(client, db, home, prisma, pool, method) {
  await secondCompany(client);
  await assert.rejects(seedWave1Builtins(client, db), /registered company/);
  const api = readers(prisma, second);
  await api.expectDenied("same Bot in wrong company");
  process.env.TORCHLING_COMPANY_WORKSPACE_ORG = second.org;
  try {
    const seed = () => seedWave1Builtins(client, db, second.org);
    await api.expectBoth("other company missing", method);
    check(
      (await seed()).guideInserted === 1 && (await seed()).guideInserted === 0,
      "targeted company",
    );
    await api.expectBoth("other company seeded", method);
    await readers(prisma, home).expectDenied("first company under second policy");
    for (const [label, table, condition, set, reset] of [
      [
        "inactive user",
        '"user"',
        "id='guide-user'",
        '"deactivatedAt"=now()',
        '"deactivatedAt"=NULL',
      ],
      ["archived Bot", "bots", "id='guide-bot'", '"archivedAt"=now()', '"archivedAt"=NULL'],
      [
        "disabled tool",
        "bots",
        "id='guide-bot'",
        `"disabledBuiltinTools"=ARRAY['skill_read']`,
        `"disabledBuiltinTools"='{}'`,
      ],
      ["paused space", "spaces", "id='guide-space'", '"pausedAt"=now()', '"pausedAt"=NULL'],
      ["deleting space", "spaces", "id='guide-space'", '"deletingAt"=now()', '"deletingAt"=NULL'],
    ]) {
      const change = (value) =>
        client.query(`UPDATE public.${table} SET ${value} WHERE ${condition}`);
      check((await change(set)).rowCount === 1, `${label} fixture`);
      await api.expectDenied(label);
      await change(reset);
      check((await api.read()).content === method, `${label} restored`);
    }
    await permissionDenied(() =>
      pool.query("UPDATE torchling_governance.skill_center_guides SET title=title WHERE false"),
    );
    check(
      (
        await client.query(
          `DELETE FROM public.space_members WHERE "spaceId"='guide-space' AND "userId"='guide-user'`,
        )
      ).rowCount === 1,
      "membership fixture",
    );
    await api.expectDenied("space nonmember");
    await client.query("DELETE FROM public.member WHERE id='guide-member'");
    await api.expectDenied("company nonmember");
  } finally {
    process.env.TORCHLING_COMPANY_WORKSPACE_ORG = home.org;
  }
  const original = readers(prisma, home);
  await original.expectBoth("first company preserved", skillEngineeringGuide("local method\n"));
  await client.query("REVOKE SELECT ON torchling_governance.skill_center_guides FROM rakazo_app");
  await permissionDenied(original.read);
  check((await original.preview()).status === 403, "API guide ACL");
  console.log("application SQL update/read 42501 and API 403 passed");
  await client.query(
    "ALTER TABLE torchling_governance.skill_center_guides RENAME TO guide_fixture_hidden",
  );
  const legacy = await original.preview();
  check(
    legacy.status === 200 &&
      (await legacy.json()).content === skillEngineeringGuide(engineeringGuide),
    "legacy API without guide schema",
  );
  console.log("legacy API without guide schema passed");
}

export async function verifyGuides(client, db, home, method, phase) {
  checkName(db);
  await verifyOwner(client, db);
  await withRuntime(db, createDb, async ({ prisma, pool }) => {
    if (phase === "upgrade") await verifyUpgrade(client, db, home, readers(prisma, home), method);
    else await verifyScope(client, db, home, prisma, pool, method);
  });
}
