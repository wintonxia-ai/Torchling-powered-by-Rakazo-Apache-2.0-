-- Governance-owned tables are independent of the Stage A migration owner.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
DO $$ BEGIN
 IF current_user<>'tlowner' OR pg_has_role('rakazo_app',current_user,'MEMBER')
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='rakazo_external_public_gateway' AND NOT rolcanlogin
  AND NOT rolinherit AND NOT rolsuper AND NOT rolbypassrls)
 OR NOT EXISTS(SELECT FROM pg_class WHERE oid='a_turn_control'::regclass AND relrowsecurity AND relforcerowsecurity
  AND pg_get_userbyid(relowner) IN ('tlowner','tl_stage_a_migrator'))
 THEN RAISE insufficient_privilege; END IF;
END $$;

CREATE TABLE IF NOT EXISTS torchling_governance.a_public_bot_task_policy(
 org_id text NOT NULL, bot_id text NOT NULL, strict_task_mode boolean NOT NULL DEFAULT false,
 allowed_tools text[] NOT NULL DEFAULT '{}' CHECK(allowed_tools <@ ARRAY['read_project','verify_site_evidence']),
 bound_skill_ids text[] NOT NULL DEFAULT '{}' CHECK(cardinality(bound_skill_ids)<=2),
 skill_bundle jsonb NOT NULL DEFAULT '[]', exploration_cap int NOT NULL DEFAULT 1 CHECK(exploration_cap BETWEEN 0 AND 2),
 caution_floor int NOT NULL DEFAULT 5 CHECK(caution_floor BETWEEN 4 AND 5),
 verification_floor int NOT NULL DEFAULT 5 CHECK(verification_floor BETWEEN 4 AND 5),
 out_of_scope_reply text NOT NULL CHECK(length(out_of_scope_reply) BETWEEN 1 AND 500),
 version int NOT NULL DEFAULT 1 CHECK(version>0), PRIMARY KEY(org_id,bot_id),
 CHECK(NOT strict_task_mode OR cardinality(bound_skill_ids) BETWEEN 1 AND 2),
 FOREIGN KEY(org_id,bot_id) REFERENCES a_public_bot_ledger_policies(org_id,bot_id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.a_external_service_clients(
 org_id text NOT NULL, client_id text PRIMARY KEY, ai_org_id uuid NOT NULL UNIQUE REFERENCES ai_organizations,
 key_id text NOT NULL, ed25519_public_key text NOT NULL,
 canary_percent int NOT NULL DEFAULT 0 CHECK(canary_percent BETWEEN 0 AND 100),
 daily_budget_micros bigint NOT NULL CHECK(daily_budget_micros>=0),
 monthly_budget_micros bigint NOT NULL CHECK(monthly_budget_micros>=0),
 per_user_rpm int NOT NULL CHECK(per_user_rpm>0), concurrency_limit int NOT NULL CHECK(concurrency_limit>0),
 allowed_media_hosts text[] NOT NULL DEFAULT '{}', allowed_tool_hosts text[] NOT NULL DEFAULT '{}',
 tools jsonb NOT NULL DEFAULT '[]', callback_base text, offline_notice text NOT NULL DEFAULT '',
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','offline')),
 workflow_edition int, nodes jsonb NOT NULL CHECK(jsonb_typeof(nodes)='array' AND jsonb_array_length(nodes) BETWEEN 1 AND 16),
 retention_days int NOT NULL DEFAULT 30 CHECK(retention_days IN (30,90)),
 version int NOT NULL DEFAULT 1 CHECK(version>0), runtime jsonb NOT NULL DEFAULT '{}',
 UNIQUE(org_id,client_id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.a_external_acl_watermarks(
 org_id text NOT NULL, client_id text NOT NULL, ext_tenant_id text NOT NULL, ext_user_id text NOT NULL,
 min_acl_epoch bigint NOT NULL DEFAULT 1 CHECK(min_acl_epoch>=1),
 PRIMARY KEY(org_id,client_id,ext_tenant_id,ext_user_id),
 FOREIGN KEY(org_id,client_id) REFERENCES a_external_service_clients(org_id,client_id)
);
-- In-flight turns observe only the last explicit stream termination.
ALTER TABLE a_external_acl_watermarks ADD COLUMN IF NOT EXISTS min_stream_epoch bigint
 NOT NULL DEFAULT 1 CHECK(min_stream_epoch BETWEEN 1 AND min_acl_epoch);
CREATE TABLE IF NOT EXISTS torchling_governance.a_external_sessions(
 org_id text NOT NULL, client_id text NOT NULL, ext_tenant_id text NOT NULL, ext_user_id text NOT NULL,
 session_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_ref text NOT NULL, workflow_edition int NOT NULL,
 current_node_id text NOT NULL,current_bot_id text NOT NULL,state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','pending','closed')),
 companion_card_jsonb jsonb,pending_confirm_jsonb jsonb,confirm_receipts jsonb NOT NULL DEFAULT '{}',
 version int NOT NULL DEFAULT 1 CHECK(version>0), expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days',
 acl_epoch bigint NOT NULL CHECK(acl_epoch>=1), turn_seq int NOT NULL DEFAULT 0,
 UNIQUE(org_id,client_id,ext_tenant_id,ext_user_id,business_ref),
 UNIQUE(org_id,client_id,ext_tenant_id,ext_user_id,session_id),
 FOREIGN KEY(org_id,client_id) REFERENCES a_external_service_clients(org_id,client_id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.a_external_session_turns(
 org_id text NOT NULL, client_id text NOT NULL, ext_tenant_id text NOT NULL, ext_user_id text NOT NULL,
 session_id uuid NOT NULL, seq int NOT NULL CHECK(seq>0), content_ciphertext bytea NOT NULL CHECK(octet_length(content_ciphertext)>28),
 created_at timestamptz NOT NULL DEFAULT now(),retention_until timestamptz NOT NULL,
 cost_micros bigint NOT NULL CHECK(cost_micros>=0),tokens int NOT NULL CHECK(tokens>=0),request_id uuid NOT NULL UNIQUE,
 PRIMARY KEY(session_id,seq), CHECK(retention_until-created_at IN (interval '720 hours',interval '2160 hours')),
 FOREIGN KEY(org_id,client_id,ext_tenant_id,ext_user_id,session_id)
 REFERENCES a_external_sessions(org_id,client_id,ext_tenant_id,ext_user_id,session_id)
);
CREATE INDEX IF NOT EXISTS external_turn_expiry ON a_external_session_turns(org_id,retention_until);
CREATE INDEX IF NOT EXISTS external_client_usage ON a_external_session_turns(org_id,client_id,created_at);
DO $rls$
DECLARE t text; predicate text;
BEGIN
 FOREACH t IN ARRAY ARRAY['a_public_bot_task_policy','a_external_service_clients','a_external_acl_watermarks','a_external_sessions','a_external_session_turns'] LOOP
  IF NOT EXISTS(SELECT FROM pg_class WHERE oid=t::regclass AND pg_get_userbyid(relowner)=current_user)
  THEN RAISE insufficient_privilege; END IF;
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON %I FROM PUBLIC,rakazo_app,rakazo_external_public_gateway',t);
  EXECUTE format('DROP POLICY IF EXISTS external_scope ON %I',t);
  predicate:=$p$client_id=nullif(current_setting('app.ext_client_id',true),'')$p$;
  IF t='a_public_bot_task_policy' THEN
    predicate:=$p$strict_task_mode AND EXISTS(SELECT FROM a_external_service_clients c WHERE c.org_id=a_public_bot_task_policy.org_id
      AND c.status='published' AND c.nodes @> jsonb_build_array(jsonb_build_object('botId',a_public_bot_task_policy.bot_id)))$p$;
  ELSIF t<>'a_external_service_clients' THEN
    predicate:=predicate||$p$ AND ext_tenant_id=nullif(current_setting('app.ext_tenant_id',true),'')
     AND ext_user_id=nullif(current_setting('app.ext_user_id',true),'')$p$;
  END IF;
  IF t='a_external_session_turns' THEN predicate:=predicate||' AND retention_until>now()'; END IF;
  predicate:=$p$org_id=nullif(current_setting('app.org_id',true),'') AND (current_user='tlowner'
    OR (current_user='rakazo_external_public_gateway' AND $p$||predicate||'))';
  EXECUTE format('CREATE POLICY external_scope ON %I FOR ALL TO tlowner,rakazo_external_public_gateway USING (%s) WITH CHECK (%s)',t,predicate,predicate);
 END LOOP;
END $rls$;
GRANT SELECT ON a_external_service_clients,a_public_bot_task_policy,a_external_acl_watermarks,a_external_sessions TO rakazo_external_public_gateway;
GRANT UPDATE(runtime) ON a_external_service_clients TO rakazo_external_public_gateway;
GRANT INSERT,UPDATE(min_acl_epoch,min_stream_epoch) ON a_external_acl_watermarks TO rakazo_external_public_gateway;
GRANT INSERT,UPDATE ON a_external_sessions TO rakazo_external_public_gateway;
GRANT SELECT,INSERT ON a_external_session_turns TO rakazo_external_public_gateway;

-- Only the governance owner can purge an expired audit copy. No updates.
CREATE OR REPLACE FUNCTION torchling_governance.external_append_only() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' AND current_user='tlowner' AND OLD.retention_until<=clock_timestamp() THEN RETURN OLD; END IF;
 RAISE insufficient_privilege;
END $$;
REVOKE ALL ON FUNCTION external_append_only() FROM PUBLIC;
CREATE OR REPLACE TRIGGER external_turn_immutable BEFORE UPDATE OR DELETE ON a_external_session_turns
 FOR EACH ROW EXECUTE FUNCTION external_append_only();
CREATE OR REPLACE FUNCTION torchling_governance.external_expire(o text) RETURNS bigint
 LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE n bigint;
BEGIN
 IF current_user<>'tlowner' THEN RAISE insufficient_privilege; END IF;
 PERFORM set_config('app.org_id',o,true);
 DELETE FROM a_external_session_turns WHERE org_id=o AND retention_until<=clock_timestamp();
 GET DIAGNOSTICS n=ROW_COUNT;
 DELETE FROM a_external_sessions s WHERE org_id=o AND expires_at<=clock_timestamp()
 AND NOT EXISTS(SELECT FROM a_external_session_turns t WHERE t.session_id=s.session_id);
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION external_expire(text) FROM PUBLIC,rakazo_app,rakazo_external_public_gateway;


-- Expiration is also checked on reads, even when an installation's scheduled
-- maintenance is delayed. Active tenants drain expired audit rows in batches.
CREATE OR REPLACE FUNCTION torchling_governance.external_turn_expiry() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 IF current_setting('app.org_id',true) IS DISTINCT FROM NEW.org_id THEN RAISE insufficient_privilege; END IF;
 DELETE FROM a_external_session_turns t WHERE t.org_id=NEW.org_id AND t.ctid IN
  (SELECT expired.ctid FROM a_external_session_turns expired WHERE expired.org_id=NEW.org_id
   AND expired.retention_until<=now() ORDER BY expired.retention_until LIMIT 100 FOR UPDATE SKIP LOCKED);
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER external_expire_after_turn AFTER INSERT ON a_external_session_turns
 FOR EACH ROW EXECUTE FUNCTION external_turn_expiry();

CREATE OR REPLACE FUNCTION torchling_governance.external_monotone_epoch() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 NEW.min_stream_epoch:=GREATEST(NEW.min_stream_epoch,OLD.min_stream_epoch);
 NEW.min_acl_epoch:=GREATEST(NEW.min_acl_epoch,OLD.min_acl_epoch);
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER external_epoch_floor BEFORE UPDATE OF min_acl_epoch,min_stream_epoch ON a_external_acl_watermarks
 FOR EACH ROW EXECUTE FUNCTION external_monotone_epoch();

-- The ordinary HybridOrg link endpoint cannot add an off-graph member to
-- an external organization, even if the caller owns the backing workspace.
CREATE OR REPLACE FUNCTION torchling_governance.external_assignment() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT FROM ai_organizations WHERE id=NEW.ai_org_id AND service_scope='external_public')
 AND NOT EXISTS(SELECT FROM a_external_service_clients c JOIN a_public_bot_task_policy p ON p.org_id=c.org_id
  WHERE c.org_id=NEW.org_id AND c.ai_org_id=NEW.ai_org_id AND p.bot_id=NEW.public_bot_id AND p.strict_task_mode
   AND c.nodes @> jsonb_build_array(jsonb_build_object('botId',NEW.public_bot_id)))
 THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER external_active_assignment BEFORE INSERT OR UPDATE ON a_org_linked_public_bots
 FOR EACH ROW WHEN (NEW.status='active') EXECUTE FUNCTION external_assignment();
REVOKE ALL ON FUNCTION external_turn_expiry(),external_monotone_epoch(),external_assignment()
 FROM PUBLIC,rakazo_app,rakazo_external_public_gateway;

-- Only the internal, authenticated governance path can change publication.
-- No social subject ever goes into the internal membership tables.
CREATE OR REPLACE FUNCTION torchling_governance.external_admin(o text,sid text,x jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE actor text:=current_setting('app.user_id',true); op text:=x->>'action'; cfg jsonb:=x->'client';
 c a_external_service_clients; team uuid; dest text; bot text; policy jsonb; ids text[]; bundle jsonb;
 graph jsonb; n jsonb; disk uuid; result jsonb; was_live boolean;
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.org_id',true) IS DISTINCT FROM o
 OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 OR coalesce(org_role(o,sid),'') NOT IN ('owner','admin') THEN RAISE insufficient_privilege; END IF;
 IF op='policy' THEN
  bot:=x->>'botId'; policy:=x->'policy';
  IF NOT ledger_active(o,bot,actor) OR policy->>'strictTaskMode' IS DISTINCT FROM 'true' THEN RAISE insufficient_privilege; END IF;
  ids:=ARRAY(SELECT jsonb_array_elements_text(policy->'boundSkillIds'));
  -- Freeze only explicitly bound, digest-verified, bot-local dedicated skills.
  SELECT jsonb_agg(jsonb_build_object('skill',b.skill,'body',s.content,'version',b.version,'sourceKind',b.source_kind))
  INTO bundle FROM bot_skill_bindings b JOIN public.bots botrow ON botrow.id=b.bot_id AND botrow."spaceId"=b.space_id
  JOIN public.agent_skills s ON s.id=b.skill AND s."spaceId"=b.space_id AND s."userId"=botrow."userId"
  WHERE b.org=o AND b.bot_id=bot AND b.skill=ANY(ids) AND b.user_id=botrow."userId"
    AND b.bind_kind='direct' AND b.state='enabled' AND b.source_kind IN ('custom','trained')
    AND b.skill !~* '^(platform|builtin):' AND s.source='user' AND s."organizationId" IS NULL
    AND NOT EXISTS(SELECT FROM skill_center_installs i WHERE i.native_id=s.id)
    AND b.version=encode(sha256(convert_to(s.content,'UTF8')),'hex');
  IF coalesce(jsonb_array_length(bundle),0)<>cardinality(ids) OR cardinality(ids) NOT BETWEEN 1 AND 2 THEN RAISE check_violation; END IF;
  INSERT INTO a_public_bot_task_policy AS p(org_id,bot_id,strict_task_mode,allowed_tools,bound_skill_ids,skill_bundle,
    exploration_cap,caution_floor,verification_floor,out_of_scope_reply)
  VALUES(o,bot,true,ARRAY(SELECT jsonb_array_elements_text(policy->'allowedTools')),ids,bundle,
   (policy->>'explorationCap')::int,(policy->>'cautionFloor')::int,(policy->>'verificationFloor')::int,policy->>'outOfScopeReply')
  ON CONFLICT(org_id,bot_id) DO UPDATE SET strict_task_mode=true,allowed_tools=excluded.allowed_tools,
   bound_skill_ids=excluded.bound_skill_ids,skill_bundle=excluded.skill_bundle,exploration_cap=excluded.exploration_cap,
   caution_floor=excluded.caution_floor,verification_floor=excluded.verification_floor,
   out_of_scope_reply=excluded.out_of_scope_reply,version=p.version+1
  WHERE NOT EXISTS(SELECT FROM a_external_service_clients ec WHERE ec.org_id=o AND ec.status='published'
    AND ec.nodes @> jsonb_build_array(jsonb_build_object('botId',bot)))
  RETURNING jsonb_build_object('version',version) INTO result;
  IF result IS NULL THEN RAISE serialization_failure; END IF;
  RETURN result;
 ELSIF op='create' THEN
  team:=gen_random_uuid(); dest:='external-'||team; graph:=x->'nodes';
  INSERT INTO public.spaces(id,"organizationId",name) VALUES(dest,o,x->>'name');
  INSERT INTO ai_organizations(id,org,owner_id,space_id,leader,kind,name,charter,request_id,service_scope)
  VALUES(team,o,actor,dest,graph#>>'{0,botId}','custom',x->>'name',x->>'charter',(x->>'requestId')::uuid,'external_public');
  INSERT INTO a_external_service_clients(org_id,client_id,ai_org_id,key_id,ed25519_public_key,canary_percent,
   daily_budget_micros,monthly_budget_micros,per_user_rpm,concurrency_limit,allowed_media_hosts,allowed_tool_hosts,
   tools,callback_base,offline_notice,retention_days,nodes)
  VALUES(o,cfg->>'clientId',team,cfg->>'keyId',cfg->>'publicKey',(cfg->>'canaryPercent')::int,
   (cfg->>'dailyBudgetMicros')::bigint,(cfg->>'monthlyBudgetMicros')::bigint,(cfg->>'perUserRpm')::int,
   (cfg->>'concurrency')::int,ARRAY(SELECT jsonb_array_elements_text(cfg->'allowedMediaHosts')),
   ARRAY(SELECT jsonb_array_elements_text(cfg->'allowedToolHosts')),cfg->'tools',cfg->>'callbackBase',
   cfg->>'offlineNotice',(cfg->>'retentionDays')::int,graph) RETURNING * INTO c;
 ELSE
  SELECT * INTO c FROM a_external_service_clients WHERE org_id=o AND client_id=x->>'clientId' FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  team:=c.ai_org_id; graph:=c.nodes;
  IF op='audit' THEN
   SELECT jsonb_build_object('clientId',c.client_id,'status',c.status,'version',c.version,'edition',c.workflow_edition,
    'canaryPercent',c.canary_percent,'nodes',graph,'turns',count(*),'tokens',coalesce(sum(tokens),0),
    'costMicros',coalesce(sum(cost_micros),0),'lastTurnAt',max(created_at)) INTO result
   FROM a_external_session_turns WHERE org_id=o AND client_id=c.client_id AND retention_until>now();
   RETURN result;
  END IF;
  IF c.version IS DISTINCT FROM (x->>'expectedVersion')::int THEN RAISE serialization_failure; END IF;
  PERFORM FROM ai_organizations WHERE org=o AND id=team AND service_scope='external_public' AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  was_live:=c.status='published';
  IF op='replace' THEN
    IF NOT graph @> jsonb_build_array(jsonb_build_object('botId',x->>'botId'))
     OR graph @> jsonb_build_array(jsonb_build_object('botId',x->>'replacementId')) THEN RAISE check_violation; END IF;
    SELECT jsonb_agg(CASE WHEN a->>'botId'=x->>'botId' THEN a||jsonb_build_object('botId',x->>'replacementId',
      'botName',x->>'replacementName') ELSE a END ORDER BY i) INTO graph FROM jsonb_array_elements(graph) WITH ORDINALITY AS e(a,i);
    UPDATE a_external_service_clients SET nodes=graph WHERE org_id=o AND client_id=c.client_id;
  ELSIF op='offline' THEN
    c.status:='offline'; c.offline_notice:=coalesce(x->>'offlineNotice',c.offline_notice);
  ELSIF op='publish' THEN
    c.status:='published'; c.canary_percent:=(x->>'canaryPercent')::int;
  ELSE RAISE insufficient_privilege; END IF;
 END IF;
 IF op<>'offline' THEN
  FOR n IN SELECT value FROM jsonb_array_elements(graph) LOOP
   bot:=n->>'botId';
   IF NOT ledger_active(o,bot,actor) THEN RAISE insufficient_privilege; END IF;
   SELECT l.resource_file_space_id INTO disk FROM a_public_bot_ledger_policies l
   JOIN a_public_bot_task_policy p USING(org_id,bot_id)
   WHERE l.org_id=o AND l.bot_id=bot AND p.strict_task_mode AND cardinality(p.bound_skill_ids) BETWEEN 1 AND 2
    AND jsonb_array_length(p.skill_bundle)=cardinality(p.bound_skill_ids) FOR SHARE OF l,p;
   IF NOT FOUND THEN RAISE check_violation; END IF;
   INSERT INTO a_org_linked_public_bots AS a(org_id,ai_org_id,public_bot_id,source_file_space_id,alias_role,linked_by)
   VALUES(o,team,bot,disk,left(n->>'nodeName',80),actor) ON CONFLICT(org_id,ai_org_id,public_bot_id)
   DO UPDATE SET status='active',linked_by=actor,source_file_space_id=excluded.source_file_space_id,
    retired_at=NULL,unlinked_at=NULL,version=a.version+1 WHERE a.status<>'active';
  END LOOP;
 END IF;
 IF op='replace' THEN
   -- Replace first, then detach the previous member in this same transaction.
   UPDATE ai_organizations SET public_publish_state='draft' WHERE org=o AND id=team;
   UPDATE a_org_linked_public_bots SET status='unlinked',unlinked_at=clock_timestamp(),version=version+1
    WHERE org_id=o AND ai_org_id=team AND public_bot_id=x->>'botId' AND status<>'unlinked';
   IF NOT FOUND THEN RAISE serialization_failure; END IF;
 END IF;
 IF op<>'create' THEN
  UPDATE a_external_service_clients SET nodes=graph,status=c.status,version=version+1,canary_percent=c.canary_percent,
   offline_notice=c.offline_notice,workflow_edition=CASE WHEN c.status='published' THEN coalesce(workflow_edition,0)+1 ELSE workflow_edition END
   WHERE org_id=o AND client_id=c.client_id RETURNING * INTO c;
  UPDATE ai_organizations SET public_publish_state=c.status,active_workflow_edition=c.workflow_edition,
   leader=graph#>>'{0,botId}',revision=revision+1 WHERE org=o AND id=team;
  IF was_live OR op='offline' THEN
   PERFORM pg_notify('a_ext_service_changed',jsonb_build_object('orgId',o,'clientId',c.client_id,'version',c.version)::text);
  END IF;
 END IF;
 RETURN jsonb_build_object('aiOrgId',team,'clientId',c.client_id,'version',c.version,'status',c.status,'edition',c.workflow_edition);
END $$;
REVOKE ALL ON FUNCTION external_admin(text,text,jsonb) FROM PUBLIC,rakazo_external_public_gateway;
GRANT EXECUTE ON FUNCTION external_admin(text,text,jsonb) TO rakazo_app;
COMMIT;
