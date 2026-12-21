-- Governance owner, disposable isolated DB only. Unlike the rollback probes,
-- this explicitly re-runs the real group migration and its bridge (they COMMIT).
-- Run only after the full install, with an existing managed group and no traffic.
\set ON_ERROR_STOP on
SELECT set_config('probe.disposable',:'disposable',false);
DO $ready$
BEGIN
  IF current_setting('probe.disposable')<>'YES' OR current_user='rakazo_app'
     OR current_setting('session_replication_role')<>'origin'
     OR NOT EXISTS (SELECT FROM torchling_governance.group_conversations)
     OR NOT EXISTS (SELECT FROM pg_class c WHERE c.oid='torchling_governance.group_conversations'::regclass
        AND c.relowner=current_user::regrole) THEN
    RAISE EXCEPTION 'Isolated owner session, completed install and nonempty managed fixtures required';
  END IF;
END;
$ready$;

CREATE TEMP VIEW group_probe_live AS
  SELECT c.group_id,c.freeze_id,c.visibility_epoch,c.next_seq,
    ARRAY(SELECT p.participant_id FROM torchling_governance.group_participants p
          WHERE p.group_id=c.group_id AND p.left_at IS NULL ORDER BY p.participant_id) AS active,
    ARRAY(SELECT p.participant_id FROM torchling_governance.group_participants p
          WHERE p.group_id=c.group_id AND p.revoked_at IS NOT NULL ORDER BY p.participant_id) AS revoked,
    ARRAY(SELECT p.participant_id FROM torchling_governance.group_participants p
          WHERE p.group_id=c.group_id AND p.left_at IS NULL AND p.role='owner' ORDER BY p.participant_id) AS owners,
    ARRAY(SELECT p.participant_id FROM torchling_governance.group_participants p
          WHERE p.group_id=c.group_id AND p.left_at IS NULL AND p.role='admin' ORDER BY p.participant_id) AS admins,
    ARRAY(SELECT i.invite_id FROM torchling_governance.group_invites i
          WHERE i.group_id=c.group_id AND i.state='pending' ORDER BY i.invite_id) AS pending,
    ARRAY(SELECT s.share_id FROM torchling_governance.group_bot_shares s
          WHERE s.group_id=c.group_id AND s.revoked_at IS NULL ORDER BY s.share_id) AS shares
  FROM torchling_governance.group_conversations c;
CREATE TEMP TABLE group_probe_before AS SELECT * FROM pg_temp.group_probe_live;

\ir ../../../../../yansheng/governance/torchling-groups.sql
\ir ../../../../../yansheng/governance/torchling-project-group-access.sql

DO $verify$
BEGIN
  IF EXISTS (SELECT * FROM pg_temp.group_probe_before EXCEPT ALL SELECT * FROM pg_temp.group_probe_live)
    OR EXISTS (SELECT * FROM pg_temp.group_probe_live EXCEPT ALL SELECT * FROM pg_temp.group_probe_before)
    OR EXISTS (SELECT FROM pg_temp.group_probe_live
       WHERE (freeze_id IS NULL AND cardinality(owners)<>1)
          OR (freeze_id IS NOT NULL AND (cardinality(owners)+cardinality(admins)+cardinality(pending))<>0)) THEN
    RAISE EXCEPTION 'Repeated migration changed permissions, activity or freeze state';
  END IF;
  RAISE NOTICE 'Group and bridge reinstallation preserved the managed fixture state';
END;
$verify$;
