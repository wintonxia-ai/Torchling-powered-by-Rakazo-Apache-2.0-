-- Install as governance owner after work and project. Always install
-- torchling-project-group-access.sql last, then run the isolated probes.
-- No native communication writes. Observe only the old Space membership key.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, torchling_governance, pg_temp;
-- Never classify memberships hidden by a tenant policy as deleted.
SET LOCAL row_security = off;
DO $requires$
BEGIN
  IF to_regprocedure('torchling_governance.project_group_period_valid(text,text,text,timestamptz)') IS NULL
    OR NOT has_function_privilege('rakazo_app',
      'torchling_governance.project_group_period_valid(text,text,text,timestamptz)','EXECUTE') THEN
    RAISE EXCEPTION 'Install torchling-project.sql with project_group_period_valid before groups';
  END IF;
END;
$requires$;
LOCK TABLE public.space_members IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS torchling_governance.group_conversations (
  org text NOT NULL REFERENCES torchling_governance.company_workspaces(org),
  space_id text NOT NULL,
  group_id text PRIMARY KEY CHECK (left(group_id,4)='tlg_'),
  thread_id text UNIQUE NOT NULL CHECK (left(thread_id,4)='tlt_'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  creator_id text NOT NULL, request_id uuid NOT NULL,
  next_seq integer NOT NULL DEFAULT 0 CHECK (next_seq>=0),
  visibility_epoch bigint NOT NULL DEFAULT 1 CHECK (visibility_epoch>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org,space_id,group_id), UNIQUE (org,space_id,creator_id,request_id),
  FOREIGN KEY (space_id,org) REFERENCES public.spaces(id,"organizationId")
);
ALTER TABLE torchling_governance.group_conversations ADD COLUMN IF NOT EXISTS freeze_id uuid;

-- Enterprise grants have no project. Project grants name the actual business Space.
-- Only an enrolled governance operator writes the allowlist. Revocations stay recorded.
CREATE TABLE IF NOT EXISTS torchling_governance.group_bot_invite_grants (
  grant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL REFERENCES torchling_governance.company_workspaces(org),
  user_id text NOT NULL, bot_kind text NOT NULL CHECK (bot_kind IN ('public','project')),
  project_space_id text, granted_by text NOT NULL, granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz, revoked_at timestamptz,
  CHECK ((bot_kind='public')=(project_space_id IS NULL)),
  CHECK (expires_at IS NULL OR expires_at > granted_at),
  FOREIGN KEY (project_space_id,org) REFERENCES public.spaces(id,"organizationId"),
  FOREIGN KEY (org,user_id) REFERENCES public.member("organizationId","userId") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS group_valid_grant ON torchling_governance.group_bot_invite_grants
  (org,user_id,bot_kind,project_space_id) WHERE revoked_at IS NULL;
ALTER TABLE torchling_governance.group_bot_invite_grants ADD COLUMN IF NOT EXISTS project_member_key text;

CREATE TABLE IF NOT EXISTS torchling_governance.group_bot_shares (
  org text NOT NULL, space_id text NOT NULL, group_id text NOT NULL,
  share_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id text NOT NULL, owner_key text NOT NULL, bot_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), revoked_at timestamptz,
  UNIQUE (group_id,share_id,bot_id),
  FOREIGN KEY (org,space_id,group_id) REFERENCES torchling_governance.group_conversations(org,space_id,group_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS group_live_share ON torchling_governance.group_bot_shares
  (group_id,bot_id) WHERE revoked_at IS NULL;

-- T07 and T09. The Space membership id distinguishes re-provisioned accounts.
CREATE TABLE IF NOT EXISTS torchling_governance.group_participants (
  org text NOT NULL, space_id text NOT NULL, group_id text NOT NULL,
  participant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('human','bot')),
  subject_id text NOT NULL, member_key text, display_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','admin','member')),
  bot_kind text CHECK (bot_kind IN ('private','public','project')),
  share_id uuid, invite_id uuid UNIQUE, visible_from int NOT NULL CHECK (visible_from>=0),
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  left_at timestamptz, last_visible_seq int, end_actor_id text,
  end_kind text CHECK (end_kind IN ('leave','remove','share_revoked','leader_revoked')),
  revoked_at timestamptz, revoked_by text,
  read_seq int NOT NULL DEFAULT -1 CHECK (read_seq>=-1),
  pinned boolean NOT NULL DEFAULT false, muted boolean NOT NULL DEFAULT false,
  UNIQUE (group_id,participant_id), UNIQUE (group_id,participant_id,subject_id),
  FOREIGN KEY (org,space_id,group_id) REFERENCES torchling_governance.group_conversations(org,space_id,group_id),
  FOREIGN KEY (group_id,share_id,subject_id) REFERENCES torchling_governance.group_bot_shares(group_id,share_id,bot_id),
  CHECK ((kind='human')=(member_key IS NOT NULL)),
  CHECK ((kind='bot')=(bot_kind IS NOT NULL)),
  CHECK ((bot_kind IS NOT DISTINCT FROM 'private')=(share_id IS NOT NULL)),
  CHECK (kind='human' OR role='member'),
  CHECK ((left_at IS NULL)=(last_visible_seq IS NULL) AND (left_at IS NULL)=(end_kind IS NULL)
         AND (left_at IS NULL)=(end_actor_id IS NULL)),
  CHECK (last_visible_seq IS NULL OR last_visible_seq>=visible_from-1),
  CHECK ((revoked_at IS NULL)=(revoked_by IS NULL) AND (revoked_at IS NULL OR left_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS group_current_subject ON torchling_governance.group_participants
  (group_id,kind,subject_id) WHERE left_at IS NULL;
ALTER TABLE torchling_governance.group_participants ALTER COLUMN role SET DEFAULT 'member';
CREATE UNIQUE INDEX IF NOT EXISTS group_current_owner ON torchling_governance.group_participants
  (group_id) WHERE role='owner' AND left_at IS NULL;
CREATE INDEX IF NOT EXISTS group_person_periods ON torchling_governance.group_participants
  (org,space_id,subject_id,group_id,visible_from) WHERE kind='human' AND revoked_at IS NULL;

-- The approval belongs to one frozen generation and one already-active period.
CREATE TABLE IF NOT EXISTS torchling_governance.group_owner_recoveries (
  freeze_id uuid PRIMARY KEY, approval_id uuid NOT NULL UNIQUE,
  org text NOT NULL, space_id text NOT NULL, group_id text NOT NULL,
  participant_id uuid NOT NULL, subject_id text NOT NULL, member_key text NOT NULL,
  operator_id text NOT NULL, db_login name NOT NULL DEFAULT session_user,
  recovered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org,space_id,group_id) REFERENCES torchling_governance.group_conversations(org,space_id,group_id),
  FOREIGN KEY (group_id,participant_id,subject_id)
    REFERENCES torchling_governance.group_participants(group_id,participant_id,subject_id),
  CHECK (operator_id<>subject_id)
);

CREATE TABLE IF NOT EXISTS torchling_governance.group_invites (
  org text NOT NULL, space_id text NOT NULL, group_id text NOT NULL,
  invite_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inviter_period uuid NOT NULL, inviter_id text NOT NULL, inviter_name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('human','bot')),
  target_id text NOT NULL, target_key text, target_name text NOT NULL,
  share_id uuid,
  state text NOT NULL CHECK (state IN ('pending','accepted','declined','withdrawn','expired')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '7 days'),
  decided_at timestamptz, decided_by text,
  UNIQUE (group_id,invite_id,target_id),
  FOREIGN KEY (org,space_id,group_id) REFERENCES torchling_governance.group_conversations(org,space_id,group_id),
  FOREIGN KEY (group_id,inviter_period,inviter_id)
    REFERENCES torchling_governance.group_participants(group_id,participant_id,subject_id),
  FOREIGN KEY (group_id,share_id,target_id) REFERENCES torchling_governance.group_bot_shares(group_id,share_id,bot_id),
  CHECK ((kind='human')=(target_key IS NOT NULL)),
  CHECK (kind='bot' OR share_id IS NULL),
  CHECK (kind='human' OR state='accepted'),
  CHECK ((state='pending')=(decided_at IS NULL) AND (state='pending')=(decided_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS group_pending_target ON torchling_governance.group_invites
  (group_id,kind,target_id) WHERE state='pending';
CREATE INDEX IF NOT EXISTS group_invite_inbox ON torchling_governance.group_invites
  (org,space_id,target_id) WHERE state='pending';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='torchling_governance.group_participants'::regclass
                 AND conname='group_participant_admission') THEN
    ALTER TABLE torchling_governance.group_participants ADD CONSTRAINT group_participant_admission
      FOREIGN KEY (group_id,invite_id,subject_id)
      REFERENCES torchling_governance.group_invites(group_id,invite_id,target_id);
  END IF;
END;
$$;

-- T10 and T11. Body is sealed by the service with the tenant/thread/message as AAD.
CREATE TABLE IF NOT EXISTS torchling_governance.group_messages (
  org text NOT NULL, space_id text NOT NULL, group_id text NOT NULL,
  message_id text PRIMARY KEY CHECK (left(message_id,4)='tlm_'),
  seq integer NOT NULL CHECK (seq>=0), author_period uuid NOT NULL, author_id text NOT NULL,
  request_id uuid NOT NULL, digest text NOT NULL, body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz, revoked_by text,
  CHECK ((revoked_at IS NULL)=(revoked_by IS NULL)),
  UNIQUE (group_id,message_id), UNIQUE (group_id,seq), UNIQUE (group_id,author_id,request_id),
  FOREIGN KEY (org,space_id,group_id) REFERENCES torchling_governance.group_conversations(org,space_id,group_id),
  FOREIGN KEY (group_id,author_period,author_id)
    REFERENCES torchling_governance.group_participants(group_id,participant_id,subject_id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.group_mentions (
  org text NOT NULL, space_id text NOT NULL, group_id text NOT NULL,
  message_id text NOT NULL, participant_id uuid NOT NULL,
  intent text NOT NULL CHECK (intent IN ('mention','consult')),
  PRIMARY KEY (message_id,participant_id),
  FOREIGN KEY (org,space_id,group_id) REFERENCES torchling_governance.group_conversations(org,space_id,group_id),
  FOREIGN KEY (group_id,message_id) REFERENCES torchling_governance.group_messages(group_id,message_id),
  FOREIGN KEY (group_id,participant_id) REFERENCES torchling_governance.group_participants(group_id,participant_id)
);

-- Caller cannot be supplied as a function argument. work_people locks the actor,
-- workspace status and target memberships with the same rules as the work service.
CREATE OR REPLACE FUNCTION torchling_governance.group_people(p_org text,p_space text,p_target text)
RETURNS TABLE(id text,name text,space_name text,member_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NULL OR p_space IS NULL
     OR p_space IS DISTINCT FROM NULLIF(current_setting('app.space_id',true),'')
     OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' THEN RETURN; END IF;
  RETURN QUERY
    SELECT w.id,w.name,w.space_name,s.id
    FROM torchling_governance.work_people(p_org,p_space,p_target) w
    JOIN public.space_members s ON s."organizationId"=p_org AND s."spaceId"=p_space AND s."userId"=w.id;
END;
$$;

-- A passive expiry has no row event. Until the bridge writes the durable
-- freeze, deny management as soon as this group's original owner period lapses.
-- These predicates run as the invoker, under the same tenant scope as the query.
CREATE OR REPLACE FUNCTION torchling_governance.group_management_open(p_org text,p_space text,p_group text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (SELECT FROM torchling_governance.group_conversations c
    JOIN torchling_governance.group_participants p ON p.group_id=c.group_id
    WHERE c.org=p_org AND c.space_id=p_space AND c.group_id=p_group AND c.freeze_id IS NULL
      AND p.kind='human' AND p.role='owner' AND p.left_at IS NULL AND p.revoked_at IS NULL
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE);
$$;

-- For pending human invitations both parties are bound at issue time. The
-- inviter's actual participation may have started much earlier. Bots have no
-- human target and require their own independent directory checks.
CREATE OR REPLACE FUNCTION torchling_governance.group_invite_valid(
  p_group text,p_issuer uuid,p_target text,p_created timestamptz)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (SELECT FROM torchling_governance.group_participants p
    WHERE p.group_id=p_group AND p.participant_id=p_issuer AND p.kind='human'
      AND p.left_at IS NULL AND p.revoked_at IS NULL AND p.joined_at<=p_created
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p_created) IS TRUE
      AND (p_target IS NULL OR (p.role IN ('owner','admin')
        AND torchling_governance.project_group_period_valid(p.org,p.space_id,p_target,p_created) IS TRUE)));
$$;

-- A private Bot depends on its exact share. Ordinary departure alone does not
-- cancel a share. Both its original issuance and the issuing period must stand.
CREATE OR REPLACE FUNCTION torchling_governance.group_share_valid(p_group text,p_share uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (SELECT FROM torchling_governance.group_bot_shares s
    JOIN torchling_governance.group_participants p ON p.group_id=s.group_id AND p.kind='human'
      AND p.subject_id=s.owner_id AND p.member_key=s.owner_key AND p.revoked_at IS NULL
      AND p.joined_at<=s.created_at AND (p.left_at IS NULL OR p.left_at>=s.created_at)
    WHERE s.group_id=p_group AND s.share_id=p_share AND s.revoked_at IS NULL
      AND torchling_governance.project_group_period_valid(s.org,s.space_id,s.owner_id,s.created_at) IS TRUE
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE);
$$;

-- Only insertion of a brand new T06 can bootstrap an owner. ON CONFLICT DO
-- NOTHING never fires this row trigger. App DML cannot name the role column.
CREATE OR REPLACE FUNCTION torchling_governance.bootstrap_group_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE creator record;
BEGIN
  IF NEW.creator_id IS DISTINCT FROM NULLIF(current_setting('app.user_id',true),'')
     OR NEW.freeze_id IS NOT NULL THEN RAISE EXCEPTION 'Invalid group creator'; END IF;
  SELECT p.* INTO STRICT creator FROM torchling_governance.group_people(NEW.org,NEW.space_id,NEW.creator_id) p;
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,kind,subject_id,member_key,display_name,role,visible_from)
    VALUES (NEW.org,NEW.space_id,NEW.group_id,'human',creator.id,creator.member_key,creator.name,'owner',0);
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER bootstrap_group_owner AFTER INSERT ON torchling_governance.group_conversations
FOR EACH ROW EXECUTE FUNCTION torchling_governance.bootstrap_group_owner();

-- Deny admissions at the database boundary too. Only monotone closure,
-- withdrawal, leaving and reading/sending by surviving members remain possible.
CREATE OR REPLACE FUNCTION torchling_governance.guard_group_admission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE frozen uuid;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF TG_TABLE_NAME='group_participants' THEN
      IF OLD.left_at IS NOT NULL AND NEW.left_at IS DISTINCT FROM OLD.left_at
         OR OLD.role='owner' AND NEW.left_at IS NOT NULL AND NEW.revoked_at IS NULL THEN
        RAISE EXCEPTION 'Cannot reopen a period or abandon ownership' USING ERRCODE='42501';
      END IF;
      RETURN NEW;
    ELSIF TG_TABLE_NAME='group_bot_shares' THEN
      IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL THEN
        RAISE EXCEPTION 'Cannot reopen a share' USING ERRCODE='42501';
      END IF;
      RETURN NEW;
    ELSIF OLD.state<>'pending' OR NEW.state='pending' THEN
      RAISE EXCEPTION 'Cannot reopen an invitation' USING ERRCODE='42501';
    ELSIF NEW.state<>'accepted' THEN RETURN NEW;
    END IF;
  END IF;
  SELECT c.freeze_id INTO STRICT frozen FROM torchling_governance.group_conversations c
    WHERE c.org=NEW.org AND c.space_id=NEW.space_id AND c.group_id=NEW.group_id FOR UPDATE;
  IF frozen IS NOT NULL THEN
    RAISE EXCEPTION 'Frozen group' USING ERRCODE='42501';
  END IF;
  IF TG_TABLE_NAME='group_participants' THEN
    IF NEW.kind='human' AND torchling_governance.project_group_period_valid(
        NEW.org,NEW.space_id,NEW.subject_id,NEW.joined_at) IS NOT TRUE THEN
      RAISE EXCEPTION 'Expired admission' USING ERRCODE='42501';
    END IF;
    -- Only the governance-owned T06 bootstrap can insert an owner.
    IF NEW.role='owner' THEN RETURN NEW; END IF;
    IF NEW.share_id IS NOT NULL AND NOT torchling_governance.group_share_valid(NEW.group_id,NEW.share_id) THEN
      RAISE EXCEPTION 'Invalid private share' USING ERRCODE='42501';
    END IF;
    IF NEW.invite_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM torchling_governance.group_invites i WHERE i.group_id=NEW.group_id AND i.invite_id=NEW.invite_id
        AND i.state='accepted' AND i.kind=NEW.kind AND i.target_id=NEW.subject_id
        AND i.target_key IS NOT DISTINCT FROM NEW.member_key AND i.share_id IS NOT DISTINCT FROM NEW.share_id
        AND torchling_governance.group_invite_valid(i.group_id,i.inviter_period,
          CASE WHEN i.kind='human' THEN i.target_id END,i.created_at)) THEN
      RAISE EXCEPTION 'Invalid admission authority' USING ERRCODE='42501';
    END IF;
  ELSIF TG_TABLE_NAME='group_invites' THEN
    IF NOT torchling_governance.group_invite_valid(NEW.group_id,NEW.inviter_period,
         CASE WHEN NEW.kind='human' THEN NEW.target_id END,NEW.created_at)
       OR (NEW.share_id IS NOT NULL AND NOT torchling_governance.group_share_valid(NEW.group_id,NEW.share_id)) THEN
      RAISE EXCEPTION 'Invalid invitation authority' USING ERRCODE='42501';
    END IF;
  ELSIF TG_TABLE_NAME='group_bot_shares' THEN
    IF torchling_governance.project_group_period_valid(NEW.org,NEW.space_id,NEW.owner_id,NEW.created_at) IS NOT TRUE
       OR NOT EXISTS (SELECT FROM torchling_governance.group_participants p
         WHERE p.group_id=NEW.group_id AND p.kind='human' AND p.subject_id=NEW.owner_id
           AND p.member_key=NEW.owner_key AND p.left_at IS NULL AND p.revoked_at IS NULL
           AND p.joined_at<=NEW.created_at
           AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE) THEN
      RAISE EXCEPTION 'Invalid share authority' USING ERRCODE='42501';
    END IF;
  END IF;
  IF NOT torchling_governance.group_management_open(NEW.org,NEW.space_id,NEW.group_id) THEN
    RAISE EXCEPTION 'Group management is unavailable' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER guard_group_period BEFORE INSERT OR UPDATE OF left_at
ON torchling_governance.group_participants FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_group_admission();
CREATE OR REPLACE TRIGGER guard_group_invitation BEFORE INSERT OR UPDATE OF state
ON torchling_governance.group_invites FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_group_admission();
CREATE OR REPLACE TRIGGER guard_group_share BEFORE INSERT OR UPDATE OF revoked_at
ON torchling_governance.group_bot_shares FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_group_admission();

-- Sealing the body or waiting for another writer may span the deadline.
-- Recheck the exact original human period at the actual message mutation.
CREATE OR REPLACE FUNCTION torchling_governance.guard_group_message()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE caller text := NULLIF(current_setting('app.user_id',true),'');
BEGIN
  PERFORM 1 FROM torchling_governance.group_conversations c
    WHERE c.org=NEW.org AND c.space_id=NEW.space_id AND c.group_id=NEW.group_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT FROM torchling_governance.group_participants p
      JOIN public.space_members sm ON sm."organizationId"=p.org AND sm."spaceId"=p.space_id
        AND sm."userId"=p.subject_id AND sm.id=p.member_key
    WHERE p.group_id=NEW.group_id AND p.kind='human' AND p.subject_id=caller
      AND p.left_at IS NULL AND p.revoked_at IS NULL
      AND ((TG_OP='INSERT' AND NEW.author_period=p.participant_id AND NEW.author_id=caller)
        OR (TG_OP='UPDATE' AND p.role='owner' AND NEW.revoked_at IS NOT NULL AND NEW.revoked_by=caller))
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE
  ) THEN RAISE EXCEPTION 'Invalid message authority' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER guard_group_message BEFORE INSERT OR UPDATE OF revoked_at
ON torchling_governance.group_messages FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_group_message();

CREATE OR REPLACE FUNCTION torchling_governance.freeze_group_management(p_group text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE torchling_governance.group_conversations SET freeze_id=gen_random_uuid(),visibility_epoch=visibility_epoch+1
    WHERE group_id=p_group AND freeze_id IS NULL;
  UPDATE torchling_governance.group_invites SET state='withdrawn',decided_at=clock_timestamp(),decided_by='governance'
    WHERE group_id=p_group AND state='pending';
  -- A later recovery must not implicitly reinstate any former administrator.
  UPDATE torchling_governance.group_participants SET role='member'
    WHERE group_id=p_group AND left_at IS NULL AND role='admin';
END;
$$;

CREATE OR REPLACE FUNCTION torchling_governance.on_group_owner_exit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM torchling_governance.freeze_group_management(OLD.group_id);
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER freeze_after_owner_exit AFTER UPDATE OF left_at
ON torchling_governance.group_participants FOR EACH ROW
WHEN (OLD.role='owner' AND OLD.left_at IS NULL AND NEW.left_at IS NOT NULL)
EXECUTE FUNCTION torchling_governance.on_group_owner_exit();

-- No browser-accessible grant to this function. The operator must supply the
-- external approval reference, exact freeze generation and exact live period.
CREATE OR REPLACE FUNCTION torchling_governance.recover_group_owner(
  p_org text,p_space text,p_group text,p_freeze uuid,p_period uuid,p_approval uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := NULLIF(current_setting('app.user_id',true),'');
  target text;
  login_key text;
BEGIN
  IF caller IS NULL OR p_approval IS NULL OR session_user='rakazo_app' THEN
    RAISE EXCEPTION 'Governance approval required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.member e WHERE e."organizationId"=p_org AND e."userId"=caller
    AND e.role IN ('owner','admin') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Enterprise administrator required' USING ERRCODE='42501'; END IF;
  SELECT p.subject_id INTO STRICT target FROM torchling_governance.group_participants p
    WHERE p.org=p_org AND p.space_id=p_space AND p.group_id=p_group AND p.participant_id=p_period
      AND p.kind='human' AND p.subject_id<>caller AND p.left_at IS NULL AND p.revoked_at IS NULL
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE;
  SELECT x.member_key INTO STRICT login_key FROM torchling_governance.group_people(p_org,p_space,target) x
    WHERE x.id=target;
  PERFORM 1 FROM torchling_governance.group_conversations c
    WHERE c.org=p_org AND c.space_id=p_space AND c.group_id=p_group AND c.freeze_id=p_freeze FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM torchling_governance.group_participants p
      WHERE p.group_id=p_group AND p.role='owner' AND p.left_at IS NULL) THEN
    RAISE EXCEPTION 'Not the requested frozen group';
  END IF;
  UPDATE torchling_governance.group_participants SET role='owner'
    WHERE group_id=p_group AND participant_id=p_period AND subject_id=target AND member_key=login_key
      AND kind='human' AND role='member' AND left_at IS NULL AND revoked_at IS NULL
      AND torchling_governance.project_group_period_valid(org,space_id,subject_id,joined_at) IS TRUE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No eligible successor'; END IF;
  INSERT INTO torchling_governance.group_owner_recoveries
    (freeze_id,approval_id,org,space_id,group_id,participant_id,subject_id,member_key,operator_id)
    VALUES (p_freeze,p_approval,p_org,p_space,p_group,p_period,target,login_key,caller);
  UPDATE torchling_governance.group_conversations SET freeze_id=NULL,visibility_epoch=visibility_epoch+1
    WHERE group_id=p_group AND freeze_id=p_freeze;
END;
$$;

CREATE OR REPLACE FUNCTION torchling_governance.group_set_admin(
  p_org text,p_space text,p_group text,p_period uuid,p_admin boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := NULLIF(current_setting('app.user_id',true),'');
  login_key text;
  target text;
  target_key text;
BEGIN
  SELECT x.member_key INTO login_key FROM torchling_governance.group_people(p_org,p_space,caller) x WHERE x.id=caller;
  IF NOT FOUND OR p_admin IS NULL THEN RETURN false; END IF;
  PERFORM 1 FROM torchling_governance.group_conversations c
    WHERE c.org=p_org AND c.space_id=p_space AND c.group_id=p_group AND c.freeze_id IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM torchling_governance.group_participants p
      WHERE p.group_id=p_group AND p.role='owner' AND p.subject_id=caller AND p.member_key=login_key
        AND p.left_at IS NULL AND p.revoked_at IS NULL
        AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE)
    THEN RETURN false; END IF;
  SELECT p.subject_id INTO target FROM torchling_governance.group_participants p
    WHERE p.group_id=p_group AND p.participant_id=p_period AND p.kind='human'
      AND p.role=CASE WHEN p_admin THEN 'member' ELSE 'admin' END AND p.left_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT x.member_key INTO target_key FROM torchling_governance.group_people(p_org,p_space,target) x WHERE x.id=target;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE torchling_governance.group_participants SET role=CASE WHEN p_admin THEN 'admin' ELSE 'member' END
    WHERE group_id=p_group AND participant_id=p_period AND member_key=target_key AND left_at IS NULL
      AND torchling_governance.project_group_period_valid(org,space_id,subject_id,joined_at) IS TRUE
      AND torchling_governance.group_management_open(org,space_id,group_id);
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT p_admin THEN
    UPDATE torchling_governance.group_invites SET state='withdrawn',decided_at=clock_timestamp(),decided_by=caller
      WHERE group_id=p_group AND inviter_period=p_period AND state='pending';
  END IF;
  UPDATE torchling_governance.group_conversations SET visibility_epoch=visibility_epoch+1 WHERE group_id=p_group;
  RETURN true;
END;
$$;

-- The same exact union of periods protects history, single reads, unread counts,
-- cursors and the source of a work order. No earliest-join / latest-leave envelope.
CREATE OR REPLACE VIEW torchling_governance.group_readable_messages WITH (security_barrier=true) AS
SELECT m.* FROM torchling_governance.group_messages m
WHERE m.space_id=NULLIF(current_setting('app.space_id',true),'')
  AND current_setting('app.rls_bypass',true)='off' AND m.revoked_at IS NULL
  AND EXISTS (
    SELECT 1 FROM torchling_governance.group_participants p
    JOIN public.space_members sm ON sm."organizationId"=p.org AND sm."spaceId"=p.space_id
      AND sm."userId"=p.subject_id AND sm.id=p.member_key AND sm.role IN ('owner','member')
    JOIN public.member e ON e."organizationId"=p.org AND e."userId"=p.subject_id
      AND e.role IN ('owner','admin','member')
    JOIN public."user" u ON u.id=p.subject_id AND u."deactivatedAt" IS NULL
    WHERE p.org=m.org AND p.space_id=m.space_id AND p.group_id=m.group_id
      AND p.kind='human' AND p.subject_id=NULLIF(current_setting('app.user_id',true),'')
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE
      AND p.revoked_at IS NULL AND p.visible_from<=m.seq
      AND (p.left_at IS NULL OR m.seq<=p.last_visible_seq)
      AND EXISTS (SELECT 1 FROM torchling_governance.visible_workspaces(p.org,p.subject_id) v
                  WHERE v.id=p.space_id AND (v.kind<>'shared' OR v.manager))
    -- Also defend a standalone view read spanning a bridge commit. If the
    -- checked period changed, the row lock rechecks the updated tuple.
    FOR SHARE OF p
  );

-- Directory is a projection, never a resource-Space grant. Lock eligibility rows
-- while admitting a Bot. Private shares are bound to the owner's membership and
-- to a specific grant id, so re-sharing cannot revive a previous admission.
CREATE OR REPLACE FUNCTION torchling_governance.group_bots(p_org text,p_space text,p_group text)
RETURNS TABLE(id text,name text,bot_kind text,own_private boolean,share_id uuid,
              can_invite boolean,participant_id uuid,joined_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := NULLIF(current_setting('app.user_id',true),'');
  login_key text;
BEGIN
  IF caller IS NULL THEN RETURN; END IF;
  SELECT x.member_key INTO login_key FROM torchling_governance.group_people(p_org,p_space,caller) x;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM torchling_governance.group_conversations c
    WHERE c.org=p_org AND c.space_id=p_space AND c.group_id=p_group FOR SHARE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM torchling_governance.group_participants p
      WHERE p.group_id=p_group AND p.kind='human' AND p.subject_id=caller AND p.member_key=login_key
        AND p.left_at IS NULL AND p.revoked_at IS NULL
        AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE)
    THEN RETURN; END IF;

  PERFORM 1 FROM torchling_governance.group_bot_invite_grants g
    WHERE g.org=p_org AND g.user_id=caller AND g.revoked_at IS NULL
      AND (g.project_space_id IS NULL OR g.project_space_id=p_space)
    ORDER BY g.grant_id FOR SHARE;
  PERFORM 1 FROM torchling_governance.personal_workspaces h
    WHERE h.org=p_org AND (h.uid=caller OR EXISTS (
      SELECT 1 FROM torchling_governance.group_bot_shares s
      WHERE s.group_id=p_group AND s.owner_id=h.uid AND s.revoked_at IS NULL))
    ORDER BY h.uid FOR SHARE;
  PERFORM 1 FROM public.space_members sm JOIN torchling_governance.company_workspaces c
    ON c.org=sm."organizationId" AND c.shared=sm."spaceId"
    WHERE c.org=p_org AND sm."userId"=caller FOR SHARE OF sm;
  PERFORM 1 FROM torchling_governance.public_bot_resource_spaces r
    WHERE r.org=p_org ORDER BY r.bot FOR SHARE;
  PERFORM 1 FROM torchling_governance.public_bot_resource_spaces r
    JOIN torchling_governance.representative_posts post ON post.bot=r.bot
    JOIN torchling_governance.workspace_requests req ON req.id=post.request
    WHERE r.org=p_org ORDER BY r.bot FOR SHARE OF post,req;

  RETURN QUERY
    WITH permitted AS MATERIALIZED (
      SELECT g.bot_kind FROM torchling_governance.group_bot_invite_grants g
      WHERE g.org=p_org AND g.user_id=caller AND g.revoked_at IS NULL
        AND g.granted_at<=clock_timestamp() AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
        AND ((g.bot_kind='public' AND g.project_space_id IS NULL)
          OR (g.bot_kind='project' AND g.project_space_id=p_space AND g.project_member_key=login_key))
    ), shares AS MATERIALIZED (
      SELECT s.* FROM torchling_governance.group_bot_shares s
      JOIN LATERAL torchling_governance.group_people(p_org,p_space,s.owner_id) a
        ON a.id=s.owner_id AND a.member_key=s.owner_key
      WHERE s.org=p_org AND s.space_id=p_space AND s.group_id=p_group AND s.revoked_at IS NULL
        AND torchling_governance.group_share_valid(s.group_id,s.share_id)
    ), visible AS MATERIALIZED (
      SELECT b.id,b.name,
        CASE WHEN h.uid IS NOT NULL THEN 'private' WHEN r.bot IS NOT NULL THEN 'public' ELSE 'project' END AS category,
        (h.uid IS NOT NULL AND h.uid=caller) AS mine,s.share_id
      FROM public.bots b
      JOIN public.spaces ws ON ws.id=b."spaceId" AND ws."organizationId"=p_org
      JOIN torchling_governance.company_workspaces c ON c.org=p_org
      JOIN public.spaces catalog ON catalog.id=c.shared AND catalog."organizationId"=p_org
      LEFT JOIN torchling_governance.personal_workspaces h ON h.org=p_org AND h.space=ws.id AND h.uid=b."userId"
      LEFT JOIN shares s ON s.bot_id=b.id AND s.owner_id=h.uid
      LEFT JOIN torchling_governance.public_bot_resource_spaces r ON r.org=p_org AND r.space=ws.id AND r.bot=b.id
      WHERE b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
        AND ws."pausedAt" IS NULL AND ws."deletingAt" IS NULL
        AND ((h.uid IS NOT NULL AND r.bot IS NULL AND (h.uid=caller OR s.share_id IS NOT NULL)
              AND torchling_governance.bot_access_workspace(p_org,h.uid,b.id,ws.id)=ws.id)
          OR (r.bot IS NOT NULL AND h.uid IS NULL AND catalog."pausedAt" IS NULL AND catalog."deletingAt" IS NULL
              AND EXISTS (SELECT 1 FROM torchling_governance.public_bot_catalog pub
                          WHERE pub.org=p_org AND pub.catalog=c.shared AND pub.bot=b.id AND pub.space=ws.id)
              AND NOT EXISTS (SELECT 1 FROM torchling_governance.representative_posts rp
                WHERE rp.bot=b.id AND NOT EXISTS (
                  SELECT 1 FROM torchling_governance.workspace_requests w WHERE w.org=p_org AND w.id=rp.request
                    AND w.result_id=b.id AND w.kind='bot' AND w.state='approved'))
              AND torchling_governance.bot_access_workspace(p_org,caller,b.id,ws.id)=c.shared)
          OR (r.bot IS NULL AND h.uid IS NULL AND ws.id=p_space
              AND EXISTS (SELECT 1 FROM torchling_governance.visible_workspaces(p_org,caller) v
                          WHERE v.id=p_space AND v.kind='project')
              AND torchling_governance.bot_access_workspace(p_org,caller,b.id,ws.id)=p_space))
      ORDER BY b.id FOR SHARE OF b,ws,catalog
    )
    SELECT v.id,v.name,v.category,v.mine,v.share_id,
      torchling_governance.group_management_open(p_org,p_space,p_group) AND
        CASE WHEN v.category='private' THEN v.share_id IS NOT NULL
             ELSE EXISTS (SELECT 1 FROM permitted a WHERE a.bot_kind=v.category) END,
      p.participant_id,p.joined_at
    FROM visible v LEFT JOIN torchling_governance.group_participants p
      ON p.group_id=p_group AND p.kind='bot' AND p.subject_id=v.id AND p.bot_kind=v.category
      AND p.share_id IS NOT DISTINCT FROM v.share_id AND p.left_at IS NULL AND p.revoked_at IS NULL
    ORDER BY p.joined_at,v.id;
END;
$$;

-- One row only for the precise, currently readable message. This function is
-- VOLATILE so the query after the lock sees decisions committed by the lock holder.
CREATE OR REPLACE FUNCTION torchling_governance.group_work_source(
  p_org text,p_space text,p_thread text,p_message text)
RETURNS TABLE(group_id text,origin_bot_id text,active boolean,bot_ids text[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := NULLIF(current_setting('app.user_id',true),'');
  login_key text;
  gid text;
  present boolean;
BEGIN
  IF caller IS NULL OR p_space IS NULL OR p_org IS NULL OR p_thread IS NULL OR p_message IS NULL
     OR p_space IS DISTINCT FROM NULLIF(current_setting('app.space_id',true),'')
     OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
     OR left(p_thread,4)<>'tlt_' OR left(p_message,4)<>'tlm_' THEN RETURN; END IF;
  SELECT x.member_key INTO login_key FROM torchling_governance.group_people(p_org,p_space,caller) x
    WHERE x.id=caller;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT c.group_id INTO gid FROM torchling_governance.group_conversations c
    WHERE c.org=p_org AND c.space_id=p_space AND c.thread_id=p_thread FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM torchling_governance.group_readable_messages m
      WHERE m.org=p_org AND m.space_id=p_space AND m.group_id=gid AND m.message_id=p_message)
    THEN RETURN; END IF;
  SELECT EXISTS (SELECT 1 FROM torchling_governance.group_participants p
      WHERE p.org=p_org AND p.space_id=p_space AND p.group_id=gid AND p.kind='human'
        AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE
        AND p.subject_id=caller AND p.member_key=login_key AND p.left_at IS NULL AND p.revoked_at IS NULL)
    INTO present;
  RETURN QUERY SELECT gid,NULL::text,present,
    CASE WHEN present THEN ARRAY(SELECT b.id FROM torchling_governance.group_bots(p_org,p_space,gid) b
      WHERE b.participant_id IS NOT NULL ORDER BY b.joined_at,b.id) ELSE ARRAY[]::text[] END
    WHERE EXISTS (SELECT FROM torchling_governance.group_readable_messages m
      WHERE m.org=p_org AND m.space_id=p_space AND m.group_id=gid AND m.message_id=p_message);
END;
$$;

-- The private helper runs only under an already locked conversation. Closing the
-- current period and revoking older intervals are two different operations.
CREATE OR REPLACE FUNCTION torchling_governance.close_group_periods(
  p_group text,p_user text,p_actor text,p_key text,p_until timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  cutoff integer;
  stamp timestamptz := clock_timestamp();
  changed boolean := false;
BEGIN
  IF p_until IS NULL THEN RAISE EXCEPTION 'Missing group cutoff' USING ERRCODE='22004'; END IF;
  SELECT c.next_seq-1 INTO STRICT cutoff FROM torchling_governance.group_conversations c
    WHERE c.group_id=p_group FOR UPDATE;
  UPDATE torchling_governance.group_invites i SET state='withdrawn',decided_at=stamp,decided_by=p_actor
    WHERE i.group_id=p_group AND i.state='pending' AND (
      (i.inviter_id=p_user AND EXISTS (
        SELECT FROM torchling_governance.group_participants a WHERE a.group_id=p_group
          AND a.participant_id=i.inviter_period AND (p_key IS NULL OR a.member_key=p_key)
          AND (i.created_at<=p_until OR a.joined_at<=p_until)))
      OR (i.kind='human' AND i.target_id=p_user AND i.created_at<=p_until AND (p_key IS NULL OR i.target_key=p_key)));
  changed := FOUND;
  UPDATE torchling_governance.group_bot_shares SET revoked_at=stamp
    WHERE group_id=p_group AND owner_id=p_user AND revoked_at IS NULL AND (p_key IS NULL OR owner_key=p_key)
      AND created_at<=p_until;
  changed := changed OR FOUND;
  UPDATE torchling_governance.group_participants p
    SET left_at=stamp,last_visible_seq=cutoff,end_actor_id=p_actor,end_kind='share_revoked'
    WHERE p.group_id=p_group AND p.kind='bot' AND p.left_at IS NULL
      AND EXISTS (SELECT 1 FROM torchling_governance.group_bot_shares s
                  WHERE s.group_id=p_group AND s.share_id=p.share_id AND s.owner_id=p_user
                    AND (p_key IS NULL OR s.owner_key=p_key) AND s.created_at<=p_until);
  changed := changed OR FOUND;
  UPDATE torchling_governance.group_participants
    SET left_at=coalesce(left_at,stamp),last_visible_seq=coalesce(last_visible_seq,cutoff),
        end_actor_id=coalesce(end_actor_id,p_actor),
        end_kind=coalesce(end_kind,CASE WHEN p_key IS NULL THEN 'leader_revoked' ELSE 'remove' END),
        revoked_at=stamp,revoked_by=p_actor
    WHERE group_id=p_group AND kind='human' AND subject_id=p_user AND revoked_at IS NULL
      AND (p_key IS NULL OR member_key=p_key) AND joined_at<=p_until;
  IF FOUND OR changed THEN
    UPDATE torchling_governance.group_conversations SET visibility_epoch=visibility_epoch+1 WHERE group_id=p_group;
  END IF;
END;
$$;

-- Preserve the original full-scope and exact-key callers. NULL is never an
-- unbounded expiry. Only this private compatibility path uses positive infinity.
CREATE OR REPLACE FUNCTION torchling_governance.close_group_periods(
  p_group text,p_user text,p_actor text,p_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM torchling_governance.close_group_periods(p_group,p_user,p_actor,p_key,'infinity'::timestamptz);
END;
$$;

-- Called by the project bridge with OLD.valid_until, even when a renewal has
-- already replaced the source row. Do not query the renewed authority here.
CREATE OR REPLACE FUNCTION torchling_governance.expire_group_access(
  p_org text,p_space text,p_user text,p_until timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE gid text;
BEGIN
  IF p_until IS NULL OR p_org IS NULL OR p_space IS NULL OR p_user IS NULL THEN
    RAISE EXCEPTION 'Missing group expiry boundary' USING ERRCODE='22004';
  END IF;
  IF p_until>clock_timestamp() OR btrim(p_org)='' OR btrim(p_space)='' OR btrim(p_user)='' THEN
    RAISE EXCEPTION 'Invalid group expiry boundary' USING ERRCODE='22023';
  END IF;
  FOR gid IN SELECT c.group_id FROM torchling_governance.group_conversations c
    WHERE c.org=p_org AND c.space_id=p_space ORDER BY c.group_id FOR UPDATE
  LOOP
    PERFORM torchling_governance.close_group_periods(gid,p_user,'project_expiry',NULL,p_until);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION torchling_governance.close_group_access(
  p_group text,p_user text,p_actor text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM torchling_governance.close_group_periods(p_group,p_user,p_actor,NULL);
END;
$$;

-- An independent enterprise-wide invitation grant is not a Space membership.
-- A project-scoped one must be issued to its current key. Legacy grants with no
-- proof of that key are retained for reconciliation but cannot authorize admission.
CREATE OR REPLACE FUNCTION torchling_governance.bind_group_project_grant()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NEW.bot_kind='project' THEN
    SELECT sm.id INTO STRICT NEW.project_member_key FROM public.space_members sm
      WHERE sm."organizationId"=NEW.org AND sm."spaceId"=NEW.project_space_id
        AND sm."userId"=NEW.user_id AND sm.role IN ('owner','member') FOR SHARE;
  ELSE
    NEW.project_member_key := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER bind_group_project_grant BEFORE INSERT ON torchling_governance.group_bot_invite_grants
FOR EACH ROW EXECUTE FUNCTION torchling_governance.bind_group_project_grant();

-- Include ordinary departed periods, unopened invitations and shares whose
-- owner has already left. Never join a new membership solely by user id.
CREATE OR REPLACE VIEW torchling_governance.group_member_bindings AS
SELECT p.org,p.space_id,p.group_id,p.subject_id AS uid,p.member_key AS binding
  FROM torchling_governance.group_participants p WHERE p.kind='human' AND p.revoked_at IS NULL
UNION
SELECT i.org,i.space_id,i.group_id,i.target_id,i.target_key
  FROM torchling_governance.group_invites i WHERE i.kind='human' AND i.state='pending'
UNION
SELECT i.org,i.space_id,i.group_id,i.inviter_id,p.member_key
  FROM torchling_governance.group_invites i JOIN torchling_governance.group_participants p
    ON p.group_id=i.group_id AND p.participant_id=i.inviter_period
  WHERE i.state='pending' AND p.kind='human'
UNION
SELECT s.org,s.space_id,s.group_id,s.owner_id,s.owner_key
  FROM torchling_governance.group_bot_shares s WHERE s.revoked_at IS NULL;

CREATE OR REPLACE FUNCTION torchling_governance.on_group_membership_removed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE gid text;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF (OLD.id,OLD."organizationId",OLD."spaceId",OLD."userId") IS NOT DISTINCT FROM
       (NEW.id,NEW."organizationId",NEW."spaceId",NEW."userId") THEN RETURN NEW; END IF;
  END IF;
  FOR gid IN SELECT c.group_id FROM torchling_governance.group_conversations c
    WHERE c.org=OLD."organizationId" AND c.space_id=OLD."spaceId"
      AND EXISTS (SELECT FROM torchling_governance.group_member_bindings b
        WHERE b.group_id=c.group_id AND b.uid=OLD."userId" AND b.binding=OLD.id)
    ORDER BY c.group_id FOR UPDATE
  LOOP
    PERFORM torchling_governance.close_group_periods(gid,OLD."userId",'space_membership',OLD.id);
  END LOOP;
  UPDATE torchling_governance.group_bot_invite_grants SET revoked_at=clock_timestamp()
    WHERE org=OLD."organizationId" AND project_space_id=OLD."spaceId" AND user_id=OLD."userId"
      AND project_member_key=OLD.id AND revoked_at IS NULL;
  RETURN NULL;
END;
$$;
CREATE OR REPLACE TRIGGER close_old_group_membership
AFTER DELETE OR UPDATE OF id,"organizationId","spaceId","userId" ON public.space_members
FOR EACH ROW EXECUTE FUNCTION torchling_governance.on_group_membership_removed();

-- Repair once under migration locks. A repeat neither increments a healthy
-- group's epoch nor changes a freeze token. Never infer a replacement owner.
CREATE OR REPLACE FUNCTION torchling_governance.repair_group_memberships()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $repair$
DECLARE stale record; gid text;
BEGIN
  LOCK TABLE public.space_members IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE torchling_governance.group_conversations IN SHARE ROW EXCLUSIVE MODE;
  FOR stale IN SELECT b.* FROM torchling_governance.group_member_bindings b
    WHERE NOT EXISTS (SELECT FROM public.space_members sm
      WHERE sm."organizationId"=b.org AND sm."spaceId"=b.space_id AND sm."userId"=b.uid AND sm.id=b.binding)
    ORDER BY b.group_id,b.uid,b.binding
  LOOP
    PERFORM 1 FROM torchling_governance.group_conversations c WHERE c.group_id=stale.group_id FOR UPDATE;
    PERFORM torchling_governance.close_group_periods(stale.group_id,stale.uid,'space_membership',stale.binding);
  END LOOP;
  FOR gid IN SELECT c.group_id FROM torchling_governance.group_conversations c
    WHERE NOT EXISTS (SELECT FROM torchling_governance.group_participants p
      WHERE p.group_id=c.group_id AND p.role='owner' AND p.left_at IS NULL AND p.revoked_at IS NULL)
    ORDER BY c.group_id FOR UPDATE
  LOOP
    PERFORM torchling_governance.freeze_group_management(gid);
  END LOOP;
  IF EXISTS (SELECT FROM torchling_governance.group_conversations c
      JOIN torchling_governance.group_participants p ON p.group_id=c.group_id
      WHERE c.freeze_id IS NOT NULL AND p.role='owner' AND p.left_at IS NULL) THEN
    RAISE EXCEPTION 'Frozen group has an owner. Reconcile before continuing';
  END IF;
END;
$repair$;
SELECT torchling_governance.repair_group_memberships();

-- Invoke from a trusted governance transaction, never with browser-selected identity.
CREATE OR REPLACE FUNCTION torchling_governance.revoke_group_access(p_org text,p_space text,p_user text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  gid text;
BEGIN
  FOR gid IN SELECT c.group_id FROM torchling_governance.group_conversations c
    WHERE c.org=p_org AND c.space_id=p_space ORDER BY c.group_id FOR UPDATE
  LOOP
    PERFORM torchling_governance.close_group_access(gid,p_user,'governance');
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION torchling_governance.group_revoke_member(
  p_org text,p_space text,p_group text,p_participant uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := NULLIF(current_setting('app.user_id',true),'');
  login_key text;
  target text;
BEGIN
  SELECT x.member_key INTO login_key FROM torchling_governance.group_people(p_org,p_space,caller) x WHERE x.id=caller;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM torchling_governance.group_conversations c
    WHERE c.org=p_org AND c.space_id=p_space AND c.group_id=p_group FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM torchling_governance.group_participants p
    WHERE p.group_id=p_group AND p.subject_id=caller AND p.kind='human' AND p.role='owner'
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE
      AND p.member_key=login_key AND p.left_at IS NULL AND p.revoked_at IS NULL) THEN RETURN false; END IF;
  SELECT p.subject_id INTO target FROM torchling_governance.group_participants p
    WHERE p.group_id=p_group AND p.participant_id=p_participant AND p.kind='human'
      AND p.subject_id<>caller AND p.revoked_at IS NULL
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE
      AND NOT EXISTS (SELECT 1 FROM torchling_governance.group_participants newer
        WHERE newer.group_id=p.group_id AND newer.kind='human' AND newer.subject_id=p.subject_id
          AND newer.left_at IS NULL AND newer.participant_id<>p.participant_id);
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM torchling_governance.close_group_access(p_group,target,caller);
  RETURN true;
END;
$$;

-- The service is trusted for group-level mutations. RLS adds a tenant boundary.
-- Only the filtered view can return body data to the application role.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['group_conversations','group_participants','group_bot_shares',
                           'group_invites','group_messages','group_mentions']
  LOOP
    EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON torchling_governance.%I FROM PUBLIC,rakazo_app',t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='torchling_governance'
                   AND tablename=t AND policyname='group_tenant') THEN
      EXECUTE format('CREATE POLICY group_tenant ON torchling_governance.%I TO rakazo_app
        USING (space_id=NULLIF(current_setting(''app.space_id'',true),'''')
          AND NULLIF(current_setting(''app.user_id'',true),'''') IS NOT NULL
          AND current_setting(''app.rls_bypass'',true)=''off'')',t);
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON torchling_governance.group_bot_invite_grants,
  torchling_governance.group_member_bindings,torchling_governance.group_owner_recoveries,
  torchling_governance.group_readable_messages FROM PUBLIC,rakazo_app;
REVOKE ALL ON FUNCTION torchling_governance.group_people(text,text,text),
  torchling_governance.group_management_open(text,text,text),
  torchling_governance.group_invite_valid(text,uuid,text,timestamptz),
  torchling_governance.group_share_valid(text,uuid),
  torchling_governance.bootstrap_group_owner(),
  torchling_governance.guard_group_admission(),
  torchling_governance.guard_group_message(),
  torchling_governance.freeze_group_management(text),
  torchling_governance.on_group_owner_exit(),
  torchling_governance.recover_group_owner(text,text,text,uuid,uuid,uuid),
  torchling_governance.group_set_admin(text,text,text,uuid,boolean),
  torchling_governance.close_group_periods(text,text,text,text),
  torchling_governance.close_group_periods(text,text,text,text,timestamptz),
  torchling_governance.expire_group_access(text,text,text,timestamptz),
  torchling_governance.on_group_membership_removed(),
  torchling_governance.repair_group_memberships(),
  torchling_governance.bind_group_project_grant(),
  torchling_governance.group_bots(text,text,text),
  torchling_governance.group_work_source(text,text,text,text),
  torchling_governance.close_group_access(text,text,text),
  torchling_governance.revoke_group_access(text,text,text),
  torchling_governance.group_revoke_member(text,text,text,uuid) FROM PUBLIC,rakazo_app;
GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app;
GRANT EXECUTE ON FUNCTION torchling_governance.group_people(text,text,text),
  torchling_governance.group_management_open(text,text,text),
  torchling_governance.group_invite_valid(text,uuid,text,timestamptz),
  torchling_governance.group_share_valid(text,uuid),
  torchling_governance.group_set_admin(text,text,text,uuid,boolean),
  torchling_governance.group_bots(text,text,text),
  torchling_governance.group_work_source(text,text,text,text),
  torchling_governance.group_revoke_member(text,text,text,uuid) TO rakazo_app;
REVOKE UPDATE(role),INSERT(role) ON torchling_governance.group_participants FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT (org,space_id,group_id,thread_id,name,creator_id,request_id,next_seq),UPDATE (next_seq,visibility_epoch)
  ON torchling_governance.group_conversations TO rakazo_app;
GRANT SELECT,INSERT (org,space_id,group_id,participant_id,kind,subject_id,member_key,display_name,bot_kind,share_id,
    invite_id,visible_from,left_at,last_visible_seq,end_actor_id,end_kind),
  UPDATE (left_at,end_actor_id,end_kind,last_visible_seq,read_seq,pinned,muted)
  ON torchling_governance.group_participants TO rakazo_app;
GRANT SELECT,INSERT,UPDATE (revoked_at) ON torchling_governance.group_bot_shares TO rakazo_app;
GRANT SELECT,INSERT,UPDATE (state,decided_at,decided_by) ON torchling_governance.group_invites TO rakazo_app;
GRANT INSERT,SELECT (group_id,message_id,revoked_at),UPDATE (revoked_at,revoked_by)
  ON torchling_governance.group_messages TO rakazo_app;
GRANT SELECT ON torchling_governance.group_readable_messages TO rakazo_app;
GRANT SELECT,INSERT ON torchling_governance.group_mentions TO rakazo_app;
DO $protected$
BEGIN
  IF pg_has_role('rakazo_app',current_user,'MEMBER')
     OR has_function_privilege('rakazo_app','torchling_governance.expire_group_access(text,text,text,timestamptz)','EXECUTE')
     OR has_function_privilege('rakazo_app','torchling_governance.close_group_periods(text,text,text,text,timestamptz)','EXECUTE') THEN
    RAISE EXCEPTION 'Application role can expire managed group access';
  END IF;
  IF has_function_privilege('rakazo_app','torchling_governance.recover_group_owner(text,text,text,uuid,uuid,uuid)','EXECUTE')
     OR has_column_privilege('rakazo_app','torchling_governance.group_participants','role','INSERT,UPDATE')
     OR has_column_privilege('rakazo_app','torchling_governance.group_conversations','freeze_id','INSERT,UPDATE') THEN
    RAISE EXCEPTION 'Application role can bypass group recovery isolation';
  END IF;
END;
$protected$;
COMMIT;
