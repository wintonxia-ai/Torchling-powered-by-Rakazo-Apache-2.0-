-- Online extension. No changes to Stage A tables, policies or installation receipts.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
DO $$ BEGIN IF current_user <> 'tlowner' THEN RAISE EXCEPTION 'Install as tlowner'; END IF; END $$;
CREATE SCHEMA IF NOT EXISTS torchling_discussion AUTHORIZATION tlowner;
REVOKE ALL ON SCHEMA torchling_discussion FROM PUBLIC;
GRANT USAGE ON SCHEMA torchling_discussion TO rakazo_app;

CREATE TABLE IF NOT EXISTS torchling_discussion.switches (
 org text NOT NULL, space_id text NOT NULL, group_id text NOT NULL,
 paused_by text, paused_at timestamptz, pause_version bigint NOT NULL DEFAULT 0,
 PRIMARY KEY(org,space_id,group_id), CHECK((paused_by IS NULL)=(paused_at IS NULL)),
 FOREIGN KEY(org,space_id,group_id) REFERENCES group_conversations(org,space_id,group_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS torchling_discussion.replies (
 org text NOT NULL, space_id text NOT NULL, group_id text NOT NULL,
 source_message_id text NOT NULL, bot_participant_id uuid NOT NULL, pause_version bigint NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','done','discarded','failed')),
 body text, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), answered_at timestamptz,
 PRIMARY KEY(org,space_id,group_id,source_message_id,bot_participant_id),
 FOREIGN KEY(org,space_id,group_id) REFERENCES group_conversations(org,space_id,group_id) ON DELETE CASCADE,
 FOREIGN KEY(group_id,source_message_id) REFERENCES group_messages(group_id,message_id) ON DELETE CASCADE,
 FOREIGN KEY(source_message_id,bot_participant_id) REFERENCES group_mentions(message_id,participant_id) ON DELETE CASCADE,
 CHECK((body IS NOT NULL)=(state='done'))
);
ALTER TABLE torchling_discussion.switches ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_discussion.switches FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_discussion.replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_discussion.replies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scoped ON torchling_discussion.switches;
CREATE POLICY scoped ON torchling_discussion.switches TO rakazo_app USING (
 space_id=current_setting('app.space_id',true) AND pi_member(org,current_setting('app.user_id',true))
 AND EXISTS (SELECT FROM group_participants p WHERE p.group_id=switches.group_id AND p.kind='human'
 AND p.subject_id=current_setting('app.user_id',true) AND p.left_at IS NULL AND p.revoked_at IS NULL
 AND project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at)))
 WITH CHECK (space_id=current_setting('app.space_id',true) AND pi_member(org,current_setting('app.user_id',true))
 AND EXISTS (SELECT FROM group_participants p WHERE p.group_id=switches.group_id AND p.kind='human'
 AND p.subject_id=current_setting('app.user_id',true) AND p.left_at IS NULL AND p.revoked_at IS NULL
 AND project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at)
 AND (p.role IN ('owner','admin') OR EXISTS (SELECT FROM visible_workspaces(p.org,p.subject_id) v WHERE v.id=p.space_id AND v.manager))));
DROP POLICY IF EXISTS scoped ON torchling_discussion.replies;
CREATE POLICY scoped ON torchling_discussion.replies TO rakazo_app USING (
 space_id=current_setting('app.space_id',true) AND pi_member(org,current_setting('app.user_id',true))
 AND EXISTS (SELECT FROM group_readable_messages m WHERE m.group_id=replies.group_id AND m.message_id=source_message_id))
 WITH CHECK (space_id=current_setting('app.space_id',true) AND pi_member(org,current_setting('app.user_id',true))
 AND EXISTS (SELECT FROM group_readable_messages m JOIN group_participants b ON b.group_id=m.group_id
 WHERE m.group_id=replies.group_id AND m.message_id=source_message_id AND m.author_id=current_setting('app.user_id',true)
 AND b.participant_id=bot_participant_id AND b.kind='bot'));
REVOKE ALL ON torchling_discussion.switches,torchling_discussion.replies FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT,UPDATE(paused_by,paused_at,pause_version) ON torchling_discussion.switches TO rakazo_app;
GRANT SELECT,INSERT,UPDATE(state,body,answered_at) ON torchling_discussion.replies TO rakazo_app;

