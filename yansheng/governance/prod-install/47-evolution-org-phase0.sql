-- Online after 46. Keep archived defaults as historical records, including their request IDs.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=pg_catalog;
DO $install$
BEGIN
 IF current_user <> 'tlowner' OR session_user <> current_user
    OR current_setting('server_version_num')::integer / 10000 <> 15
    OR NOT pg_try_advisory_xact_lock(195326,7632)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('tlowner','rakazo_app','rakazo_stage_a_evolution')
      AND (rolsuper OR rolbypassrls))
    OR NOT EXISTS (SELECT FROM pg_namespace WHERE nspname='torchling_governance' AND nspowner=current_user::regrole)
    OR EXISTS (SELECT FROM pg_class WHERE oid IN ('torchling_governance.ai_organizations'::regclass,
      'torchling_governance.personal_workspaces'::regclass)
      AND (relowner<>current_user::regrole OR NOT relrowsecurity OR NOT relforcerowsecurity))
 THEN RAISE EXCEPTION 'Requires PG15, restricted roles, FORCE RLS and exclusive tlowner installation'; END IF;
END $install$;

ALTER TABLE torchling_governance.ai_organizations ADD COLUMN IF NOT EXISTS paused_at timestamptz;
ALTER TABLE torchling_governance.personal_workspaces
 ADD COLUMN IF NOT EXISTS evolution_init_state text NOT NULL DEFAULT 'active'
 CHECK (evolution_init_state IN ('active','paused','dissolved'));
GRANT SELECT(paused_at) ON torchling_governance.ai_organizations TO rakazo_app,rakazo_stage_a_evolution;
GRANT SELECT(evolution_init_state) ON torchling_governance.personal_workspaces TO rakazo_app;

DO $index$
DECLARE predicate text;
BEGIN
 SELECT pg_get_expr(indpred,indrelid) INTO STRICT predicate FROM pg_index
 WHERE indexrelid='torchling_governance.one_default_evolution'::regclass
 AND indrelid='torchling_governance.ai_organizations'::regclass AND indisunique AND indisvalid;
 IF predicate='is_default' THEN
   DROP INDEX torchling_governance.one_default_evolution;
   CREATE UNIQUE INDEX one_default_evolution ON torchling_governance.ai_organizations(org,owner_id)
     WHERE is_default AND archived_at IS NULL;
 ELSIF predicate IS DISTINCT FROM '(is_default AND (archived_at IS NULL))' THEN
   RAISE EXCEPTION 'Unexpected default organization index';
 END IF;
END $index$;

-- A stale login/repair must not reinsert a default after the owner has dissolved it.
CREATE OR REPLACE FUNCTION torchling_governance.guard_default_evolution()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $guard$
BEGIN
 IF NEW.is_default AND NEW.kind='evolution' AND NEW.archived_at IS NULL THEN
   PERFORM FROM torchling_governance.personal_workspaces h
    WHERE h.org=NEW.org AND h.uid=NEW.owner_id AND h.evolution_init_state='active' FOR SHARE;
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION torchling_governance.guard_default_evolution() FROM PUBLIC;
CREATE OR REPLACE TRIGGER guard_default_evolution BEFORE INSERT OR UPDATE OF is_default ON torchling_governance.ai_organizations
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_default_evolution();

-- Same single-owner and home scope checks as 37. Pausing affects evolution only.
CREATE OR REPLACE VIEW torchling_governance.evolution_owned_targets WITH (security_barrier=true) AS
 SELECT a.id,a.org,a.space_id,a.owner_id,(a.is_default AND a.kind<>'evolution') AS is_default
 FROM torchling_governance.ai_organizations a
 JOIN public.spaces sp ON sp.id=a.space_id AND sp."organizationId"=a.org AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
 JOIN public.space_members sm ON sm."spaceId"=sp.id AND sm."organizationId"=a.org AND sm."userId"=a.owner_id AND sm.role='owner'
 JOIN public.member m ON m."organizationId"=a.org AND m."userId"=a.owner_id AND m.role IN ('member','owner','admin')
 JOIN public."user" u ON u.id=a.owner_id AND u."deactivatedAt" IS NULL
 WHERE current_setting('app.rls_bypass',true)='off' AND a.org=nullif(current_setting('app.org_id',true),'')
 AND a.owner_id=nullif(current_setting('app.user_id',true),'') AND a.service_scope='internal' AND a.archived_at IS NULL AND a.paused_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.space_members other WHERE other."spaceId"=sp.id AND other."userId"<>a.owner_id)
 AND (a.space_id=nullif(current_setting('app.space_id',true),'') OR EXISTS(
   SELECT FROM torchling_governance.personal_workspaces h
   JOIN public.space_members hs ON hs."spaceId"=h.space AND hs."organizationId"=h.org AND hs."userId"=h.uid AND hs.role='owner'
   WHERE h.org=a.org AND h.uid=a.owner_id AND h.space=nullif(current_setting('app.space_id',true),'')
     AND NOT EXISTS(SELECT FROM public.space_members other WHERE other."spaceId"=h.space AND other."userId"<>h.uid)));

