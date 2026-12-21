import { randomUUID } from "node:crypto";
import { check, org } from "../rehearsal/clone.mjs";

// Aggregate before the local reviewer role fixture. Never enumerate recipients or identities.
export async function baseline(ctx, id) {
  return ctx.one(
    `WITH target AS (
 SELECT owner.platform_account_id AS beneficiary,applicant.principal_id AS author,owner.principal_id AS owner,
 p.organization_id AS domain,w.applicant AS publisher,r.recipients
 FROM torchling_governance.principals p
 JOIN torchling_governance.principals owner ON owner.principal_id=p.owner_id
 JOIN torchling_governance.rakazo_organization_binding binding ON binding.organization_id=p.organization_id AND binding.platform_organization_id=$1
 JOIN torchling_governance.principals applicant ON applicant.organization_id=p.organization_id AND applicant.kind='human' AND applicant.platform='rakazo' AND applicant.platform_account_id=$2
 JOIN torchling_governance.representative_posts r ON r.bot=p.bot_id
 JOIN torchling_governance.workspace_requests w ON w.id=r.request AND w.org=$1 AND w.result_id=p.bot_id AND w.state='approved'
 WHERE p.principal_id=$3
 ), admins AS (
 SELECT t.recipients IS NULL OR u.id=ANY(t.recipients) OR u.id=t.publisher AS eligible
 FROM target t JOIN public.member m ON m."organizationId"=$1 AND m.role IN ('owner','admin')
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN public.space_members sm ON sm."userId"=u.id AND sm."spaceId"=$4 AND sm."organizationId"=$1 AND sm.role IN ('member','owner')
 LEFT JOIN torchling_governance.principals reviewer ON reviewer.platform_account_id=u.id AND reviewer.organization_id=t.domain AND reviewer.kind='human' AND reviewer.platform='rakazo'
 WHERE u.id<>$2 AND u.id<>t.beneficiary AND (reviewer.principal_id IS NULL OR reviewer.status='active')
 AND EXISTS(SELECT FROM torchling_governance.visible_workspaces($1,u.id) v WHERE v.id=$4)
 AND NOT EXISTS(SELECT FROM torchling_governance.appointment_people p JOIN torchling_governance.appointment_people incompat ON incompat.person_id=p.person_id WHERE p.principal_id=reviewer.principal_id AND incompat.principal_id IN (t.author,t.owner))
 )
 SELECT EXISTS(SELECT FROM target WHERE recipients IS NOT NULL) AS restricted,count(*)::int AS independent,count(*) FILTER(WHERE eligible)::int AS eligible FROM admins`,
    [org, ctx.uid, id, ctx.shared],
  );
}

// Same directory mapping and audience rules as the real post. Construct an
// independent synthetic post instead of changing anyone's existing audience.
export async function control(ctx, reviewer) {
  const { uid, db, one } = ctx;
  const bot = randomUUID(),
    request = randomUUID(),
    registration = randomUUID();
  await db.query("BEGIN");
  try {
    const { space } = await one(
      "SELECT torchling_governance.reserve_public_bot_space($1,$2) AS space",
      [org, bot],
    );
    await db.query(
      `INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt") VALUES($1,$2,$3,'R13','blue',now())`,
      [bot, space, uid],
    );
    await db.query(
      `INSERT INTO public.threads(id,"spaceId","userId","botId") VALUES($1,$2,$3,$4)`,
      [randomUUID(), space, uid, bot],
    );
    await db.query(
      `INSERT INTO torchling_governance.workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,state,result_id)
   VALUES($1,$2,$3,'bot',$4,'{}','{}','R13 fixture','approved',$4)`,
      [request, org, uid, bot],
    );
    await db.query(
      `INSERT INTO torchling_governance.representative_posts(bot,request,recipients) VALUES($1,$2,ARRAY[$3]::text[])`,
      [bot, request, reviewer],
    );
    // Server-only random placeholder for the admission FK, never returned or used for sign-in.
    await db.query(
      `INSERT INTO public.api_keys(id,"referenceId",key,"createdAt","updatedAt") VALUES($1,$2,gen_random_uuid()::text,now(),now())`,
      [registration, uid],
    );
    const row = await one(
      `INSERT INTO torchling_governance.principals(organization_id,kind,platform,platform_account_id,bot_id,owner_id,verification_reference)
   SELECT b.organization_id,'public_ai','rakazo',$1,$2,p.principal_id,'R13'
   FROM torchling_governance.rakazo_organization_binding b JOIN torchling_governance.principals p ON p.organization_id=b.organization_id AND p.platform_account_id=$3 AND p.kind='human' AND p.platform='rakazo' AND p.status='active' WHERE b.platform_organization_id=$4 RETURNING principal_id AS id`,
      [registration, bot, uid, org],
    );
    check(row?.id, "synthetic appointment fixture");
    await db.query("COMMIT");
    return row.id;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
