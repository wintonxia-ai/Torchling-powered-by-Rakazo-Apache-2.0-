BEGIN;
-- A version reference carries no execution, publication or delegation authority.
CREATE TABLE IF NOT EXISTS torchling_governance.profile_workflow_refs (
  org text NOT NULL, owner_id text NOT NULL, space_id text NOT NULL,
  bot text NOT NULL, draft_id uuid, revision integer, stamp bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (org,owner_id,space_id,bot),
  CHECK ((draft_id IS NULL) = (revision IS NULL)),
  FOREIGN KEY (org,owner_id,draft_id,revision)
    REFERENCES torchling_governance.workflow_releases(org,owner_id,draft_id,revision)
);
REVOKE ALL ON torchling_governance.profile_workflow_refs FROM PUBLIC, rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.profile_workflow(sid text, target text, op jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $profile$
DECLARE actor record; org_key text; actor_uid text; space_key text; previous bigint; entries jsonb;
BEGIN
 SELECT * INTO actor FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' THEN RETURN NULL; END IF;
 org_key:=actor.org_id; actor_uid:=actor.user_id; space_key:=actor.scope_id;
 PERFORM 1 FROM public.bots b
 JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=org_key
 JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=actor_uid AND sm.role='owner'
 WHERE b.id=target AND b."userId"=actor_uid AND s.id=space_key AND b."archivedAt" IS NULL
   AND b."parentBotId" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
   AND torchling_governance.workspace_private_bot(org_key,actor_uid,space_key,target)
   AND (EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=org_key AND h.uid=actor_uid AND h.space=space_key)
     OR EXISTS(SELECT FROM torchling_governance.ai_organizations a
       JOIN torchling_governance.ai_org_members am ON am.ai_org=a.id AND am.bot=target
       WHERE a.org=org_key AND a.owner_id=actor_uid AND a.space_id=space_key
         AND (a.is_default IS FALSE OR actor.admin IS TRUE) FOR SHARE OF a,am))
   AND NOT EXISTS(SELECT FROM public.space_members x WHERE x."spaceId"=s.id AND x."userId"<>actor_uid)
 FOR UPDATE OF b FOR SHARE OF s,sm;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF op->>'action' IS DISTINCT FROM 'read' THEN
   IF op->>'action' IS DISTINCT FROM 'set' THEN RETURN NULL; END IF;
   IF (op->>'draft') IS NOT NULL AND NOT EXISTS(
     SELECT FROM torchling_governance.workflow_releases r
     WHERE r.org=org_key AND r.owner_id=actor_uid AND r.space_id=space_key
       AND r.draft_id=(op->>'draft')::uuid AND r.revision=(op->>'revision')::integer
   ) THEN RETURN NULL; END IF;
   SELECT stamp INTO previous FROM torchling_governance.profile_workflow_refs
     WHERE org=org_key AND owner_id=actor_uid AND space_id=space_key AND bot=target FOR UPDATE;
   IF coalesce(previous,0) IS DISTINCT FROM (op->>'stamp')::bigint THEN RETURN '{"code":"CONFLICT"}'; END IF;
   INSERT INTO torchling_governance.profile_workflow_refs AS refs(org,owner_id,space_id,bot,draft_id,revision)
     VALUES(org_key,actor_uid,space_key,target,(op->>'draft')::uuid,(op->>'revision')::integer)
     ON CONFLICT (org,owner_id,space_id,bot) DO UPDATE
     SET draft_id=excluded.draft_id,revision=excluded.revision,stamp=refs.stamp+1;
   RETURN '{"ok":true}';
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.draft_id,'revision',r.revision,
   'name',r.definition->>'name') ORDER BY r.published_at DESC),'[]') INTO entries
 FROM torchling_governance.workflow_releases r
 WHERE r.org=org_key AND r.owner_id=actor_uid AND r.space_id=space_key;
 RETURN jsonb_build_object('versions',entries,'link',(
   SELECT jsonb_build_object('id',draft_id,'revision',revision,'stamp',stamp)
   FROM torchling_governance.profile_workflow_refs
   WHERE org=org_key AND owner_id=actor_uid AND space_id=space_key AND bot=target));
END
$profile$;
REVOKE ALL ON FUNCTION torchling_governance.profile_workflow(text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.profile_workflow(text,text,jsonb) TO rakazo_app;
COMMIT;