-- One projection before group creation. Admission still goes through group_bots under lock.
CREATE OR REPLACE FUNCTION torchling_discussion.candidates(o text,s text)
RETURNS TABLE(id text,name text,kind text) LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT b.id,b.name,CASE WHEN h.uid IS NULL THEN 'public' ELSE 'private' END
 FROM group_people(o,s,current_setting('app.user_id',true)) a
 JOIN public.spaces x ON x."organizationId"=o AND x."deletingAt" IS NULL AND x."pausedAt" IS NULL
 JOIN public.bots b ON b."spaceId"=x.id AND b."archivedAt" IS NULL AND b."spawnKey" IS NULL AND b."parentBotId" IS NULL
 LEFT JOIN personal_workspaces h ON h.org=o AND h.uid=a.id AND h.uid=b."userId" AND h.space=x.id
 WHERE a.id=current_setting('app.user_id',true) AND (
   (h.uid IS NOT NULL AND bot_access_workspace(o,a.id,b.id,x.id)=x.id)
   OR EXISTS(SELECT FROM public_bot_catalog c JOIN representative_posts p ON p.bot=c.bot
      JOIN workspace_requests w ON w.org=c.org AND w.id=p.request AND w.kind='bot' AND w.state='approved' AND w.result_id=c.bot
      JOIN group_bot_invite_grants g ON g.org=c.org AND g.user_id=a.id AND g.bot_kind='public'
      WHERE c.org=o AND c.bot=b.id AND c.space=x.id AND g.revoked_at IS NULL AND g.granted_at<=clock_timestamp()
       AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp()) AND g.project_space_id IS NULL
       AND bot_access_workspace(o,a.id,b.id,x.id)=c.catalog AND bot_principal_active(o,b.id)))
 ORDER BY b.name,b.id
