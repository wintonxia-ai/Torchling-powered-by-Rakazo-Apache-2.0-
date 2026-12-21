-- Apply after both messaging scripts, company-workspaces and torchling-groups.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE torchling_governance.dialogue_files DROP CONSTRAINT IF EXISTS dialogue_files_bytes_check;
ALTER TABLE torchling_governance.dialogue_files ADD CONSTRAINT dialogue_files_bytes_check CHECK(octet_length(bytes) BETWEEN 1 AND 209715200);
ALTER TABLE torchling_governance.public_bot_files DROP CONSTRAINT IF EXISTS public_bot_files_contents_check;
ALTER TABLE torchling_governance.public_bot_files ADD CONSTRAINT public_bot_files_contents_check CHECK(octet_length(contents) BETWEEN 1 AND 209715200);
CREATE TABLE IF NOT EXISTS torchling_governance.group_files (
 group_id text NOT NULL, message_id text NOT NULL, mime text NOT NULL,
 bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 209715200),
 PRIMARY KEY(group_id,message_id),
 FOREIGN KEY(group_id,message_id) REFERENCES torchling_governance.group_messages(group_id,message_id) ON DELETE CASCADE);
ALTER TABLE torchling_governance.group_files ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS group_files_visible ON torchling_governance.group_files;
CREATE POLICY group_files_visible ON torchling_governance.group_files TO rakazo_app
 USING (EXISTS (SELECT FROM torchling_governance.group_readable_messages m
 WHERE m.group_id=group_files.group_id AND m.message_id=group_files.message_id
 AND EXISTS (SELECT FROM torchling_governance.group_participants p
 WHERE p.group_id=m.group_id AND p.kind='human' AND p.subject_id=current_setting('app.user_id',true)
 AND p.left_at IS NULL AND p.revoked_at IS NULL AND m.seq>=p.visible_from)))
 WITH CHECK (EXISTS (SELECT FROM torchling_governance.group_readable_messages m
 WHERE m.group_id=group_files.group_id AND m.message_id=group_files.message_id AND m.author_id=current_setting('app.user_id',true)));
CREATE TABLE IF NOT EXISTS torchling_governance.chat_uploads (
 id uuid PRIMARY KEY, org text NOT NULL, space_id text NOT NULL, owner_id text NOT NULL,
 bot text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
 channel text NOT NULL,
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 180), mime text NOT NULL,
 bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 209715200),
 created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE torchling_governance.chat_uploads DROP CONSTRAINT IF EXISTS chat_uploads_channel_check;
ALTER TABLE torchling_governance.chat_uploads ADD CONSTRAINT chat_uploads_channel_check CHECK(channel IN ('bot','desk') OR channel ~ '^assignment:[a-f0-9-]{1,64}$');
CREATE INDEX IF NOT EXISTS chat_uploads_scope ON torchling_governance.chat_uploads(space_id,owner_id,bot,channel,created_at DESC);
ALTER TABLE torchling_governance.chat_uploads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chat_uploads_owner ON torchling_governance.chat_uploads;
CREATE POLICY chat_uploads_owner ON torchling_governance.chat_uploads TO rakazo_app
 USING(space_id=current_setting('app.space_id',true) AND owner_id=current_setting('app.user_id',true)
 AND current_setting('app.rls_bypass',true)='off');
REVOKE ALL ON torchling_governance.group_files,torchling_governance.chat_uploads FROM PUBLIC;
REVOKE ALL ON torchling_governance.group_files,torchling_governance.chat_uploads FROM rakazo_app;
CREATE OR REPLACE VIEW torchling_governance.visible_group_files WITH (security_barrier=true) AS
 SELECT f.* FROM torchling_governance.group_files f
 WHERE EXISTS (SELECT FROM torchling_governance.group_readable_messages m
 JOIN torchling_governance.group_participants p ON p.group_id=m.group_id
 WHERE m.group_id=f.group_id AND m.message_id=f.message_id AND p.kind='human'
 AND p.subject_id=current_setting('app.user_id',true) AND p.left_at IS NULL
 AND p.revoked_at IS NULL AND m.seq>=p.visible_from);
CREATE OR REPLACE VIEW torchling_governance.authored_group_files WITH (security_barrier=true) AS
 SELECT f.* FROM torchling_governance.group_files f WHERE EXISTS (
 SELECT FROM torchling_governance.group_readable_messages m WHERE m.group_id=f.group_id
 AND m.message_id=f.message_id AND m.author_id=current_setting('app.user_id',true))
 WITH CASCADED CHECK OPTION;
CREATE OR REPLACE VIEW torchling_governance.own_chat_uploads WITH (security_barrier=true) AS
 SELECT * FROM torchling_governance.chat_uploads WHERE space_id=current_setting('app.space_id',true)
 AND owner_id=current_setting('app.user_id',true) AND current_setting('app.rls_bypass',true)='off'
 WITH CASCADED CHECK OPTION;
REVOKE ALL ON torchling_governance.visible_group_files,torchling_governance.authored_group_files,
 torchling_governance.own_chat_uploads FROM PUBLIC,rakazo_app;
GRANT SELECT ON torchling_governance.visible_group_files TO rakazo_app;
GRANT INSERT ON torchling_governance.authored_group_files TO rakazo_app;
GRANT SELECT,INSERT ON torchling_governance.own_chat_uploads TO rakazo_app;
COMMIT;
