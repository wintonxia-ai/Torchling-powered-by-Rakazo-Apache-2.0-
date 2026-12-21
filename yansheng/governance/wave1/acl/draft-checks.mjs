import { check, session } from "./local.mjs";
import { consumeDraft, runAsTenant } from "./runtime.test-support.mjs";

export async function drafts(db, pool) {
  check((await consumeDraft(pool)) === null, "draft poll baseline");
  await session(db, false, async (owner) => {
    // Body, verification and credential fixtures are inert. No production service can use this clone.
    await owner.query(`
   INSERT INTO public.api_keys(id,"referenceId",key,"createdAt","updatedAt")
    SELECT 'acl-synthetic-ref',"userId",gen_random_uuid()::text,now(),now() FROM public.bots WHERE id='acl-bot';
   INSERT INTO torchling_governance.principals(organization_id,kind,platform,platform_account_id,status,verification_reference)
    SELECT 'yansheng','human','rakazo',"userId",'pending','acl-fixture' FROM public.bots WHERE id='acl-bot'
    ON CONFLICT DO NOTHING;
   UPDATE torchling_governance.principals SET status='active' WHERE kind='human' AND verification_reference='acl-fixture'
     AND platform_account_id=(SELECT "userId" FROM public.bots WHERE id='acl-bot');
   INSERT INTO torchling_governance.principals(organization_id,kind,platform,platform_account_id,bot_id,owner_id,status,verification_reference)
    SELECT 'yansheng','private_ai','rakazo','acl-synthetic-ref',b.id,p.principal_id,'pending','acl-fixture'
    FROM public.bots b JOIN torchling_governance.principals p ON p.platform_account_id=b."userId" AND p.kind='human'
    AND p.platform='rakazo' AND p.status='active' WHERE b.id='acl-bot';
   UPDATE torchling_governance.principals SET status='active' WHERE bot_id='acl-bot' AND verification_reference='acl-fixture';
   INSERT INTO torchling_governance.project_sources(project_id,public_key_pem,owner_id,state,valid_until)
    SELECT 'acl-draft-project','test-only',owner_id,'active',now()+interval '1 hour'
    FROM torchling_governance.principals WHERE bot_id='acl-bot';
   INSERT INTO torchling_governance.project_grants(principal_id,project_id,task_id,policy_version,approved_by,
     approval_id,approved_at,valid_from,expires_at,operations,prohibitions,deliverables,acceptor_id,revocation_conditions)
    SELECT principal_id,'acl-draft-project','fixture','torchling-isolated-draft-v1',owner_id,gen_random_uuid(),
     now(),now()-interval '1 hour',now()+interval '1 hour','[{"resource":"project-draft","tool":"drafts","action":"append"}]'::jsonb,
     '[]'::jsonb,ARRAY['draft'],owner_id,'fixture' FROM torchling_governance.principals WHERE bot_id='acl-bot';
   INSERT INTO torchling_governance.bot_draft_jobs(trace_id,grant_id,bot_id,user_id,key_id,space_id,project_id,
     task_id,revision,epoch,body,attempts,queued_at)
    SELECT gen_random_uuid(),g.grant_id,b.id,b."userId",'acl-synthetic-ref',b."spaceId",g.project_id,
      CASE WHEN i=2 THEN 'wrong-task' ELSE g.task_id END,g.revision,g.revocation_epoch,'synthetic',CASE WHEN i=3 THEN 3 ELSE 0 END,
      now()+i*interval '1 second'
    FROM public.bots b CROSS JOIN torchling_governance.project_grants g CROSS JOIN generate_series(1,3) i
    WHERE b.id='acl-bot' AND g.project_id='acl-draft-project';
  `);
    const checkCount = async (text, n, label) =>
      check((await owner.query(text)).rowCount === n, label);
    await checkCount(
      "SELECT FROM torchling_governance.bot_draft_jobs WHERE state='queued' AND bot_id='acl-bot'",
      3,
      "synthetic drafts ready",
    );
    try {
      await runAsTenant({ userId: "foreign", spaceId: "foreign" }, () => consumeDraft(pool));
      check(false, "tenant claimed draft");
    } catch (e) {
      if (e.code !== "42501") throw e;
    }
    await checkCount(
      "SELECT FROM torchling_governance.bot_draft_jobs WHERE claim_id IS NULL AND bot_id='acl-bot'",
      3,
      "denial unchanged",
    );
    for (const reason of ["WRITTEN", "TASK_OUT_OF_SCOPE", "WRITE_RETRY_EXHAUSTED"]) {
      const result = await consumeDraft(pool);
      check(
        result?.reason === reason,
        "draft expected " +
          reason +
          " got " +
          String(result?.reason)
            .replace(/[^A-Z_]/g, "")
            .slice(0, 40),
      );
    }
    check((await consumeDraft(pool)) === null, "draft idle");
    await checkCount(
      "SELECT FROM torchling_governance.project_drafts WHERE project_id='acl-draft-project' AND body='synthetic'",
      1,
      "single write",
    );
    await checkCount(
      "SELECT FROM torchling_governance.bot_draft_audit WHERE phase='write' AND bot_id='acl-bot'",
      3,
      "three immutable audits",
    );
    console.log("draft empty, tenant denial, authorized, wrong task and exhausted OK");
  });
}
