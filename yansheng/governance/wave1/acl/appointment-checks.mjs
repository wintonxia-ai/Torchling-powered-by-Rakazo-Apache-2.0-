import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { check, session } from "./local.mjs";

export async function appointmentReads(db, stage, legacy) {
  await session(db, true, async (c) => {
    const { rows } =
      await c.query(`SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
      EXISTS(SELECT FROM pg_policy p WHERE p.polrelid=c.oid) AS policy,
      has_table_privilege(current_user,c.oid,'SELECT') AS table_read,
      has_any_column_privilege(current_user,c.oid,'SELECT') AS column_read,
      EXISTS(SELECT FROM aclexplode(c.relacl) x WHERE x.grantee=current_user::regrole AND x.privilege_type='SELECT') AS direct,
      EXISTS(SELECT FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) x
        WHERE a.attrelid=c.oid AND x.grantee=current_user::regrole AND x.privilege_type='SELECT') AS explicit_column
      FROM pg_class c WHERE c.oid IN ('torchling_governance.appointments'::regclass,
        'torchling_governance.appointment_audit'::regclass) ORDER BY c.relname`);
    check(rows.length === 2, "both appointment relations");
    for (const row of rows) {
      check(
        !row.rls && !row.forced && !row.policy && !row.explicit_column,
        "appointment metadata drift",
      );
      check(
        row.table_read === row.direct && row.direct === row.column_read && (legacy || !row.direct),
        "legacy or restricted grants",
      );
      const read = () =>
        c.query(
          row.relname === "appointments"
            ? "SELECT EXISTS(SELECT FROM torchling_governance.appointments WHERE id IS NOT NULL) AS present"
            : "SELECT EXISTS(SELECT FROM torchling_governance.appointment_audit WHERE trace_id IS NOT NULL) AS present",
        );
      if (row.direct) check(typeof (await read()).rows[0].present === "boolean", "boolean only");
      else await assert.rejects(read, { code: "42501" });
      console.log(
        stage,
        row.relname,
        row.direct
          ? "direct table SELECT, boolean query allowed"
          : "no table or column SELECT, 42501",
        "no policy or explicit column grant",
      );
    }
  });
}

