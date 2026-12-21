import { randomUUID } from "node:crypto";
import { check, session } from "./local.mjs";

export async function catalog(db) {
  await session(db, false, async (c) => {
    await c.query(`INSERT INTO public.session(id,"userId","activeOrganizationId","expiresAt",token,"updatedAt")
    SELECT 'acl-catalog-'||i,u.id,'tl3-local',now()+interval '1 hour',gen_random_uuid()::text,now() FROM generate_series(0,1) i
    JOIN public."user" u ON u.email='tester'||i||'@example.invalid';
    UPDATE public.member m SET role='admin' WHERE m."organizationId"='tl3-local' AND m.role='member'
     AND m."userId"=(SELECT "userId" FROM public.session WHERE id='acl-catalog-1')`);
  });
  const call = async (n, home, sql, args = []) =>
    session(db, true, async (c) => {
      const sid = "acl-catalog-" + n;
      await c.query("BEGIN");
      await c.query(
        `SELECT set_config('app.user_id',h.uid,true),set_config('app.space_id',CASE WHEN $2 THEN h.space ELSE cw.shared END,true),
     set_config('app.rls_bypass','off',true) FROM torchling_governance.personal_workspaces h
     JOIN torchling_governance.company_workspaces cw ON cw.org=h.org
     JOIN public.session s ON s."userId"=h.uid WHERE s.id=$1 AND h.org='tl3-local'`,
        [sid, home],
      );
      const {
        rows: [r],
      } = await c.query(sql, [sid, ...args]);
      await c.query("COMMIT");
      return r;
    });
  const request = async () => {
    const id = randomUUID();
    const r = await call(
      0,
      false,
      `WITH x AS(SELECT * FROM torchling_governance.gov_subjects($1)
       WHERE "positionId" IS NULL ORDER BY name,id LIMIT 1),
     v AS (SELECT * FROM torchling_governance.gov_positions($1,NULL) LIMIT 1)
    SELECT torchling_governance.gov_transition($1,jsonb_build_object('id',$2::uuid,'action','request','target',x.id,
     'operation','appoint','baseVersion',x.version,'position',v.id,'reason','fixture','validUntil',floor(extract(epoch FROM now()))+120),
     repeat('b',64),gen_random_uuid())->>'state'='requested' AS ok FROM x,v`,
      [id],
    );
    check(r?.ok, "catalog appointment request");
    return id;
  };
  const reject = await request(),
    approve = await request();
  const diagnostic = await session(
    db,
    false,
    async (c) =>
      (
        await c.query(
          `SELECT
   a.space_id=c.shared AS shared, h.space<>c.shared AS separate_home,
   EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=a.space_id AND sm."userId"=s."userId" AND sm.role IN ('owner','member')) AS reviewer_shared,
   EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=a.space_id AND sm."userId"=app.platform_account_id AND sm.role IN ('owner','member')) AS applicant_shared,
   EXISTS(SELECT FROM torchling_governance.visible_workspaces(c.org,app.platform_account_id) x WHERE x.id=a.space_id) AS applicant_visible,
   app.status='active' AS applicant_active,
   p.owner_id=a.requested_by AS owner_applicant,
   rp.bot IS NOT NULL AS representative,
   (rp.recipients IS NULL OR s."userId"=ANY(rp.recipients) OR w.applicant=s."userId") IS TRUE AS reviewer_audience,
   EXISTS(SELECT FROM torchling_governance.public_bot_catalog cat WHERE cat.org=c.org AND cat.bot=p.bot_id AND cat.catalog=a.space_id) AS mapped,
   EXISTS(SELECT FROM torchling_governance.principals x WHERE x.platform_account_id=s."userId" AND x.kind='human' AND x.status='active') AS registered
   FROM torchling_governance.appointments a JOIN torchling_governance.principals p ON p.principal_id=a.target
   JOIN torchling_governance.principals app ON app.principal_id=a.requested_by
   LEFT JOIN torchling_governance.representative_posts rp ON rp.bot=p.bot_id
   LEFT JOIN torchling_governance.workspace_requests w ON w.id=rp.request AND w.state='approved'
   JOIN public.session s ON s.id='acl-catalog-1'
   JOIN torchling_governance.company_workspaces c ON c.org=s."activeOrganizationId"
   JOIN torchling_governance.personal_workspaces h ON h.org=c.org AND h.uid=s."userId"
   WHERE a.id=$1`,
          [approve],
        )
      ).rows[0],
  );
  console.log("catalog checks", diagnostic);
  check(
    diagnostic.shared &&
      diagnostic.separate_home &&
      diagnostic.reviewer_shared &&
      diagnostic.applicant_shared &&
      diagnostic.applicant_visible &&
      diagnostic.applicant_active &&
      diagnostic.representative &&
      diagnostic.mapped &&
      !diagnostic.reviewer_audience,
    "expected restricted catalog sample",
  );
  for (const home of [false, true]) {
    const r = await call(
      1,
      home,
      `SELECT (SELECT admin FROM torchling_governance.gov_identity($1)) AS admin,
   EXISTS(SELECT FROM torchling_governance.gov_requests($1,'pending',NULL,NULL) x WHERE x->>'id'=$2::text) AS queue,
   EXISTS(SELECT FROM torchling_governance.gov_requests($1,NULL,NULL,$2::uuid)) AS detail`,
      [approve],
    );
    console.log("catalog", home ? "personal" : "shared", r);
    check(r?.admin && !r.queue && !r.detail, "restricted catalog must stay hidden");
  }
  for (const [action, id] of [
    ["reject", reject],
    ["approve", approve],
  ]) {
    const r = await call(
      1,
      true,
      `SELECT torchling_governance.gov_transition($1,jsonb_build_object('id',$2::uuid,'action',$3::text,'digest',repeat('b',64)),NULL,gen_random_uuid()) AS result`,
      [id, action],
    );
    console.log("catalog action", action, r.result.state ?? r.result.error);
    check(r.result.status === 404 && r.result.error === "UNAVAILABLE", "catalog action must fail");
  }
  await session(db, false, async (c) => {
    const {
      rows: [r],
    } = await c.query(
      `SELECT count(*)=2 AND bool_and(r.state='requested')
     AND count(*) FILTER(WHERE e.reason='UNAVAILABLE')=2 AS ok
      FROM torchling_governance.appointments r JOIN torchling_governance.appointment_audit e ON e.request_id=r.id
      WHERE r.id=ANY($1::uuid[]) AND e.action IN ('approve','reject')`,
      [[reject, approve]],
    );
    check(r.ok, "restricted denials audited without updates");
  });
}