$$;
REVOKE ALL ON FUNCTION torchling_discussion.candidates(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_discussion.candidates(text,text) TO rakazo_app;

-- Close the exact grant on ordinary departure, not only on directory revocation.
CREATE OR REPLACE FUNCTION torchling_discussion.departed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 WITH closed AS (UPDATE group_bot_shares SET revoked_at=clock_timestamp()
  WHERE group_id=NEW.group_id AND owner_id=NEW.subject_id AND owner_key=NEW.member_key AND revoked_at IS NULL RETURNING share_id)
 UPDATE group_participants b SET left_at=clock_timestamp(),end_kind='share_revoked',end_actor_id=NEW.subject_id,
 last_visible_seq=(SELECT next_seq-1 FROM group_conversations WHERE group_id=NEW.group_id)
 WHERE b.group_id=NEW.group_id AND b.kind='bot' AND b.left_at IS NULL AND b.share_id IN(SELECT share_id FROM closed);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION torchling_discussion.departed() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER discussion_departed AFTER UPDATE OF left_at ON group_participants
 FOR EACH ROW WHEN (NEW.kind='human' AND OLD.left_at IS NULL AND NEW.left_at IS NOT NULL)
 EXECUTE FUNCTION torchling_discussion.departed();

-- Remember a revocation only when the transition itself proves prior membership.
-- An old conversation alone is insufficient to reconstruct an unknown cutoff.
CREATE TABLE IF NOT EXISTS torchling_discussion.removals (
 org text NOT NULL,bot text NOT NULL, membership text NOT NULL REFERENCES public.member(id) ON DELETE CASCADE,
 cutoff timestamptz NOT NULL, PRIMARY KEY(org,bot,membership)
);
ALTER TABLE torchling_discussion.removals ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_discussion.removals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_discussion.removals FROM PUBLIC,rakazo_app;
DROP POLICY IF EXISTS internal ON torchling_discussion.removals;
CREATE POLICY internal ON torchling_discussion.removals TO tlowner USING (current_user='tlowner');
CREATE OR REPLACE FUNCTION torchling_discussion.removed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 INSERT INTO torchling_discussion.removals(org,bot,membership,cutoff)
 SELECT w.org,NEW.bot,m.id,clock_timestamp() FROM workspace_requests w JOIN public.member m ON m."organizationId"=w.org
 WHERE w.id=NEW.request AND w.state='approved' AND w.result_id=NEW.bot AND w.applicant<>m."userId"
 AND (OLD.recipients IS NULL OR m."userId"=ANY(OLD.recipients))
 AND NEW.recipients IS NOT NULL AND NOT (m."userId"=ANY(NEW.recipients))
 ON CONFLICT(org,bot,membership) DO UPDATE SET cutoff=excluded.cutoff;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION torchling_discussion.removed() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER discussion_removed AFTER UPDATE OF recipients ON representative_posts
 FOR EACH ROW WHEN (OLD.recipients IS DISTINCT FROM NEW.recipients) EXECUTE FUNCTION torchling_discussion.removed();

CREATE OR REPLACE FUNCTION torchling_discussion.history(o text,target text)
RETURNS TABLE(reason text,cutoff timestamptz,joined_at timestamptz) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 WITH scope AS (
 SELECT d.id,CASE WHEN NOT a.allowed OR pr.status='revoked' THEN 'revoked' ELSE cs.reason END AS why,
   CASE WHEN a.allowed THEN 'infinity'::timestamptz ELSE removed.cutoff END AS until_at,m."createdAt" AS joined
 FROM public_bot_catalog c JOIN public_chat_state cs ON cs.org=c.org AND cs.bot=c.bot AND cs.space=c.space
 JOIN public.bots b ON b.id=c.bot AND (b."archivedAt" IS NULL OR cs.reason='retired')
 JOIN representative_posts p ON p.bot=c.bot
 JOIN workspace_requests w ON w.org=c.org AND w.id=p.request AND w.result_id=c.bot AND w.kind='bot' AND w.state='approved'
 JOIN public.member m ON m."organizationId"=c.org AND m."userId"=current_setting('app.user_id',true)
 JOIN bot_dm d ON d.org=c.org AND d.bot=c.bot AND d.member_id=m."userId"
 JOIN visible_workspaces(o,current_setting('app.user_id',true)) v ON v.id=c.catalog AND v.kind='shared'
 LEFT JOIN rakazo_organization_binding rb ON rb.platform_organization_id=c.org
 LEFT JOIN principals pr ON pr.organization_id=rb.organization_id AND pr.bot_id=c.bot AND pr.platform='rakazo' AND pr.kind='public_ai'
 LEFT JOIN torchling_discussion.removals removed ON removed.org=c.org AND removed.bot=c.bot AND removed.membership=m.id
 CROSS JOIN LATERAL (SELECT (p.recipients IS NULL OR m."userId"=ANY(p.recipients) OR w.applicant=m."userId") IS TRUE AS allowed) a
 WHERE c.org=o AND c.bot=target AND pi_member(o,m."userId"))
 SELECT why,until_at,joined AT TIME ZONE 'UTC' FROM scope WHERE why IS NOT NULL AND EXISTS(SELECT FROM bot_dm_turn t
 WHERE t.conversation=scope.id AND t.created_at<until_at AND t.created_at>=joined AT TIME ZONE 'UTC'
 AND NOT workbench_hidden('service',t.conversation::text,t.seq::text))
$$;
REVOKE ALL ON FUNCTION torchling_discussion.history(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_discussion.history(text,text) TO rakazo_app;

CREATE TABLE IF NOT EXISTS torchling_discussion.turn_failures (
 seq bigint PRIMARY KEY REFERENCES bot_dm_turn(seq) ON DELETE CASCADE,
 code text NOT NULL CHECK(code IN ('timeout','busy','denied','quota','policy','unavailable','failed'))
);
ALTER TABLE torchling_discussion.turn_failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_discussion.turn_failures FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own ON torchling_discussion.turn_failures;
CREATE POLICY own ON torchling_discussion.turn_failures FOR SELECT TO rakazo_app USING (EXISTS (
 SELECT FROM bot_dm_turn t JOIN bot_dm d ON d.id=t.conversation WHERE t.seq=turn_failures.seq AND pi_member(d.org,d.member_id)));
DROP POLICY IF EXISTS worker ON torchling_discussion.turn_failures;
CREATE POLICY worker ON torchling_discussion.turn_failures FOR INSERT TO rakazo_app WITH CHECK(
 EXISTS (SELECT FROM bot_dm_turn t JOIN bot_dm d ON d.id=t.conversation WHERE t.seq=turn_failures.seq AND t.state='failed'
 AND (public.app_rls_bypass() OR pi_member(d.org,d.member_id))));
REVOKE ALL ON torchling_discussion.turn_failures FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT ON torchling_discussion.turn_failures TO rakazo_app;
COMMIT;
