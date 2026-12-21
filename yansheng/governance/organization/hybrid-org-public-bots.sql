-- Install after 06b-public-bot-ledger-live-rls.sql. No change to ai_org_members.
BEGIN;
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
SET LOCAL lock_timeout='4s';
DO $$ BEGIN
 IF current_user<>'tlowner' OR pg_has_role('rakazo_app',current_user,'MEMBER')
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
 THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE TABLE IF NOT EXISTS torchling_governance.a_org_linked_public_bots(
 org_id text NOT NULL REFERENCES public.organization,ai_org_id uuid NOT NULL REFERENCES ai_organizations ON DELETE CASCADE,
 public_bot_id text NOT NULL REFERENCES public.bots,source_file_space_id uuid NOT NULL REFERENCES file_spaces,
 alias_role text NOT NULL DEFAULT '' CHECK(length(alias_role)<=80),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','source_retired','unlinked')),
 linked_by text NOT NULL,linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),retired_at timestamptz,
 unlinked_at timestamptz,version int NOT NULL DEFAULT 1 CHECK(version>0),
 PRIMARY KEY(org_id,ai_org_id,public_bot_id),
 FOREIGN KEY(org_id,public_bot_id,source_file_space_id) REFERENCES a_public_bot_ledger_policies(org_id,bot_id,resource_file_space_id)
);
ALTER TABLE a_org_linked_public_bots ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_org_linked_public_bots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS linked_org ON a_org_linked_public_bots;
CREATE POLICY linked_org ON a_org_linked_public_bots TO tlowner USING(org_id=current_setting('app.org_id',true))
 WITH CHECK(org_id=current_setting('app.org_id',true));