export async function appointments(db) {
  await session(db, false, async (owner) => {
    // Use only the local synthetic catalog. No live session, token or key is read.
    await owner.query(`
    CREATE TEMP TABLE wave_actors AS
      SELECT row_number() OVER(ORDER BY u.email) AS n,h.uid,h.space,c.shared
      FROM torchling_governance.personal_workspaces h JOIN torchling_governance.company_workspaces c ON c.org=h.org
      JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
      JOIN public.space_members sm ON sm."userId"=h.uid AND sm."spaceId"=c.shared AND sm.role IN ('member','owner')
      WHERE h.org='tl3-local' AND u.email ~ '^tester[0-3]@example[.]invalid$'
      ORDER BY u.email LIMIT 4;
    UPDATE public.member m SET role=CASE WHEN a.n=4 THEN 'member' ELSE 'admin' END
      FROM wave_actors a WHERE m."userId"=a.uid AND m."organizationId"='tl3-local';
    INSERT INTO public.session(id,"userId","activeOrganizationId","expiresAt",token,"updatedAt")
     SELECT 'acl-appt-'||n,uid,'tl3-local',now()+interval '1 hour',gen_random_uuid()::text,now() FROM wave_actors;
    INSERT INTO torchling_governance.principals(organization_id,kind,platform,platform_account_id,verification_reference)
     SELECT 'yansheng','human','rakazo',uid,'acl-appointment' FROM wave_actors WHERE n<>2 ON CONFLICT DO NOTHING;
    UPDATE torchling_governance.principals SET status='active' WHERE verification_reference='acl-appointment' AND kind='human';
    INSERT INTO public.api_keys(id,"referenceId",key,"createdAt","updatedAt")
     SELECT 'acl-appt-key',uid,gen_random_uuid()::text,now(),now() FROM wave_actors WHERE n=3;
    INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt")
     SELECT 'acl-appt-bot',torchling_governance.reserve_public_bot_space('tl3-local','acl-appt-bot'),uid,'Synthetic','blue',now()
      FROM wave_actors WHERE n=3;
    INSERT INTO public.threads(id,"spaceId","userId","botId")
     SELECT 'acl-appt-thread',"spaceId","userId",id FROM public.bots WHERE id='acl-appt-bot';
    INSERT INTO torchling_governance.principals(organization_id,kind,platform,platform_account_id,bot_id,owner_id,verification_reference)
     SELECT 'yansheng','public_ai','rakazo','acl-appt-key','acl-appt-bot',p.principal_id,'acl-appointment'
     FROM wave_actors w JOIN torchling_governance.principals p ON p.platform_account_id=w.uid AND p.kind='human'
      AND p.platform='rakazo' AND p.status='active' WHERE w.n=3;
    INSERT INTO torchling_governance.position_versions(id,code,revision,name,goal,responsibilities,exclusions,reports_to,tasks,operations,requires_approval,deliverables,owner_id)
     SELECT gen_random_uuid(),'acl-appointment',1,'Synthetic','Synthetic','Test','Test',p.principal_id,ARRAY['fixture'],
       '[{"resource":"project-draft","tool":"drafts","action":"append"}]'::jsonb,'{}',ARRAY['notes'],p.principal_id
     FROM wave_actors w JOIN torchling_governance.principals p ON p.platform_account_id=w.uid
       AND p.kind='human' AND p.platform='rakazo' WHERE w.n=3;`);
    const { rows: people } = await owner.query(
      "SELECT n::int,uid,space,shared FROM wave_actors ORDER BY n",
    );
    check(people.length === 4, "four synthetic employees");
    const {
      rows: [refs],
    } = await owner.query(`SELECT p.principal_id AS target,v.id AS position
    FROM torchling_governance.principals p CROSS JOIN torchling_governance.position_versions v
    WHERE p.bot_id='acl-appt-bot' AND v.code='acl-appointment'`);
    check(refs, "appointment setup");
    const call = async (n, space, query, args = []) =>
      session(db, true, async (c) => {
        await c.query("BEGIN");
        const current = people[n - 1];
        await c.query(
          "SELECT set_config('app.rls_bypass','off',true),set_config('app.user_id',$1,true),set_config('app.space_id',$2,true)",
          [current.uid, space],
        );
        const { rows } = await c.query(query, ["acl-appt-" + n, ...args]);
        check(
          (await c.query("SELECT current_setting('app.space_id')=$1 AS ok", [space])).rows[0].ok,
          "scope restored",
        );
        await c.query("COMMIT");
        return rows;
      });
    const catalog = people[0].shared;
    const home = (n) => people[n - 1].space;
    const step = async (n, space, cmd, digest = null) =>
      (
        await call(
          n,
          space,
          "SELECT torchling_governance.gov_transition($1,$2::jsonb,$3,gen_random_uuid()) AS result",
          [JSON.stringify(cmd), digest],
        )
      )[0].result;
    const propose = async () => {
      const id = randomUUID(),
        digest = id.replaceAll("-", "").repeat(2);
      const r = await step(
        1,
        catalog,
        {
          id,
          action: "request",
          operation: "appoint",
          ...refs,
          baseVersion: 0,
          reason: "isolated",
          validUntil: Math.floor(Date.now() / 1000) + 180,
        },
        digest,
      );
      check(r.state === "requested", "appointment requested");
      return { id, digest };
    };
    const visible = async (n, space, id, queue = null) =>
      (
        await call(
          n,
          space,
          "SELECT 1 FROM torchling_governance.gov_requests($1,$2,NULL,$3) x WHERE x->>'id'=$4",
          [queue, queue ? null : id, id],
        )
      ).length === 1;
    const first = await propose();
    check(
      (await visible(2, home(2), first.id, "pending")) && (await visible(2, home(2), first.id)),
      "personal queue and detail",
    );
    check(
      !(await visible(4, home(4), first.id)) && !(await visible(2, home(1), first.id)),
      "member and other private space",
    );
    for (const [n, space, action] of [
      [1, catalog, "approve"],
      [3, home(3), "approve"],
      [2, home(2), "withdraw"],
      [4, home(4), "approve"],
    ]) {
      const r = await step(n, space, { ...first, action });
      check([403, 404].includes(r.status), "self, beneficiary, foreign withdrawal or non-admin");
    }
    check(
      (await step(2, home(2), { ...first, action: "reject" })).state === "rejected",
      "rejection",
    );
    const second = await propose();
    check(
      (await step(1, catalog, { ...second, action: "withdraw" })).state === "withdrawn",
      "withdrawal",
    );
    const third = await propose();
    await owner.query(
      `UPDATE public.session SET "activeOrganizationId"='acl-foreign' WHERE id='acl-appt-2'`,
    );
    check(
      !(await visible(2, home(2), third.id)) &&
        (await step(2, home(2), { ...third, action: "approve" })).status === 403,
      "foreign session",
    );
    await owner.query(
      `UPDATE public.session SET "activeOrganizationId"='tl3-local' WHERE id='acl-appt-2'`,
    );
    // Only one governance domain exists in this schema. Remove the matching
    // binding in this isolated fixture to test an unmatched organization.
    await owner.query(
      "UPDATE torchling_governance.rakazo_organization_binding SET platform_organization_id='acl-unmatched' WHERE platform_organization_id='tl3-local'",
    );
    check(
      !(await visible(2, home(2), third.id)) &&
        (await step(2, home(2), { ...third, action: "approve" })).status === 403,
      "unmatched domain",
    );
    await owner.query(
      "UPDATE torchling_governance.rakazo_organization_binding SET platform_organization_id='tl3-local' WHERE platform_organization_id='acl-unmatched'",
    );
    await owner.query(
      "UPDATE public.member SET role='member' WHERE \"userId\"=$1 AND \"organizationId\"='tl3-local'",
      [people[1].uid],
    );
    check(
      !(await visible(2, home(2), third.id)) &&
        (await step(2, home(2), { ...third, action: "approve" })).status === 404,
      "lost reviewer role",
    );
    await owner.query(
      "UPDATE public.member SET role='admin' WHERE \"userId\"=$1 AND \"organizationId\"='tl3-local'",
      [people[1].uid],
    );
    await owner.query('UPDATE public."user" SET "deactivatedAt"=now() WHERE id=$1', [
      people[0].uid,
    ]);
    check(
      !(await visible(2, home(2), third.id)) &&
        (await step(2, home(2), { ...third, action: "approve" })).status === 404,
      "lost applicant",
    );
    await owner.query('UPDATE public."user" SET "deactivatedAt"=NULL WHERE id=$1', [people[0].uid]);
    check(
      (await step(2, home(2), { ...third, action: "approve", digest: "f".repeat(64) })).status ===
        409,
      "proposal conflict",
    );
    const decision = await step(2, home(2), { ...third, action: "approve" });
    check(decision.state === "applied", "apply " + (decision.error || "unavailable"));
    check(
      (await step(2, home(2), { ...third, action: "approve" })).replay === true,
      "approval replay",
    );
    check(await visible(2, home(2), third.id, "processed"), "processed");
    const {
      rows: [audit],
    } = await owner.query(
      `SELECT EXISTS(SELECT FROM torchling_governance.appointments r
    JOIN torchling_governance.public_roster v ON v.request_id=r.id AND v.principal_id=r.target
    WHERE r.id=$1 AND r.state='applied' AND r.space_id=$2 AND r.target=$3 AND v.version=1)
    AND count(*) FILTER(WHERE action='approve' AND reason='ACCEPTED' AND platform_user_id=$4)=1
    AND count(*) FILTER(WHERE action='approve' AND reason='REPLAY')=1
    AND count(*) FILTER(WHERE reason='PROPOSAL_MISMATCH')=1 AS ok
    FROM torchling_governance.appointment_audit WHERE request_id=$1`,
      [third.id, catalog, refs.target, people[1].uid],
    );
    check(audit.ok, "audit and original target");
    await session(db, true, (c) =>
      assert.rejects(
        () =>
          c.query(
            "SELECT FROM torchling_governance.pi_appointment_bot('missing',NULL,'fixture',false)",
          ),
        { code: "42501" },
      ),
    );
    console.log(
      "appointment 4 actors, catalog to personal, queue/detail, reject/withdraw/approve, self, beneficiary, stale, foreign session, unmatched domain, lost role, applicant and replay audit OK",
    );
  });
}
