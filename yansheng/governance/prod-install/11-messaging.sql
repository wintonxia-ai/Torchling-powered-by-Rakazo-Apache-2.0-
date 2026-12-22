-- The two messaging DDLs and rich-file-preview run immediately before this step.
-- Prisma sets user and space, but not necessarily org. Always resolve it from the space.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;

CREATE OR REPLACE FUNCTION torchling_governance.pi_member(company text, actor text, elevated boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT current_setting('app.rls_bypass',true)='off'
   AND actor=nullif(current_setting('app.user_id',true),'')
   AND company=coalesce(nullif(current_setting('app.org_id',true),''),company)
   AND EXISTS (SELECT FROM public.spaces s
     JOIN public.member m ON m."organizationId"=s."organizationId"
     JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
     WHERE s.id=nullif(current_setting('app.space_id',true),'') AND s."organizationId"=company
       AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND u.id=actor
       AND (m.role IN ('admin','owner') OR (NOT elevated AND m.role='member')))
$$;
REVOKE ALL ON FUNCTION torchling_governance.pi_member(text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.pi_member(text,text,boolean) TO rakazo_app,torchling_workspace_reader;

-- Legacy review and project-lead checks used absence of RLS as a proxy for
-- complete visibility. Bind them to the actual reader and FORCE state instead.
DO $patch$
DECLARE f regprocedure; body text; old text; replacement text;
BEGIN
 FOR f,old,replacement IN SELECT * FROM (VALUES
  ('torchling_governance.gov_review_scope(text,text,uuid)'::regprocedure,
   'NOT row_security_active(''torchling_governance.dm_review_scope''::regclass)',
   'current_user=''torchling_workspace_reader'' AND row_security_active(''torchling_governance.dm_review_scope''::regclass)'),
  ('torchling_governance.check_governance_access()'::regprocedure,
   'OR EXISTS (SELECT FROM pg_class WHERE oid=''torchling_governance.dm_review_scope''::regclass AND relrowsecurity)',
   'OR NOT EXISTS (SELECT FROM pg_class WHERE oid=''torchling_governance.dm_review_scope''::regclass AND relrowsecurity AND relforcerowsecurity)'),
  ('torchling_governance.t47_current_lead(text,text)'::regprocedure,
   'OR row_security_active(''torchling_governance.project_admin_grant''::regclass)',
   'OR current_user<>''tlowner'' OR NOT row_security_active(''torchling_governance.project_admin_grant''::regclass)')
 ) AS edits(sig,needle,updated)
 LOOP
  body:=pg_get_functiondef(f);
  IF strpos(body,replacement)=0 THEN
   IF strpos(body,old)=0 THEN RAISE EXCEPTION 'Review changed scope guard %',f; END IF;
   EXECUTE replace(body,old,replacement);
  END IF;
 END LOOP;
END
$patch$;
ALTER FUNCTION torchling_governance.repair_group_memberships() SET row_security=on;
ALTER TABLE torchling_governance.dm_review_scope ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.dm_review_scope FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS review_reader ON torchling_governance.dm_review_scope;
CREATE POLICY review_reader ON torchling_governance.dm_review_scope FOR SELECT TO torchling_workspace_reader
 USING (torchling_governance.pi_member(org,reviewer));

DO $chat$
DECLARE target text;
BEGIN
 FOREACH target IN ARRAY ARRAY['bot_dm','bot_dm_turn','bot_dm_review_log','bot_dm_model_consents',
    'direct_messages','dialogue_files','dialogue_preferences','group_files','chat_uploads']
 LOOP
  EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',target);
  EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY',target);
 END LOOP;
END
$chat$;
DROP POLICY IF EXISTS dm_owner ON torchling_governance.bot_dm;
CREATE POLICY dm_owner ON torchling_governance.bot_dm TO rakazo_app,tlowner
 USING (public.app_rls_bypass() OR torchling_governance.pi_member(org,member_id));
DROP POLICY IF EXISTS dm_review ON torchling_governance.bot_dm;
CREATE POLICY dm_review ON torchling_governance.bot_dm FOR SELECT TO rakazo_app
 USING (torchling_governance.gov_review_scope(org,current_setting('app.user_id',true),id));
DROP POLICY IF EXISTS dm_turn ON torchling_governance.bot_dm_turn;
CREATE POLICY dm_turn ON torchling_governance.bot_dm_turn TO rakazo_app,tlowner
 USING (EXISTS (SELECT FROM torchling_governance.bot_dm d WHERE d.id=conversation))
 WITH CHECK (EXISTS (SELECT FROM torchling_governance.bot_dm d WHERE d.id=conversation
   AND (public.app_rls_bypass() OR torchling_governance.pi_member(d.org,d.member_id))));
DROP POLICY IF EXISTS dm_consent ON torchling_governance.bot_dm_model_consents;
CREATE POLICY dm_consent ON torchling_governance.bot_dm_model_consents TO rakazo_app
 USING (EXISTS (SELECT FROM torchling_governance.bot_dm d WHERE d.id=conversation
   AND (public.app_rls_bypass() OR torchling_governance.pi_member(d.org,d.member_id))));
DROP POLICY IF EXISTS dm_review_log ON torchling_governance.bot_dm_review_log;
CREATE POLICY dm_review_log ON torchling_governance.bot_dm_review_log FOR INSERT TO rakazo_app
 WITH CHECK (EXISTS (SELECT FROM torchling_governance.bot_dm d WHERE d.id=conversation
   AND torchling_governance.gov_review_scope(d.org,reviewer,d.id)));
GRANT SELECT(reply_to,reply_answer) ON torchling_governance.bot_dm_turn TO rakazo_app;

-- A fresh membership cannot inherit its predecessor's DMs. Only the sender may
-- create a message, and only for an active peer in that same organization.
REVOKE INSERT ON torchling_governance.direct_messages FROM rakazo_app;
GRANT INSERT(org,sender,recipient,request_id,body,reply_to) ON torchling_governance.direct_messages TO rakazo_app;
DROP POLICY IF EXISTS direct_pair ON torchling_governance.direct_messages;
CREATE POLICY direct_pair ON torchling_governance.direct_messages TO rakazo_app
 USING (EXISTS (SELECT FROM public.member m WHERE m.id IN (sender,recipient)
   AND m."organizationId"=org AND torchling_governance.pi_member(org,m."userId")))
 WITH CHECK (EXISTS (SELECT FROM public.member m JOIN public.member p ON p."organizationId"=m."organizationId"
   JOIN public."user" u ON u.id=p."userId" AND u."deactivatedAt" IS NULL
   WHERE m.id=sender AND p.id=recipient AND p.role IN ('owner','admin','member')
    AND m."organizationId"=org AND torchling_governance.pi_member(org,m."userId")));
REVOKE INSERT ON torchling_governance.dialogue_files FROM rakazo_app;
DROP POLICY IF EXISTS direct_file ON torchling_governance.dialogue_files;
CREATE POLICY direct_file ON torchling_governance.dialogue_files FOR SELECT TO rakazo_app
 USING (EXISTS (SELECT FROM torchling_governance.direct_messages d WHERE d.seq=dialogue_files.seq));
DROP POLICY IF EXISTS own_preferences ON torchling_governance.dialogue_preferences;
CREATE POLICY own_preferences ON torchling_governance.dialogue_preferences TO rakazo_app
 USING (EXISTS (SELECT FROM public.member m WHERE m.id=member_id
   AND torchling_governance.pi_member(m."organizationId",m."userId")));

-- The file views are owner-rights views with their own visibility predicates
-- and CHECK OPTION. FORCE also applies to the owner behind these projections.
ALTER POLICY group_files_visible ON torchling_governance.group_files TO tlowner;
ALTER POLICY chat_uploads_owner ON torchling_governance.chat_uploads TO tlowner
 USING (space_id=current_setting('app.space_id',true) AND torchling_governance.pi_member(org,owner_id))
 WITH CHECK (space_id=current_setting('app.space_id',true) AND torchling_governance.pi_member(org,owner_id)
   AND EXISTS (SELECT FROM public.bots b WHERE b.id=bot AND b."spaceId"=space_id AND b."archivedAt" IS NULL));
REVOKE INSERT ON torchling_governance.own_chat_uploads FROM rakazo_app;
GRANT INSERT(id,org,space_id,owner_id,bot,channel,name,mime,bytes) ON torchling_governance.own_chat_uploads TO rakazo_app;
-- The author can inspect only files still visible to the same active participant.
CREATE OR REPLACE VIEW torchling_governance.authored_group_files WITH (security_barrier=true) AS
 SELECT f.* FROM torchling_governance.group_files f WHERE EXISTS (
 SELECT FROM torchling_governance.group_readable_messages m WHERE m.group_id=f.group_id
 AND m.message_id=f.message_id AND m.author_id=current_setting('app.user_id',true))
 WITH CASCADED CHECK OPTION;
GRANT SELECT(group_id,message_id,mime,bytes) ON torchling_governance.authored_group_files TO rakazo_app;
DROP POLICY IF EXISTS group_org ON torchling_governance.group_messages;
CREATE POLICY group_org ON torchling_governance.group_messages AS RESTRICTIVE TO rakazo_app,tlowner
 USING (current_user='tlowner' OR public.app_rls_bypass() OR torchling_governance.pi_member(org,current_setting('app.user_id',true)));
COMMIT;
