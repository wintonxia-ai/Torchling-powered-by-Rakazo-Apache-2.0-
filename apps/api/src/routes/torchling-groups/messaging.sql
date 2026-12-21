-- Install after torchling-groups.sql and the project access bridge.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE torchling_governance.group_messages ADD COLUMN IF NOT EXISTS reply_to text;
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
        OR (TG_OP='UPDATE' AND OLD.revoked_at IS NULL
          AND (p.role='owner' OR
            (p.role='admin' AND torchling_governance.group_management_open(p.org,p.space_id,p.group_id)))
          AND NEW.revoked_at IS NOT NULL AND NEW.revoked_by=caller))
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE
  ) THEN RAISE EXCEPTION 'Invalid message authority' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$$;
COMMIT;