-- The existing evolution_pending policy also checks this view on insert.

-- Preserve the original immutable workflow history, run fences, and outbox receipt.
CREATE OR REPLACE FUNCTION torchling_governance.archive_ai_organization(
 company text,sid text,team uuid,expected_revision int,expected_member_revision int,confirm_name text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='3s' AS $$
DECLARE
 actor record; a torchling_governance.ai_organizations; denied constant jsonb:='{"code":"FORBIDDEN"}';
 disabled integer; closed integer; retired text[]:='{}'; detached text[]; stamp timestamptz; target text;
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' THEN RETURN denied; END IF;
 PERFORM FROM public.spaces s JOIN torchling_governance.ai_organizations x
  ON x.space_id=s.id AND x.org=s."organizationId"
  WHERE x.id=$3 AND x.org=company AND x.owner_id=current_setting('app.user_id',true)
  AND s.id=current_setting('app.space_id',true) AND s."deletingAt" IS NULL FOR UPDATE OF s;
 IF NOT FOUND THEN RETURN denied; END IF;
 SELECT * INTO actor FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR actor.org_id IS DISTINCT FROM company THEN
  -- gov_employee excludes paused spaces. Permit only a valid owner's stale receipt.
  IF EXISTS(SELECT FROM torchling_governance.ai_organizations x JOIN public.session ss ON ss."userId"=x.owner_id
    JOIN public."user" u ON u.id=x.owner_id AND u."deactivatedAt" IS NULL
    JOIN public.member m ON m."userId"=u.id AND m."organizationId"=x.org
    WHERE x.id=$3 AND x.archived_at IS NOT NULL AND x.org=company AND x.owner_id=current_setting('app.user_id',true)
    AND x.space_id=current_setting('app.space_id',true) AND ss.id=sid AND ss."expiresAt">clock_timestamp()
    AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=company))
  THEN RETURN '{"code":"ALREADY_ARCHIVED"}'; END IF;
  RETURN denied;
 END IF;
 SELECT * INTO a FROM torchling_governance.ai_organizations WHERE id=$3 AND org=company FOR UPDATE;
 IF NOT FOUND OR a.owner_id IS DISTINCT FROM actor.user_id OR a.space_id IS DISTINCT FROM actor.scope_id THEN RETURN denied; END IF;
 IF (a.is_default AND a.kind<>'evolution') OR a.service_scope<>'internal'
    OR NOT EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=a.space_id
      AND sm."organizationId"=a.org AND sm."userId"=a.owner_id AND sm.role='owner')
    OR EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=a.space_id AND sm."userId"<>a.owner_id)
 THEN RETURN denied; END IF;
 IF a.archived_at IS NOT NULL THEN RETURN '{"code":"ALREADY_ARCHIVED"}'; END IF;
 IF a.revision IS DISTINCT FROM expected_revision OR a.member_revision IS DISTINCT FROM expected_member_revision THEN RETURN '{"code":"CONFLICT"}'; END IF;
 IF btrim(coalesce(confirm_name,''))<>btrim(a.name) THEN RETURN '{"code":"NAME_MISMATCH"}'; END IF;
 PERFORM FROM public.bots b JOIN torchling_governance.ai_org_members m ON m.bot=b.id
  WHERE m.ai_org=a.id AND m.link_space_id IS NULL ORDER BY b.id FOR UPDATE OF b;
 IF EXISTS(SELECT FROM public.runs r JOIN torchling_governance.ai_org_members m ON r."botId"=m.bot
  WHERE m.ai_org=a.id AND m.link_space_id IS NULL AND r.status IN ('queued','running','leased','waiting_input','waiting_takeover'))
 THEN RETURN '{"code":"ACTIVE_RUNS_EXIST"}'; END IF;
 stamp:=clock_timestamp();
 disabled:=torchling_governance.disable_team_workflows_append_only(a.id,actor.user_id);
 UPDATE torchling_governance.ai_org_workflow_task_states w SET status='completed',revision=w.revision+1,
   updated_at=stamp,summary='组织已归档，流程任务自动收敛',
   history=w.history||jsonb_build_array(jsonb_build_object('action','org_archived','actor',actor.user_id,'at',stamp))
   WHERE w.team=a.id AND w.status<>'completed';
 GET DIAGNOSTICS closed=ROW_COUNT;
 UPDATE torchling_governance.workflow_coordinators SET active=false,revision=revision+1,changed_at=stamp
  WHERE org=a.org AND space_id=a.space_id AND owner_id=a.owner_id AND active;
 UPDATE public.routines SET active=false,"nextRunAt"=NULL WHERE "spaceId"=a.space_id AND "userId"=a.owner_id;
 UPDATE torchling_governance.ai_organizations SET archived_at=stamp,archived_by=actor.user_id,
  revision=revision+1,member_revision=member_revision+1 WHERE id=a.id;
 IF NOT FOUND THEN RAISE serialization_failure; END IF;
 IF a.is_default THEN
   UPDATE torchling_governance.personal_workspaces SET evolution_init_state='dissolved'
    WHERE org=a.org AND uid=a.owner_id AND evolution_init_state IN ('active','paused');
   IF NOT FOUND THEN RAISE serialization_failure; END IF;
 END IF;
 UPDATE public.spaces SET "pausedAt"=stamp WHERE id=a.space_id AND "organizationId"=a.org AND "pausedAt" IS NULL;
 IF NOT FOUND THEN RAISE serialization_failure; END IF;
 WITH links AS (DELETE FROM torchling_governance.ai_org_members WHERE ai_org=a.id AND link_space_id IS NOT NULL RETURNING bot)
 SELECT coalesce(array_agg(bot ORDER BY bot),'{}') INTO detached FROM links;
 FOR target IN SELECT b.id FROM public.bots b JOIN torchling_governance.ai_org_members m ON m.bot=b.id
  WHERE m.ai_org=a.id AND m.link_space_id IS NULL AND b."archivedAt" IS NULL AND b."spaceId"=a.space_id AND b."userId"=a.owner_id
    AND NOT EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.main_bot=b.id)
    AND NOT EXISTS(SELECT FROM torchling_governance.principals f WHERE f.bot_id=b.id AND f.platform='rakazo' AND f.kind='public_ai' AND f.status='active')
  ORDER BY b.id FOR UPDATE OF b LOOP
  PERFORM torchling_governance.archive_member_bot(target,a.owner_id,a.space_id);
  retired:=array_append(retired,target);
 END LOOP;
 RETURN torchling_governance.wf_result(a.org,actor.user_id,'org.archive',a.id::text,200,'整组归档 AI 组织',
  jsonb_build_object('archived',true,'teamId',a.id,'spaceId',a.space_id,'archivedAt',stamp,
    'archivedBotIds',retired,'unlinkedBotIds',detached,'disabledWorkflows',disabled,'closedTaskStates',closed)
    || CASE WHEN a.is_default THEN '{"evolutionInitState":"dissolved"}'::jsonb ELSE '{}'::jsonb END);
