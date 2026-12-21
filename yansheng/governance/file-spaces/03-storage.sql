BEGIN;
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
CREATE TABLE IF NOT EXISTS torchling_governance.storage_bindings(
 org text NOT NULL,uid text NOT NULL,subject text NOT NULL,version uuid NOT NULL DEFAULT gen_random_uuid(),
 sealed text NOT NULL,PRIMARY KEY(org,uid),UNIQUE(org,uid,version),
 FOREIGN KEY(org,uid) REFERENCES public.member("organizationId","userId") ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS torchling_governance.storage_delegations(
 org text NOT NULL,uid text NOT NULL,version uuid NOT NULL,bot text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('access','manage')),root text,revision uuid NOT NULL DEFAULT gen_random_uuid(),
 changed timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(org,uid,bot),
 FOREIGN KEY(org,uid,version) REFERENCES storage_bindings(org,uid,version) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS torchling_governance.storage_states(
 org text NOT NULL,uid text NOT NULL,sess text NOT NULL,state text NOT NULL,verifier text NOT NULL,
 expires timestamptz NOT NULL,PRIMARY KEY(org,uid),FOREIGN KEY(org,uid) REFERENCES public.member("organizationId","userId") ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS torchling_governance.storage_offers(
 run text PRIMARY KEY REFERENCES public.runs(id) ON DELETE CASCADE,revision uuid NOT NULL);
REVOKE ALL ON storage_states,storage_bindings,storage_delegations,storage_offers FROM PUBLIC,rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.storage_bots(o text,who text)
RETURNS TABLE(id text,name text) LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT b.id,b.name FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=o
 JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=who AND sm."organizationId"=o
 WHERE b."userId"=who AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 AND NOT EXISTS(SELECT FROM principals p WHERE p.bot_id=b.id AND (p.status<>'active' OR p.kind='public_ai'))
 AND NOT EXISTS(SELECT FROM representative_posts rp WHERE rp.bot=b.id)
 AND (EXISTS(SELECT FROM personal_workspaces h WHERE h.org=o AND h.uid=who AND h.space=s.id)
 OR EXISTS(SELECT FROM ai_organizations a JOIN ai_org_members m ON m.ai_org=a.id WHERE a.org=o AND a.owner_id=who AND a.space_id=s.id AND m.bot=b.id))
$$;
CREATE OR REPLACE FUNCTION torchling_governance.storage(o text,sess text,op text,x jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE who text:=current_setting('app.user_id',true); b storage_bindings; challenge storage_states; d storage_delegations;
 target text:=x->>'bot'; rid text:=x->>'run'; member_role text; prior text;
BEGIN
 IF op IN ('offer','execute') THEN
  IF NOT file_caller(o,who,target,rid) OR NOT EXISTS(SELECT FROM storage_bots(o,who) WHERE id=target)
    THEN RETURN '{}'; END IF;
  SELECT g.* INTO d FROM storage_delegations g JOIN public.runs r ON r.id=rid
   WHERE g.org=o AND g.uid=who AND g.bot=target AND g.changed<=r."createdAt" AT TIME ZONE 'UTC' FOR SHARE OF g;
  IF NOT FOUND THEN RETURN '{}'; END IF;
  IF op='offer' THEN INSERT INTO storage_offers VALUES(rid,d.revision) ON CONFLICT DO NOTHING; END IF;
  IF NOT EXISTS(SELECT FROM storage_offers WHERE run=rid AND revision=d.revision) THEN RETURN '{}'; END IF;
  SELECT * INTO b FROM storage_bindings WHERE org=o AND uid=who AND version=d.version;
  IF NOT FOUND THEN RETURN '{}'; END IF;
  RETURN jsonb_build_object('role',d.role,'root',d.root,'version',b.version,'revision',d.revision,
   'sealed',CASE WHEN op='execute' THEN b.sealed END);
 END IF;
 member_role:=org_role(o,sess);
 IF member_role IS NULL THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array('storage',o,who)::text,0));
 SELECT * INTO b FROM storage_bindings WHERE org=o AND uid=who;
 CASE op
 WHEN 'status' THEN
  RETURN jsonb_build_object('configuredByMe',member_role IN ('owner','admin'),'bound',b.uid IS NOT NULL,'version',b.version,
   'bots',CASE WHEN b.uid IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'role',g.role,'root',g.root) ORDER BY t.name)
    FROM storage_bots(o,who) t LEFT JOIN storage_delegations g ON g.org=o AND g.uid=who AND g.bot=t.id),'[]') END);
 WHEN 'begin' THEN
  DELETE FROM storage_states WHERE org=o AND uid=who;
  INSERT INTO storage_states VALUES(o,who,sess,x->>'state',x->>'verifier',clock_timestamp()+interval '5 minutes');
 WHEN 'consume' THEN
  SELECT * INTO challenge FROM storage_states s WHERE s.org=o AND s.uid=who AND s.sess=storage.sess AND s.state=x->>'state'
   AND s.expires>clock_timestamp() AND s.verifier<>'' FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  UPDATE storage_states SET verifier='' WHERE org=o AND uid=who;
  RETURN jsonb_build_object('verifier',challenge.verifier);
 WHEN 'bind','unbind' THEN
  IF op='bind' THEN
   DELETE FROM storage_states s WHERE s.org=o AND s.uid=who AND s.sess=storage.sess AND s.state=x->>'state'
    AND s.expires>clock_timestamp() AND s.verifier='';
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  ELSE DELETE FROM storage_states s WHERE s.org=o AND s.uid=who;
  END IF;
  DELETE FROM storage_bindings WHERE org=o AND uid=who;
  IF op='bind' THEN INSERT INTO storage_bindings(org,uid,subject,sealed) VALUES(o,who,x->>'subject',x->>'sealed'); END IF;
  INSERT INTO file_grant_events(org,actor,subject_type,subject_id,new_role) VALUES(o,who,'storage',who,op);
 WHEN 'binding' THEN
  IF b.uid IS NULL THEN RAISE insufficient_privilege; END IF;
  RETURN jsonb_build_object('version',b.version,'sealed',b.sealed);
 WHEN 'delegate' THEN
  IF b.uid IS NULL OR b.version::text IS DISTINCT FROM x->>'version' OR
   NOT EXISTS(SELECT FROM storage_bots(o,who) WHERE id=target) THEN RAISE insufficient_privilege; END IF;
  DELETE FROM storage_delegations WHERE org=o AND uid=who AND bot=target RETURNING role INTO prior;
  IF x->>'role' IS DISTINCT FROM 'revoke' THEN
   INSERT INTO storage_delegations(org,uid,version,bot,role,root) VALUES(o,who,b.version,target,x->>'role',nullif(x->>'root',''));
  END IF;
  INSERT INTO file_grant_events(org,actor,subject_type,subject_id,previous,new_role) VALUES(o,who,'storage-bot',target,prior,x->>'role');
 ELSE RAISE insufficient_privilege;
 END CASE;
 RETURN '{"ok":true}';
END $$;
REVOKE ALL ON FUNCTION storage_bots(text,text),storage(text,text,text,jsonb) FROM PUBLIC,rakazo_app;
GRANT EXECUTE ON FUNCTION storage(text,text,text,jsonb) TO rakazo_app;
COMMIT;
