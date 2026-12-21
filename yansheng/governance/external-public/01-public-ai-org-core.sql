-- Install after HybridOrg Phase 1 as the governance owner. A DBA may pre-create
-- the NOLOGIN role when tlowner does not have CREATEROLE.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
DO $guard$
DECLARE g name:='rakazo_external_public_gateway'; t regclass; live name;
BEGIN
 SELECT pg_get_userbyid(relowner) INTO live FROM pg_class
 WHERE oid='torchling_governance.a_turn_control'::regclass AND relrowsecurity AND relforcerowsecurity;
 IF current_user<>'tlowner' OR live IS NULL OR live NOT IN ('tlowner','tl_stage_a_migrator')
 OR pg_has_role('rakazo_app',current_user,'MEMBER')
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
 OR EXISTS(SELECT FROM pg_class WHERE oid IN ('ai_organizations'::regclass,'a_org_linked_public_bots'::regclass)
 AND pg_get_userbyid(relowner)<>current_user) THEN RAISE insufficient_privilege; END IF;
 IF to_regrole(g) IS NULL THEN
   CREATE ROLE rakazo_external_public_gateway NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname=g AND (rolsuper OR rolbypassrls OR rolinherit OR rolcanlogin
 OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR EXISTS(SELECT FROM pg_auth_members WHERE member=to_regrole(g))
 OR pg_has_role('rakazo_app',g,'MEMBER') OR has_schema_privilege(g,'torchling_governance','CREATE')
 THEN RAISE insufficient_privilege; END IF;
 -- Include privileges granted via PUBLIC and individual column grants. Never
 -- weaken another application's grants to repair an unsafe installation.
 FOREACH t IN ARRAY ARRAY['public."user"'::regclass,'public.member'::regclass,'public.spaces'::regclass,
 'public.threads'::regclass,'public.messages'::regclass,'public.artifacts'::regclass,
 'torchling_governance.space_entries'::regclass,'public.secrets'::regclass,
 'public.space_members'::regclass,'public.bots'::regclass] LOOP
   IF has_table_privilege(g,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_any_column_privilege(g,t,'SELECT,INSERT,UPDATE,REFERENCES')
   THEN RAISE EXCEPTION 'unsafe gateway grant on %',t USING ERRCODE='42501'; END IF;
 END LOOP;
END $guard$;
GRANT USAGE ON SCHEMA torchling_governance TO rakazo_external_public_gateway;
ALTER TABLE ai_organizations
 ADD COLUMN IF NOT EXISTS service_scope text NOT NULL DEFAULT 'internal' CHECK(service_scope IN ('internal','external_public')),
 ADD COLUMN IF NOT EXISTS public_publish_state text NOT NULL DEFAULT 'draft' CHECK(public_publish_state IN ('draft','published','offline')),
 ADD COLUMN IF NOT EXISTS active_workflow_edition int CHECK(active_workflow_edition>0);

-- Studio and the Stage A catalog also filter their direct projections.
GRANT SELECT(service_scope) ON ai_organizations TO rakazo_app;

-- Keep the installed workspace authorization logic, signature and ACL. Refuse
-- to upgrade an unknown join instead of silently removing an access predicate.
DO $visibility$
DECLARE ddl text:=pg_get_functiondef('torchling_governance.visible_workspaces(text,text)'::regprocedure);
 anchor constant text:='ai.owner_id=userid AND ai.space_id=s.id';
 marker constant text:=' AND ai.service_scope = ''internal''';
 r name;
BEGIN
 IF strpos(ddl,marker)=0 THEN
  IF strpos(ddl,anchor)=0 THEN RAISE EXCEPTION 'unexpected visible_workspaces definition'; END IF;
  EXECUTE replace(ddl,anchor,anchor||marker);
 END IF;
 FOR r IN SELECT rolname FROM pg_roles WHERE has_column_privilege(oid,'ai_organizations','owner_id','SELECT')
 AND has_function_privilege(oid,'visible_workspaces(text,text)','EXECUTE') AND NOT rolsuper
 AND NOT has_column_privilege(oid,'ai_organizations','service_scope','SELECT')
 LOOP EXECUTE format('GRANT SELECT(service_scope) ON ai_organizations TO %I',r); END LOOP;
END $visibility$;

-- Preserve the installed function bodies, owners, grants and trigger bindings.
-- Require the exact single predicate from ai-org-archive and HybridOrg Phase 1.
-- Published external assignments are protected separately by guard_external_duty.
DO $internal$
DECLARE f record; ddl text;
BEGIN
 FOR f IN SELECT * FROM (VALUES
  ('record_bot_lifecycle()',
   $old$a.leader=OLD.id AND a.archived_at IS NULL$old$,
   $new$a.leader=OLD.id AND a.archived_at IS NULL AND a.service_scope = 'internal'$new$),
  ('linked_public_bots(text,text,uuid,text,jsonb)',
   $old$PERFORM FROM ai_organizations WHERE id=team AND org=o AND owner_id=actor AND archived_at IS NULL FOR UPDATE$old$,
   $new$PERFORM FROM ai_organizations a WHERE a.id=team AND a.org=o AND a.owner_id=actor AND a.archived_at IS NULL AND a.service_scope = 'internal' FOR UPDATE$new$),
  ('file_rights(text,text,text)',
   $old$JOIN ai_organizations a ON a.id=l.ai_org_id AND a.org=o AND a.archived_at IS NULL$old$,
   $new$JOIN ai_organizations a ON a.id=l.ai_org_id AND a.org=o AND a.archived_at IS NULL AND a.service_scope = 'internal'$new$)
 ) AS revisions(signature,original,scoped) LOOP
  ddl:=pg_get_functiondef(('torchling_governance.'||f.signature)::regprocedure);
  IF strpos(ddl,f.scoped)>0 THEN CONTINUE; END IF;
  IF cardinality(string_to_array(ddl,f.original))<>2 THEN
   RAISE EXCEPTION 'unexpected definition of %',f.signature;
  END IF;
  EXECUTE replace(ddl,f.original,f.scoped);
 END LOOP;
END $internal$;

-- HybridOrg's retirement path changes the link on roster removal, principal
-- deactivation and bot archive. Check before those updates, including DELETE.
CREATE OR REPLACE FUNCTION torchling_governance.guard_external_duty() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE b text; o text; prior text:=current_setting('app.org_id',true); team uuid;
BEGIN
 CASE TG_TABLE_NAME
 WHEN 'public_roster' THEN SELECT bot_id INTO b FROM principals WHERE principal_id=OLD.principal_id AND platform='rakazo' AND kind='public_ai';
 WHEN 'principals' THEN b:=OLD.bot_id;
 WHEN 'bots' THEN b:=OLD.id;
 WHEN 'a_org_linked_public_bots' THEN
  b:=OLD.public_bot_id; team:=OLD.ai_org_id;
  IF TG_OP='UPDATE' AND NEW.status='active' AND NEW.public_bot_id=b AND NEW.ai_org_id=team AND NEW.org_id=OLD.org_id THEN RETURN NEW; END IF;
 END CASE;
 SELECT org INTO o FROM public_bot_resource_spaces WHERE bot=b;
 IF o IS NOT NULL THEN
  PERFORM set_config('app.org_id',o,true);
  IF EXISTS(SELECT FROM a_org_linked_public_bots l JOIN ai_organizations ai ON ai.id=l.ai_org_id AND ai.org=l.org_id
    WHERE l.org_id=o AND l.public_bot_id=b AND l.status='active' AND (team IS NULL OR ai.id=team)
    AND ai.service_scope='external_public' AND ai.public_publish_state='published')
  THEN RAISE EXCEPTION '请先补位替换成员，或先整组一键下线' USING ERRCODE='23514'; END IF;
  PERFORM set_config('app.org_id',coalesce(prior,''),true);
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION guard_external_duty() FROM PUBLIC,rakazo_app,rakazo_external_public_gateway;
CREATE OR REPLACE TRIGGER external_roster BEFORE UPDATE OF position_id ON public_roster
 FOR EACH ROW WHEN (OLD.position_id IS NOT NULL AND NEW.position_id IS NULL) EXECUTE FUNCTION guard_external_duty();
CREATE OR REPLACE TRIGGER external_roster_delete BEFORE DELETE ON public_roster FOR EACH ROW EXECUTE FUNCTION guard_external_duty();
CREATE OR REPLACE TRIGGER external_principal BEFORE UPDATE OF status ON principals FOR EACH ROW
 WHEN (OLD.platform='rakazo' AND OLD.kind='public_ai' AND NEW.status<>'active') EXECUTE FUNCTION guard_external_duty();
CREATE OR REPLACE TRIGGER external_link BEFORE UPDATE OR DELETE ON a_org_linked_public_bots
 FOR EACH ROW WHEN (OLD.status='active') EXECUTE FUNCTION guard_external_duty();
CREATE OR REPLACE TRIGGER external_bot BEFORE UPDATE OF "archivedAt" ON public.bots
 FOR EACH ROW WHEN (NEW."archivedAt" IS NOT NULL) EXECUTE FUNCTION guard_external_duty();
COMMIT;