END $$;
REVOKE ALL ON FUNCTION torchling_governance.archive_ai_organization(text,text,uuid,int,int,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.archive_ai_organization(text,text,uuid,int,int,text) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.ai_org_lifecycle(
 company text,sid text,team_id uuid,op text,expected_revision int
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='3s' AS $life$
DECLARE
 actor record; a torchling_governance.ai_organizations; denied constant jsonb:='{"code":"FORBIDDEN"}';
 state text; receipt jsonb;
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
   OR op IS NULL OR op NOT IN ('archive_preview','pause','resume') THEN RETURN denied; END IF;
 IF op<>'archive_preview' THEN
   -- Lock the Space before gov_employee, matching archive and rename.
   PERFORM FROM public.spaces s JOIN torchling_governance.ai_organizations t
    ON t.space_id=s.id AND t.org=s."organizationId"
    WHERE t.id=team_id AND t.org=company AND t.owner_id=current_setting('app.user_id',true)
     AND s.id=current_setting('app.space_id',true) AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
    FOR UPDATE OF s;
   IF NOT FOUND THEN RETURN denied; END IF;
 END IF;
 SELECT * INTO actor FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR actor.org_id IS DISTINCT FROM company THEN RETURN denied; END IF;
 SELECT * INTO a FROM torchling_governance.ai_organizations t
  WHERE t.id=team_id AND t.org=company AND t.space_id=actor.scope_id AND t.owner_id=actor.user_id
    AND t.service_scope='internal' AND t.archived_at IS NULL AND (NOT t.is_default OR t.kind='evolution')
    AND EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=t.space_id
     AND sm."organizationId"=t.org AND sm."userId"=t.owner_id AND sm.role='owner')
    AND NOT EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=t.space_id AND sm."userId"<>t.owner_id);
 IF NOT FOUND THEN RETURN denied; END IF;
 IF op='archive_preview' THEN
   RETURN jsonb_build_object('teamId',a.id,'name',a.name,'isDefaultEvolution',a.is_default,
    'activeBotCount',(SELECT count(*) FROM torchling_governance.ai_org_members m JOIN public.bots b ON b.id=m.bot
     WHERE m.ai_org=a.id AND m.link_space_id IS NULL AND b."archivedAt" IS NULL AND b."spaceId"=a.space_id AND b."userId"=a.owner_id
      AND NOT EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.main_bot=b.id)
      AND NOT EXISTS(SELECT FROM torchling_governance.principals f WHERE f.bot_id=b.id AND f.platform='rakazo' AND f.kind='public_ai' AND f.status='active')),
    'linkedBotCount',(SELECT count(*) FROM torchling_governance.ai_org_members m WHERE m.ai_org=a.id AND m.link_space_id IS NOT NULL),
    'activeWorkflowCount',(SELECT count(*) FROM torchling_governance.wf_heads(a.id) WHERE enabled),
    'openTaskStateCount',(SELECT count(*) FROM torchling_governance.ai_org_workflow_task_states w WHERE w.team=a.id AND w.status<>'completed'),
    'warning','解散会归档组织内的 Bot、解除外链、停用内部工作流并关闭未完成的流程任务。'
     ||CASE WHEN a.is_default THEN '默认进化组织不会自动重建。' ELSE '' END);
 END IF;
 UPDATE torchling_governance.ai_organizations t SET
   paused_at=CASE WHEN op='pause' THEN now() ELSE NULL END, revision=t.revision+1
  WHERE t.id=a.id AND t.revision=expected_revision AND t.archived_at IS NULL
   AND (t.paused_at IS NULL)=(op='pause')
  RETURNING * INTO a;
 IF NOT FOUND THEN RETURN '{"code":"CONFLICT"}'; END IF;
 receipt:=jsonb_build_object('id',a.id,'spaceId',a.space_id,'revision',a.revision,'pausedAt',a.paused_at);
 IF a.is_default THEN
   state:=CASE WHEN op='pause' THEN 'paused' ELSE 'active' END;
   UPDATE torchling_governance.personal_workspaces SET evolution_init_state=state
    WHERE org=a.org AND uid=a.owner_id AND evolution_init_state=CASE WHEN op='pause' THEN 'active' ELSE 'paused' END;
   IF NOT FOUND THEN RAISE serialization_failure; END IF;
   receipt:=receipt||jsonb_build_object('evolutionInitState',state);
 END IF;
 RETURN receipt;
