-- Apply after torchling-work.sql v2, in full, as the isolated migration owner.
-- No role creation or maintenance grants here. Grant schema USAGE and EXECUTE on
-- record_review_event only to the separate maintenance administrator connection.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
     OR pg_has_role('rakazo_app',current_user,'MEMBER')
     OR to_regprocedure('torchling_governance.work_people(text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Require isolated tenant role and work v2';
  END IF;
END $$;

-- Separate from T19 command receipts. No free text, session or runtime credentials.
CREATE TABLE IF NOT EXISTS torchling_governance.work_review_events (
  ordinal bigint GENERATED ALWAYS AS IDENTITY,
  event_id uuid PRIMARY KEY,
  org text NOT NULL, space_id text NOT NULL, work_id uuid NOT NULL, delivery_id uuid NOT NULL,
  criteria_version integer NOT NULL, actor_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('failed','conflict','recovered')),
  late boolean NOT NULL, resolves uuid,
  expected_revision integer NOT NULL CHECK (expected_revision>0),
  revision integer NOT NULL CHECK (revision>0),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((kind='recovered')=(resolves IS NOT NULL)),
  CHECK (resolves<>event_id),
  CHECK (CASE WHEN late THEN revision>=expected_revision ELSE revision=expected_revision+1 END),
  UNIQUE(org,space_id,work_id,delivery_id,late,event_id),
  UNIQUE(resolves),
  FOREIGN KEY (org,space_id,work_id,delivery_id,criteria_version)
    REFERENCES torchling_governance.work_deliveries(org,space_id,work_id,id,criteria_version) ON DELETE RESTRICT,
  FOREIGN KEY (org,space_id,work_id,delivery_id,late,resolves)
    REFERENCES torchling_governance.work_review_events(org,space_id,work_id,delivery_id,late,event_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS work_review_history
  ON torchling_governance.work_review_events(org,space_id,work_id,ordinal);
CREATE OR REPLACE TRIGGER immutable_work_review_event BEFORE UPDATE OR DELETE OR TRUNCATE
  ON torchling_governance.work_review_events FOR EACH STATEMENT
  EXECUTE FUNCTION torchling_governance.reject_event_change();
ALTER TABLE torchling_governance.work_review_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.work_review_events FROM PUBLIC,rakazo_app;

-- Owner-only table. The HTTP role sees just the scoped projection, never operator IDs.
CREATE OR REPLACE FUNCTION torchling_governance.work_review_ledger(
  p_org text,p_space text,p_work uuid
) RETURNS TABLE(ordinal bigint,event_id uuid,delivery_id uuid,kind text,late boolean,resolves uuid,
                expected_revision integer,revision integer,occurred_at timestamptz,active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  uid text:=nullif(current_setting('app.user_id',true),'');
BEGIN
  IF uid IS NULL OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
     OR NOT EXISTS (SELECT FROM torchling_governance.work_people(p_org,p_space,uid))
     OR NOT EXISTS (SELECT FROM torchling_governance.work_orders w
                    WHERE w.org=p_org AND w.space_id=p_space AND w.id=p_work
                      AND uid IN (w.creator_id,w.reviewer_id) FOR SHARE) THEN
    RAISE insufficient_privilege;
  END IF;
  RETURN QUERY SELECT row_number() OVER (ORDER BY e.ordinal),e.event_id,e.delivery_id,e.kind,e.late,e.resolves,
                      e.expected_revision,e.revision,e.occurred_at,
                      NOT e.late AND e.kind IN ('failed','conflict')
                      AND NOT EXISTS (SELECT FROM torchling_governance.work_review_events r
                                      WHERE r.resolves=e.event_id AND r.kind='recovered' AND NOT r.late)
    FROM torchling_governance.work_review_events e
    WHERE e.org=p_org AND e.space_id=p_space AND e.work_id=p_work;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.work_review_ledger(text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.work_review_ledger(text,text,uuid) TO rakazo_app;

-- Both the independently granted DB capability and a live administrator in the
-- pinned tenant are required, including for replays. No call grants review rights.
CREATE OR REPLACE FUNCTION torchling_governance.record_review_event(
  p_org text,p_space text,p_actor text,p_work uuid,p_delivery uuid,p_criteria integer,
  p_expected integer,p_event uuid,p_kind text,p_resolves uuid
) RETURNS TABLE(revision integer,late boolean,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='1s' AS $$
DECLARE
  w torchling_governance.work_orders%ROWTYPE;
  prior torchling_governance.work_review_events%ROWTYPE;
  final_decision text;
  final_base integer;
BEGIN
  IF p_actor IS NULL OR p_actor IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')
     OR p_space IS DISTINCT FROM nullif(current_setting('app.space_id',true),'')
     OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
     OR NOT EXISTS (SELECT FROM torchling_governance.work_people(p_org,p_space,p_actor))
     OR NOT EXISTS (SELECT FROM public.member m WHERE m."organizationId"=p_org
                    AND m."userId"=p_actor AND m.role IN ('owner','admin') FOR SHARE) THEN
    RAISE insufficient_privilege;
  END IF;
  SELECT t.* INTO w FROM torchling_governance.work_orders t
    WHERE t.org=p_org AND t.space_id=p_space AND t.id=p_work FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;

  SELECT e.* INTO prior FROM torchling_governance.work_review_events e WHERE e.event_id=p_event;
  IF FOUND THEN
    IF (prior.org,prior.space_id,prior.actor_id,prior.work_id,prior.delivery_id,prior.criteria_version,
        prior.expected_revision,prior.kind,prior.resolves)
       IS DISTINCT FROM (p_org,p_space,p_actor,p_work,p_delivery,p_criteria,p_expected,p_kind,p_resolves) THEN
      RAISE serialization_failure;
    END IF;
    RETURN QUERY SELECT prior.revision,prior.late,true;
    RETURN;
  END IF;

  -- Read T32 and T34 in a fresh statement under the same T14 lock as /review.
  SELECT r.decision,r.expected_revision INTO final_decision,final_base
    FROM torchling_governance.work_deliveries d
    LEFT JOIN torchling_governance.work_reviews r
      ON r.org=d.org AND r.space_id=d.space_id AND r.work_id=d.work_id AND r.delivery_id=d.id
    WHERE d.org=p_org AND d.space_id=p_space AND d.work_id=p_work AND d.id=p_delivery
      AND d.id=w.current_delivery_id AND d.criteria_version=p_criteria AND p_criteria=w.criteria_version;
  IF NOT FOUND OR p_event IS NULL OR p_expected IS NULL OR p_kind IS NULL
     OR p_kind NOT IN ('failed','conflict','recovered')
     OR (p_kind='recovered')<>(p_resolves IS NOT NULL) THEN
    RAISE serialization_failure;
  END IF;
  late:=w.state='approved';
  IF late THEN
    -- Earlier versions of this exact batch can arrive after approval. Never
    -- accept a future version or one preceding the T19 submission.
    IF final_decision IS DISTINCT FROM 'approve' OR final_base IS DISTINCT FROM w.revision-1
       OR p_expected>w.revision OR NOT EXISTS (
         SELECT FROM torchling_governance.work_events s WHERE s.org=p_org AND s.space_id=p_space
           AND s.work_id=p_work AND s.delivery_id=p_delivery AND s.action='submit' AND s.revision<=p_expected
       ) THEN RAISE serialization_failure; END IF;
    revision:=w.revision;
  ELSE
    IF w.state<>'pending_review' OR final_decision IS NOT NULL OR p_expected<>w.revision THEN
      RAISE serialization_failure;
    END IF;
    revision:=w.revision+1;
  END IF;
  IF p_kind='recovered' AND NOT EXISTS (
    SELECT FROM torchling_governance.work_review_events e
      WHERE e.org=p_org AND e.space_id=p_space AND e.work_id=p_work AND e.delivery_id=p_delivery
        AND e.event_id=p_resolves AND e.kind IN ('failed','conflict') AND e.late=(w.state='approved')
        AND NOT EXISTS (SELECT FROM torchling_governance.work_review_events x WHERE x.resolves=e.event_id)
  ) THEN RAISE serialization_failure; END IF;

  INSERT INTO torchling_governance.work_review_events
    (event_id,org,space_id,work_id,delivery_id,criteria_version,actor_id,kind,late,resolves,expected_revision,revision)
    VALUES (p_event,p_org,p_space,p_work,p_delivery,p_criteria,p_actor,p_kind,late,p_resolves,p_expected,revision);
  IF NOT late THEN
    UPDATE torchling_governance.work_orders t SET revision=t.revision+1,updated_at=clock_timestamp()
      WHERE t.org=p_org AND t.space_id=p_space AND t.id=p_work AND t.revision=p_expected
        AND t.state='pending_review' AND t.current_delivery_id=p_delivery AND t.criteria_version=p_criteria;
    IF NOT FOUND THEN RAISE serialization_failure; END IF;
  END IF;
  replayed:=false;
  RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.record_review_event(
  text,text,text,uuid,uuid,integer,integer,uuid,text,uuid
) FROM PUBLIC,rakazo_app;
DO $$
BEGIN
  IF has_function_privilege('rakazo_app',
    'torchling_governance.record_review_event(text,text,text,uuid,uuid,integer,integer,uuid,text,uuid)','EXECUTE')
    OR has_table_privilege('rakazo_app','torchling_governance.work_review_events',
                            'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
    RAISE EXCEPTION 'Review maintenance privileges must not be inherited by the application';
  END IF;
END $$;

-- Backstop older application processes with direct T34 INSERT privileges.
CREATE OR REPLACE FUNCTION torchling_governance.guard_work_review()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NEW.reviewer_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'') THEN
    RAISE insufficient_privilege;
  END IF;
  PERFORM 1 FROM torchling_governance.work_orders w
    WHERE w.org=NEW.org AND w.space_id=NEW.space_id AND w.id=NEW.work_id
      AND w.reviewer_id=NEW.reviewer_id AND w.current_delivery_id=NEW.delivery_id
      AND w.revision=NEW.expected_revision AND w.criteria_version=NEW.criteria_version
      AND w.state='pending_review' FOR UPDATE;
  IF NOT FOUND THEN RAISE serialization_failure; END IF;
  IF EXISTS (SELECT FROM torchling_governance.work_review_ledger(NEW.org,NEW.space_id,NEW.work_id) g
             WHERE g.delivery_id=NEW.delivery_id AND g.active) THEN
    RAISE serialization_failure;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.guard_work_review() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER guard_work_review BEFORE INSERT ON torchling_governance.work_reviews
  FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_work_review();
COMMIT;
