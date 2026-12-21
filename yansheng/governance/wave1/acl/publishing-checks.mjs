import assert from "node:assert/strict";
import { check } from "./local.mjs";
import { runAsTenant } from "./runtime.test-support.mjs";

export async function publishing(pool, actor) {
  const tenant = (scope, sql, args = []) => runAsTenant(scope, () => pool.query(sql, args));
  const {
    rows: [pub],
  } = await pool.query(
    `SELECT c.bot,c.space AS "spaceId" FROM torchling_governance.public_bot_catalog c
  JOIN public.bots b ON b.id=c.bot AND b."archivedAt" IS NULL
  LEFT JOIN torchling_governance.representative_posts r ON r.bot=c.bot
  LEFT JOIN torchling_governance.workspace_requests w ON w.id=r.request
  WHERE c.org=$1 AND (r.recipients IS NULL OR $2=ANY(r.recipients) OR w.applicant=$2)
  ORDER BY c.bot LIMIT 1`,
    [actor.org, actor.userId],
  );
  check(pub, "public catalog fixture");
  const {
    rows: [other],
  } = await pool.query(
    `SELECT "userId" FROM public.member WHERE "organizationId"=$1 AND role='member'
  AND NOT EXISTS(SELECT FROM torchling_governance.workspace_requests w WHERE w.result_id=$2 AND w.applicant="userId") LIMIT 1`,
    [actor.org, pub.bot],
  );
  check(other, "member fixture");
  const post = `INSERT INTO torchling_governance.workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,authority_epoch)
   VALUES(gen_random_uuid(),$1,$2,'bot','acl-bot','{"name":"acl-test","representative":true}','{}','fixture',NULL) RETURNING id`;
  for (const [org, user] of [
    ["foreign", actor.userId],
    [actor.org, other.userId],
  ])
    await assert.rejects(() => tenant(actor, post, [org, user]), { code: "42501" });
  const {
    rows: [proposal],
  } = await tenant(actor, post, [actor.org, actor.userId]);
  check(proposal, "pending Bot");
  await assert.rejects(
    () =>
      tenant(
        actor,
        "UPDATE torchling_governance.workspace_requests SET state='approved' WHERE id=$1",
        [proposal.id],
      ),
    { code: "42501" },
  );
  const project = `INSERT INTO torchling_governance.workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,authority_epoch)
   VALUES(gen_random_uuid(),$1,$2,'project',$3,'{"name":"Fixture","origin":"proposal"}',$4,'fixture',NULL) RETURNING id`;
  const ref = "proposal:" + JSON.stringify([actor.userId, "fixture"]);
  await assert.rejects(() => tenant(actor, project, [actor.org, actor.userId, ref, ["foreign"]]), {
    code: "42501",
  });
  check(
    (await tenant(actor, project, [actor.org, actor.userId, ref, [other.userId]])).rowCount === 1,
    "project proposal",
  );
  const context = { userId: actor.userId, spaceId: pub.spaceId };
  const publish = `INSERT INTO torchling_governance.bot_specs(publisher,title,payload) VALUES($1,'fixture','{"a":1}') RETURNING id,version`;
  const edit = `UPDATE torchling_governance.bot_specs SET title='updated',payload='{"a":2}',version=version+1
    WHERE publisher=$1 AND id=$2 AND version=$3 AND active RETURNING id,version`;
  for (const invalid of [
    actor,
    { ...context, userId: other.userId },
    { ...context, userId: "foreign" },
  ])
    await assert.rejects(() => tenant(invalid, publish, [pub.bot]), { code: "42501" });
  const {
    rows: [spec],
  } = await tenant(context, publish, [pub.bot]);
  check(spec.version === 1, "initial spec");
  const args = [pub.bot, spec.id, 1];
  await assert.rejects(() => tenant({ ...context, userId: other.userId }, edit, args), {
    code: "42501",
  });
  await assert.rejects(
    () =>
      tenant(context, "UPDATE torchling_governance.bot_specs SET active=false WHERE id=$1", [
        spec.id,
      ]),
    { code: "42501" },
  );
  check((await tenant(context, edit, args)).rows[0]?.version === 2, "edited spec");
  check((await tenant(context, edit, args)).rowCount === 0, "optimistic lock");
  console.log(
    "Bot + project proposals, self decision denied, spec v1 to v2, stale and foreign writes rejected",
  );
}
