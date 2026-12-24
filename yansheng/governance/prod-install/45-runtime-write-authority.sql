BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='4s';

CREATE TABLE IF NOT EXISTS torchling_governance.runtime_policy_epochs (
 org text NOT NULL, space_id text NOT NULL, epoch bigint NOT NULL CHECK(epoch>0),
 PRIMARY KEY(org,space_id)
);
ALTER TABLE torchling_governance.runtime_policy_epochs ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.runtime_policy_epochs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.runtime_policy_epochs FROM PUBLIC;
DROP POLICY IF EXISTS epoch_trigger ON torchling_governance.runtime_policy_epochs;
CREATE POLICY epoch_trigger ON torchling_governance.runtime_policy_epochs TO CURRENT_USER
 USING(pg_trigger_depth()>0) WITH CHECK(pg_trigger_depth()>0);
DROP POLICY IF EXISTS epoch_reader ON torchling_governance.runtime_policy_epochs;
CREATE POLICY epoch_reader ON torchling_governance.runtime_policy_epochs FOR SELECT TO rakazo_app,tl_runtime_binding
 USING(current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'')
 AND nullif(current_setting('app.user_id',true),'') IS NOT NULL AND nullif(current_setting('app.space_id',true),'') IS NOT NULL
 AND space_id IN ('',current_setting('app.space_id',true)));
-- Empty scope is the tenant-wide counter. Both counters only ever increase.
CREATE OR REPLACE VIEW torchling_governance.runtime_policy_head_v1
 WITH(security_invoker=true,security_barrier=true) AS
 SELECT org,sum(epoch)::text AS policy_epoch FROM torchling_governance.runtime_policy_epochs GROUP BY org;
REVOKE ALL ON torchling_governance.runtime_policy_head_v1 FROM PUBLIC;
GRANT SELECT(org,space_id,epoch) ON torchling_governance.runtime_policy_epochs TO rakazo_app,tl_runtime_binding;
GRANT SELECT(org,policy_epoch) ON torchling_governance.runtime_policy_head_v1 TO rakazo_app,tl_runtime_binding;

CREATE OR REPLACE FUNCTION torchling_governance.runtime_bump_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE row_key jsonb; company text; sid text; previous_org text; previous_sid text;
BEGIN
 IF NOT ((TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME IN ('member','space_members'))
   OR (TG_TABLE_SCHEMA='torchling_governance' AND TG_TABLE_NAME IN
   ('enterprise_standard_versions','ai_organizations','org_permissions','bot_device_binding',
    'a_bot_harness_profiles','policy_subject_artifacts','bot_spec_grants','harness_auth'))) THEN
   RAISE insufficient_privilege;
 END IF;
 FOR row_key IN SELECT DISTINCT x FROM unnest(ARRAY[
   CASE WHEN TG_OP<>'INSERT' THEN to_jsonb(OLD) END,
   CASE WHEN TG_OP<>'DELETE' THEN to_jsonb(NEW) END]) x WHERE x IS NOT NULL
 LOOP
   company:=coalesce(row_key->>'org',row_key->>'organizationId');
   sid:=coalesce(row_key->>'space_id',row_key->>'spaceId','');
   IF TG_TABLE_NAME='bot_spec_grants' THEN
     SELECT "organizationId" INTO company FROM public.spaces WHERE id=sid;
   ELSIF TG_TABLE_NAME='harness_auth' THEN
     SELECT org,space_id INTO company,sid FROM torchling_governance.bot_device_binding
       WHERE id=(row_key->>'binding')::uuid;
   END IF;
   IF company IS NULL THEN
     -- A parent disappearing in a cascade also removes the live authority.
     IF TG_OP='DELETE' THEN CONTINUE; END IF;
     RAISE EXCEPTION 'runtime policy scope unavailable';
   END IF;
   IF company=previous_org AND sid=previous_sid THEN CONTINUE; END IF;
   previous_org:=company; previous_sid:=sid;
   INSERT INTO torchling_governance.runtime_policy_epochs AS e(org,space_id,epoch)
    VALUES(company,sid,1) ON CONFLICT(org,space_id) DO UPDATE SET epoch=e.epoch+1;
 END LOOP;
 RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION torchling_governance.runtime_bump_v1() FROM PUBLIC;