END $life$;
REVOKE ALL ON FUNCTION torchling_governance.ai_org_lifecycle(text,text,uuid,text,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.ai_org_lifecycle(text,text,uuid,text,int) TO rakazo_app;

-- Called back in the owner's personal Space after register_private_team has admitted both Bots.
-- Never promote a pre-existing team or grant the application UPDATE on the state columns.
CREATE OR REPLACE FUNCTION torchling_governance.finish_evolution_rebuild(
 company text,sid text,team_id uuid,req uuid
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='3s' AS $rebuild$
DECLARE actor record; target text;
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO actor FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR actor.org_id IS DISTINCT FROM company THEN RAISE insufficient_privilege; END IF;
 UPDATE torchling_governance.personal_workspaces h SET evolution_init_state='active'
 WHERE h.org=company AND h.uid=actor.user_id AND h.space=actor.scope_id AND h.evolution_init_state='dissolved'
  AND EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=h.space AND sm."userId"=h.uid
    AND sm."organizationId"=h.org AND sm.role='owner')
  AND NOT EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=h.space AND sm."userId"<>h.uid)
  AND NOT EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.org=h.org AND a.owner_id=h.uid
    AND a.is_default AND a.archived_at IS NULL);
 IF NOT FOUND THEN RAISE serialization_failure; END IF;
 UPDATE torchling_governance.ai_organizations a SET is_default=true
 FROM public.spaces s
 WHERE a.id=team_id AND a.org=company AND a.owner_id=actor.user_id AND a.request_id=req
  AND a.xmin=pg_current_xact_id()::xid AND a.space_id<>actor.scope_id AND a.kind='evolution'
  AND NOT a.is_default AND a.service_scope='internal' AND a.archived_at IS NULL AND a.paused_at IS NULL
  AND s.id=a.space_id AND s."organizationId"=a.org AND s.xmin=pg_current_xact_id()::xid
  AND (SELECT array_agg(m.template_id ORDER BY (m.bot=a.leader) DESC)
       FROM torchling_governance.ai_org_members m WHERE m.ai_org=a.id)=ARRAY['BOT-E01','BOT-E02']
 RETURNING a.space_id INTO target;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 RETURN target;
END $rebuild$;
REVOKE ALL ON FUNCTION torchling_governance.finish_evolution_rebuild(text,text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.finish_evolution_rebuild(text,text,uuid,uuid) TO rakazo_app;
COMMIT;