REVOKE ALL ON a_org_linked_public_bots FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.linked_public_bots(o text,sess text,team uuid,op text,x jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE actor text:=current_setting('app.user_id',true); b text:=x->>'publicBotId'; disk uuid; items jsonb; ver int;
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.org_id',true) IS DISTINCT FROM o
 OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' OR org_role(o,sess) IS NULL THEN RAISE insufficient_privilege; END IF;
 PERFORM FROM ai_organizations WHERE id=team AND org=o AND owner_id=actor AND archived_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF op='list' THEN
  SELECT jsonb_agg(jsonb_build_object('publicBotId',l.public_bot_id,'name',f.name,'aliasRole',l.alias_role,
   'sourceFileSpaceId',f.id,'status',l.status,'version',l.version,'linkedAt',l.linked_at,'retiredAt',l.retired_at)
   ORDER BY l.linked_at,l.public_bot_id) INTO items FROM a_org_linked_public_bots l JOIN file_spaces f ON l.source_file_space_id=f.id
   WHERE l.org_id=o AND l.ai_org_id=team AND l.status<>'unlinked';
  RETURN jsonb_build_object('items',coalesce(items,'[]'));
 ELSIF op='candidates' THEN
  SELECT jsonb_agg(jsonb_build_object('publicBotId',p.bot_id,'name',f.name,'writeMode',p.write_mode,
   'responsibilities',g.responsibilities) ORDER BY f.name,p.bot_id) INTO items
   FROM a_public_bot_ledger_policies p JOIN file_spaces f ON p.resource_file_space_id=f.id AND f.kind='public-bot'
   LEFT JOIN public_bot_guides g ON g.bot=p.bot_id
   WHERE p.org_id=o AND ledger_active(o,p.bot_id,actor) AND NOT EXISTS(SELECT FROM a_org_linked_public_bots l
    WHERE l.org_id=o AND l.ai_org_id=team AND l.public_bot_id=p.bot_id AND l.status<>'unlinked');
  RETURN jsonb_build_object('items',coalesce(items,'[]'));
 END IF;
 IF op IN ('unlink','replace') THEN
  UPDATE a_org_linked_public_bots SET status='unlinked',unlinked_at=clock_timestamp(),version=version+1
  WHERE org_id=o AND ai_org_id=team AND public_bot_id=b AND version=(x->>'version')::int
  AND (status='source_retired' OR (op='unlink' AND status='active')) RETURNING version INTO ver;
  IF NOT FOUND THEN RAISE serialization_failure; END IF;
  IF op='unlink' THEN RETURN jsonb_build_object('version',ver,'status','unlinked'); END IF;
  IF x->>'replacementId'=b THEN RAISE check_violation; END IF;
  b:=x->>'replacementId';
 ELSIF op IS DISTINCT FROM 'link' THEN RAISE insufficient_privilege;
 END IF;
 IF NOT ledger_active(o,b,actor) THEN RAISE insufficient_privilege; END IF;
 SELECT f.id INTO disk FROM a_public_bot_ledger_policies p JOIN file_spaces f ON f.id=p.resource_file_space_id AND f.org=o
  JOIN public_bot_resource_spaces r ON r.org=o AND r.bot=b AND r.space=f.native
  WHERE p.org_id=o AND p.bot_id=b AND f.kind='public-bot' FOR SHARE OF p;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 INSERT INTO a_org_linked_public_bots(org_id,ai_org_id,public_bot_id,source_file_space_id,alias_role,linked_by)
 VALUES(o,team,b,disk,coalesce(x->>'aliasRole',''),actor)
 ON CONFLICT(org_id,ai_org_id,public_bot_id) DO UPDATE SET status='active',linked_by=actor,linked_at=clock_timestamp(),
 alias_role=excluded.alias_role,retired_at=NULL,unlinked_at=NULL,version=a_org_linked_public_bots.version+1
 WHERE a_org_linked_public_bots.status='unlinked' RETURNING version INTO ver;
 IF NOT FOUND THEN RAISE unique_violation; END IF;
 RETURN jsonb_build_object('version',ver,'sourceFileSpaceId',disk,'status','active');
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.retire_ledger_source() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE b text;o text;prior text:=current_setting('app.org_id',true);
BEGIN
 IF TG_TABLE_NAME='bots' THEN b:=NEW.id;
 ELSIF TG_TABLE_NAME='principals' THEN b:=NEW.bot_id;
 ELSE SELECT bot_id INTO b FROM principals WHERE principal_id=NEW.principal_id AND kind='public_ai' AND platform='rakazo'; END IF;
 SELECT org INTO o FROM public_bot_resource_spaces WHERE bot=b;
 IF o IS NOT NULL THEN
  PERFORM set_config('app.org_id',o,true);
  UPDATE a_public_bot_ledger_policies SET write_mode='none',version=version+1
    WHERE org_id=o AND bot_id=b AND write_mode<>'none';
  UPDATE a_org_linked_public_bots SET status='source_retired',retired_at=clock_timestamp(),version=version+1
    WHERE org_id=o AND public_bot_id=b AND status='active';
  PERFORM set_config('app.org_id',coalesce(prior,''),true);
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER retire_ledger_principal AFTER UPDATE OF status ON principals FOR EACH ROW
 WHEN (NEW.platform='rakazo' AND NEW.kind='public_ai' AND NEW.status<>'active') EXECUTE FUNCTION retire_ledger_source();
CREATE OR REPLACE TRIGGER retire_ledger_roster AFTER UPDATE OF position_id ON public_roster FOR EACH ROW
 WHEN (NEW.position_id IS NULL) EXECUTE FUNCTION retire_ledger_source();
CREATE OR REPLACE TRIGGER archive_ledger_bot AFTER UPDATE OF "archivedAt" ON public.bots FOR EACH ROW
 WHEN (NEW."archivedAt" IS NOT NULL) EXECUTE FUNCTION retire_ledger_source();

-- Keep 01/02's private grants, verified run checks and native upload logic intact.
DO $$ BEGIN
 IF to_regprocedure('torchling_governance.files_before_hybrid(text,text,text,jsonb,text,text)') IS NULL THEN
  ALTER FUNCTION files(text,text,text,jsonb,text,text) RENAME TO files_before_hybrid;
  ALTER FUNCTION file_rights(text,text,text) RENAME TO file_rights_before_hybrid;
 END IF;
END $$;
REVOKE ALL ON FUNCTION files_before_hybrid(text,text,text,jsonb,text,text),file_rights_before_hybrid(text,text,text) FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.file_rights(o text,who text,agent text)
 RETURNS TABLE(id uuid,kind text,name text,native text,quota bigint,authority boolean,owner_access boolean,permission text)
 LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 WITH eligible AS (SELECT 1 WHERE NOT EXISTS(SELECT FROM public_bot_resource_spaces r WHERE r.bot=agent)
  AND NOT EXISTS(SELECT FROM public_bot_catalog c WHERE c.bot=agent)
  AND NOT EXISTS(SELECT FROM principals p WHERE p.bot_id=agent AND p.kind='public_ai'))
 SELECT r.* FROM file_rights_before_hybrid(o,who,agent) r,eligible WHERE r.kind<>'public-bot'
 UNION ALL
 SELECT f.id,f.kind,f.name,f.native,f.quota,false,false,'access'::text FROM file_spaces f,eligible
 WHERE f.org=o AND f.kind='public-bot' AND EXISTS(
  SELECT FROM a_org_linked_public_bots l JOIN ai_organizations a ON a.id=l.ai_org_id AND a.org=o AND a.archived_at IS NULL
  JOIN public.member m ON m."organizationId"=o AND m."userId"=who AND m.role IN ('member','admin','owner')
  JOIN public."user" u ON u.id=who AND u."deactivatedAt" IS NULL
  WHERE l.org_id=o AND l.source_file_space_id=f.id AND l.status IN ('active','source_retired') AND a.owner_id=who
  AND (l.status='source_retired' OR EXISTS(SELECT FROM representative_posts rp JOIN workspace_requests w ON w.id=rp.request
    WHERE rp.bot=l.public_bot_id AND w.org=o AND w.state='approved' AND (rp.recipients IS NULL OR who=ANY(rp.recipients) OR w.applicant=who)))
  AND (agent IS NULL OR EXISTS(SELECT FROM ai_org_members am JOIN public.bots b ON b.id=am.bot AND b."archivedAt" IS NULL
   AND b."userId"=who AND b."spaceId"=coalesce(am.link_space_id,a.space_id) WHERE am.ai_org=a.id AND am.bot=agent)))
$$;
CREATE OR REPLACE FUNCTION torchling_governance.files(o text,sess text,op text,x jsonb,agent text DEFAULT NULL,rid text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE sid uuid:=nullif(x->>'space','')::uuid; who text:=current_setting('app.user_id',true); output jsonb;
 prior text:=current_setting('app.org_id',true);
BEGIN
 PERFORM set_config('app.org_id',o,true);
 IF EXISTS(SELECT FROM file_spaces WHERE id=sid AND kind='public-bot') THEN
  IF op IS NULL OR op NOT IN ('list','read','thumbnail','catalog','catalog_existing')
  OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
  OR (agent IS NULL AND org_role(o,sess) IS NULL) OR (agent IS NOT NULL AND NOT file_caller(o,who,agent,rid))
  OR NOT EXISTS(SELECT FROM file_rights(o,who,agent) r WHERE r.id=sid AND r.permission='access')
  THEN RAISE insufficient_privilege; END IF;
  IF op IN ('read','thumbnail') AND NOT EXISTS(SELECT FROM space_entries e JOIN space_entries d ON d.id=e.parent_id
    WHERE e.space_id=sid AND e.id=(x->>'id')::uuid AND d.name IN ('ledgers','finalized') AND d.parent_id IS NULL)
  THEN RAISE insufficient_privilege; END IF;
  IF op='list' THEN
   IF nullif(x->>'parent','') IS NOT NULL AND NOT EXISTS(SELECT FROM space_entries WHERE space_id=sid
     AND id=(x->>'parent')::uuid AND folder AND name IN ('ledgers','finalized') AND parent_id IS NULL)
    THEN RAISE insufficient_privilege; END IF;
   WITH roots AS (SELECT id FROM space_entries WHERE space_id=sid AND folder AND name IN ('ledgers','finalized') AND parent_id IS NULL),
   visible AS (SELECT e.id,e.name,e.parent_id AS parent,e.folder,e.modified,e.media,coalesce(octet_length(e.content),0) AS size,
     rv.viewed,true AS active FROM space_entries e LEFT JOIN recent_views rv ON rv.entry_id=e.id AND rv.uid=who
     WHERE e.space_id=sid AND e.trashed IS NULL AND (e.id IN (SELECT id FROM roots) OR e.parent_id IN (SELECT id FROM roots)))
   SELECT jsonb_build_object('folders',coalesce(jsonb_agg(to_jsonb(i) ORDER BY name) FILTER(WHERE folder),'[]'),
    'rows',coalesce(jsonb_agg(to_jsonb(i) ORDER BY folder DESC,name) FILTER(WHERE coalesce(x->>'view','')<>'trash' AND
    (CASE WHEN x->>'view'='recent' THEN i.viewed IS NOT NULL ELSE coalesce(x->>'q','')<>'' OR i.parent IS NOT DISTINCT FROM nullif(x->>'parent','')::uuid END)
    AND strpos(lower(i.name),lower(coalesce(x->>'q','')))>0),'[]')) INTO output FROM visible i;
  END IF;
 END IF;
 IF output IS NULL THEN output:=files_before_hybrid(o,sess,op,x,agent,rid); END IF;
 PERFORM set_config('app.org_id',coalesce(prior,''),true);
 RETURN output;
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('app.org_id',coalesce(prior,''),true);
 RAISE;
END $$;

-- Return only a boolean; neither a team id nor its owner is visible to the caller.
CREATE OR REPLACE FUNCTION torchling_governance.public_workflow_node(o text,nodes jsonb) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE prior text:=current_setting('app.org_id',true); blocked boolean;
BEGIN
 PERFORM set_config('app.org_id',o,true);
 SELECT EXISTS(SELECT FROM jsonb_array_elements(nodes) n CROSS JOIN LATERAL
  (VALUES(n->>'botId'),(n->>'assigneeBotId')) v(bot)
  WHERE EXISTS(SELECT FROM public_bot_resource_spaces r WHERE r.org=o AND r.bot=v.bot)
  OR EXISTS(SELECT FROM a_org_linked_public_bots l WHERE l.org_id=o AND l.public_bot_id=v.bot AND l.status<>'unlinked')) INTO blocked;
 PERFORM set_config('app.org_id',coalesce(prior,''),true);
 RETURN blocked;
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('app.org_id',coalesce(prior,''),true);
 RAISE;
END $$;
CREATE OR REPLACE FUNCTION torchling_governance.guard_public_workflow_node() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE o text; nodes jsonb;
BEGIN
 IF TG_TABLE_NAME='ai_org_internal_workflows' THEN
  SELECT org INTO STRICT o FROM ai_organizations WHERE id=NEW.team; nodes:=NEW.nodes;
 ELSE o:=NEW.org; nodes:=NEW.definition->'nodes'; END IF;
 IF public_workflow_node(o,nodes) THEN
  RAISE EXCEPTION '引用的公共 Bot 仅作单向只读数据源，不可排入私有工作流节点' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER guard_public_internal BEFORE INSERT OR UPDATE OF nodes ON ai_org_internal_workflows
 FOR EACH ROW EXECUTE FUNCTION guard_public_workflow_node();
CREATE OR REPLACE TRIGGER guard_public_draft BEFORE INSERT OR UPDATE OF definition ON workflow_draft_revisions
 FOR EACH ROW EXECUTE FUNCTION guard_public_workflow_node();
CREATE OR REPLACE TRIGGER guard_public_release BEFORE INSERT OR UPDATE OF definition ON workflow_releases
 FOR EACH ROW EXECUTE FUNCTION guard_public_workflow_node();
REVOKE ALL ON FUNCTION file_rights(text,text,text),files(text,text,text,jsonb,text,text),linked_public_bots(text,text,uuid,text,jsonb),
 retire_ledger_source(),guard_public_workflow_node(),public_workflow_node(text,jsonb) FROM PUBLIC,rakazo_app;
GRANT EXECUTE ON FUNCTION files(text,text,text,jsonb,text,text),linked_public_bots(text,text,uuid,text,jsonb),
 public_workflow_node(text,jsonb) TO rakazo_app;
DO $$ BEGIN
 IF to_regrole('rakazo_stage_a_evolution') IS NOT NULL THEN
  GRANT EXECUTE ON FUNCTION public_workflow_node(text,jsonb) TO rakazo_stage_a_evolution;
 END IF;
END $$;
COMMIT;