DO $install$
DECLARE source regclass; name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['public.member','public.space_members',
 'torchling_governance.enterprise_standard_versions','torchling_governance.ai_organizations',
 'torchling_governance.org_permissions','torchling_governance.bot_device_binding',
 'torchling_governance.a_bot_harness_profiles','torchling_governance.policy_subject_artifacts',
 'torchling_governance.bot_spec_grants','torchling_governance.harness_auth'] LOOP
   source:=to_regclass(name);
   IF source IS NULL AND name IN ('torchling_governance.org_permissions','torchling_governance.harness_auth') THEN CONTINUE; END IF;
   IF source IS NULL THEN RAISE EXCEPTION 'missing runtime policy source %',name; END IF;
   EXECUTE format('CREATE OR REPLACE TRIGGER runtime_policy_changed AFTER INSERT OR UPDATE OR DELETE ON %s
     FOR EACH ROW EXECUTE FUNCTION torchling_governance.runtime_bump_v1()',source);
 END LOOP;
END $install$;

CREATE TABLE IF NOT EXISTS torchling_governance.runtime_write_grants (
 org text NOT NULL, space_id text NOT NULL, user_id text NOT NULL, bot_id text NOT NULL,
 run_id text NOT NULL, command_id text NOT NULL, fence text NOT NULL CHECK(fence ~ '^[1-9][0-9]*$'),
 mode text NOT NULL CHECK(mode IN ('approve_writes','workspace_write_approved')),
 scope_digest text NOT NULL CHECK(scope_digest ~ '^[a-f0-9]{64}$'),
 policy_epoch numeric(21,0) NOT NULL CHECK(policy_epoch>=0),
 policy_digest text NOT NULL CHECK(policy_digest ~ '^[a-f0-9]{64}$'),
 worktree_ref text NOT NULL CHECK(worktree_ref ~ '^[a-f0-9]{64}$'),
 grant_digest text NOT NULL CHECK(grant_digest ~ '^[a-f0-9]{64}$'),
 max_count int NOT NULL CHECK(max_count BETWEEN 1 AND 5),
 max_bytes int NOT NULL CHECK(max_bytes BETWEEN 1 AND 10485760),
 expires_at timestamptz NOT NULL, revoked_at timestamptz,
 PRIMARY KEY(org,space_id,user_id,run_id,command_id,fence),
 UNIQUE(org,space_id,user_id,run_id),
 UNIQUE(org,space_id,user_id,run_id,command_id,fence,policy_epoch,policy_digest)
);
CREATE TABLE IF NOT EXISTS torchling_governance.runtime_write_approvals (
 org text NOT NULL, space_id text NOT NULL, user_id text NOT NULL, run_id text NOT NULL,
 command_id text NOT NULL, fence text NOT NULL, rpc_id text NOT NULL, approval_id uuid NOT NULL,
 policy_epoch numeric(21,0) NOT NULL, policy_digest text NOT NULL,
 content_digest text NOT NULL CHECK(content_digest ~ '^[a-f0-9]{64}$'),
 target_digest text NOT NULL CHECK(target_digest ~ '^[a-f0-9]{64}$'),
 request_digest text NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 item_count int NOT NULL CHECK(item_count BETWEEN 1 AND 5), byte_count int NOT NULL CHECK(byte_count BETWEEN 0 AND 10485760),
 review text NOT NULL CHECK(review IN ('pass','ask','error')),
 expires_at timestamptz NOT NULL, decision text NOT NULL DEFAULT 'pending' CHECK(decision IN ('pending','allow','deny')),
 decided_by text, decided_at timestamptz, consumed_at timestamptz,
 CHECK((decision='pending' AND decided_by IS NULL AND decided_at IS NULL AND consumed_at IS NULL) OR
 (decision<>'pending' AND decided_by IS NOT NULL AND decided_by=user_id AND decided_at IS NOT NULL AND decided_at<expires_at)),
 CHECK(decision<>'allow' OR review<>'error'),
 CHECK(consumed_at IS NULL OR (consumed_at>=decided_at AND consumed_at<expires_at)),
 PRIMARY KEY(org,space_id,user_id,approval_id),
 UNIQUE(org,space_id,user_id,run_id,command_id,fence,rpc_id),
 FOREIGN KEY(org,space_id,user_id,run_id,command_id,fence,policy_epoch,policy_digest)
 REFERENCES torchling_governance.runtime_write_grants(org,space_id,user_id,run_id,command_id,fence,policy_epoch,policy_digest)
);
CREATE TABLE IF NOT EXISTS torchling_governance.runtime_worktree_receipts (
 org text NOT NULL,space_id text NOT NULL,user_id text NOT NULL,run_id text NOT NULL,command_id text NOT NULL,fence text NOT NULL,
 base_commit text NOT NULL CHECK(base_commit ~ '^([a-f0-9]{40}|[a-f0-9]{64})$'),
 changed_files text[] NOT NULL CHECK(cardinality(changed_files)<=5 AND array_position(changed_files,NULL) IS NULL
 AND (cardinality(changed_files)=0 OR array_to_string(changed_files,',') ~ '^[a-f0-9]{64}(,[a-f0-9]{64})*$')),
 patch_digest text NOT NULL CHECK(patch_digest ~ '^[a-f0-9]{64}$'),
 verification text NOT NULL CHECK(verification IN ('passed','failed','unverified')),
 cleanup_ref text NOT NULL CHECK(cleanup_ref ~ '^[a-f0-9]{64}$'),
 delivery_digest text NOT NULL CHECK(delivery_digest ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY(org,space_id,user_id,run_id,command_id,fence),
 FOREIGN KEY(org,space_id,user_id,run_id,command_id,fence)
 REFERENCES torchling_governance.runtime_write_grants(org,space_id,user_id,run_id,command_id,fence)
);
DO $rls$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['runtime_write_grants','runtime_write_approvals','runtime_worktree_receipts'] LOOP
   EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',name);
   EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY',name);
   EXECUTE format('REVOKE ALL ON torchling_governance.%I FROM PUBLIC',name);
   EXECUTE format('DROP POLICY IF EXISTS runtime_owner ON torchling_governance.%I',name);
   EXECUTE format($p$CREATE POLICY runtime_owner ON torchling_governance.%I TO tl_runtime_binding
    USING(current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'')
    AND space_id=nullif(current_setting('app.space_id',true),'') AND user_id=nullif(current_setting('app.user_id',true),''))$p$,name);
 END LOOP;
END $rls$;
GRANT INSERT(org,space_id,user_id,bot_id,run_id,command_id,fence,mode,scope_digest,policy_epoch,policy_digest,
 worktree_ref,grant_digest,max_count,max_bytes,expires_at),
 SELECT(org,space_id,user_id,run_id,command_id,fence,grant_digest,expires_at,revoked_at,max_count,max_bytes,policy_epoch),
 UPDATE(revoked_at) ON torchling_governance.runtime_write_grants TO tl_runtime_binding;
GRANT INSERT(org,space_id,user_id,run_id,command_id,fence,rpc_id,approval_id,policy_epoch,policy_digest,
 content_digest,target_digest,request_digest,item_count,byte_count,review,expires_at),
 SELECT(org,space_id,user_id,run_id,command_id,fence,approval_id,request_digest,target_digest,item_count,byte_count,review,
 expires_at,decision,decided_by,consumed_at,policy_epoch),
 UPDATE(decision,decided_by,decided_at,consumed_at) ON torchling_governance.runtime_write_approvals TO tl_runtime_binding;
GRANT INSERT(org,space_id,user_id,run_id,command_id,fence,base_commit,changed_files,patch_digest,verification,cleanup_ref,delivery_digest),
 SELECT(org,space_id,user_id,run_id,command_id,fence,delivery_digest)
 ON torchling_governance.runtime_worktree_receipts TO tl_runtime_binding;
CREATE OR REPLACE FUNCTION torchling_governance.runtime_transition_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF TG_TABLE_NAME='runtime_write_grants' THEN
   IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL THEN RAISE insufficient_privilege; END IF;
 ELSIF OLD.decision='pending' THEN
   IF NEW.decision='pending' OR NEW.consumed_at IS NOT NULL OR OLD.expires_at<=clock_timestamp() THEN RAISE insufficient_privilege; END IF;
 ELSIF OLD.consumed_at IS NOT NULL OR NEW.consumed_at IS NULL OR OLD.expires_at<=clock_timestamp()
   OR (NEW.decision,NEW.decided_by,NEW.decided_at) IS DISTINCT FROM (OLD.decision,OLD.decided_by,OLD.decided_at)
 THEN RAISE insufficient_privilege;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION torchling_governance.runtime_transition_v1() FROM PUBLIC;
CREATE OR REPLACE TRIGGER runtime_grant_transition BEFORE UPDATE ON torchling_governance.runtime_write_grants
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.runtime_transition_v1();
CREATE OR REPLACE TRIGGER runtime_approval_transition BEFORE UPDATE ON torchling_governance.runtime_write_approvals
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.runtime_transition_v1();
COMMIT;
