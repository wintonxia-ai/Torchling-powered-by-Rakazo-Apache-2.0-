-- A07 reservations and locked, read-only dispatch preflight. Apply with ON_ERROR_STOP in an
-- isolated database after native, governance, company-workspaces, work v2 and devices.
BEGIN;
SET LOCAL lock_timeout = '2s';

DO $dependencies$
BEGIN
  IF current_user = 'rakazo_app' OR to_regrole('rakazo_app') IS NULL
    OR to_regprocedure('public.app_rls_bypass()') IS NULL
    OR to_regprocedure('torchling_governance.work_people(text,text,text)') IS NULL
    OR to_regprocedure('torchling_governance.work_bot_choices(text,text,text)') IS NULL
    OR to_regprocedure('torchling_governance.project_guard(text,uuid,bigint)') IS NULL
    OR to_regprocedure('torchling_governance.execution_hold(text,text)') IS NULL
    OR to_regprocedure('torchling_governance.device_current_binding(text,text,text,text,text,uuid,bigint)') IS NULL
    OR to_regprocedure('torchling_governance.reject_event_change()') IS NULL THEN
    RAISE EXCEPTION 'Missing execution prerequisites or invalid migration role';
  END IF;
END;
$dependencies$;

-- T25. There is intentionally no close transition until independent evidence exists.
CREATE TABLE IF NOT EXISTS torchling_governance.execution_route (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL, space_id text NOT NULL, work_id uuid NOT NULL,
  creator_id text NOT NULL, bot_id text NOT NULL, work_revision int NOT NULL CHECK (work_revision>0),
  generation bigint NOT NULL CHECK (generation BETWEEN 1 AND 9007199254740991),
  fence bigint NOT NULL CHECK (fence BETWEEN 1 AND 9007199254740991),
  path text NOT NULL, engine text NOT NULL,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','unknown')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), frozen_at timestamptz,
  closed_at timestamptz CHECK (closed_at IS NULL),
  CHECK ((state='unknown')=(frozen_at IS NOT NULL)),
  CHECK ((path='orca_local' AND engine='orca') OR (path='gateway_remote' AND engine='gateway')),
  UNIQUE (work_id,generation),
  UNIQUE (org,space_id,work_id,id,bot_id,creator_id,path,generation,fence),
  FOREIGN KEY (org,space_id,work_id)
    REFERENCES torchling_governance.work_orders(org,space_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (org,space_id,work_id,bot_id,creator_id)
    REFERENCES torchling_governance.work_assignments(org,space_id,work_id,bot_id,granted_by) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS execution_route_open_uq
  ON torchling_governance.execution_route(work_id) WHERE closed_at IS NULL;
-- Do not backfill from today's T14. Pre-C4 reservations lack proof of what
-- was accepted at registration and cannot pass a dispatch preflight.
ALTER TABLE torchling_governance.execution_route
  ADD COLUMN IF NOT EXISTS acceptance_digest bytea CHECK (octet_length(acceptance_digest)=32);

-- T26. T17 has exactly one (lead) assignment per work_id. A registration is
-- neither a dispatch nor a grant, and has no external identifier.
CREATE TABLE IF NOT EXISTS torchling_governance.execution_attempt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL, space_id text NOT NULL, work_id uuid NOT NULL,
  creator_id text NOT NULL, bot_id text NOT NULL, route_id uuid NOT NULL UNIQUE,
  path text NOT NULL, epoch bigint NOT NULL, fence bigint NOT NULL,
  device_id text, binding_id uuid, binding_version bigint,
  state text NOT NULL DEFAULT 'registered' CHECK (state IN ('registered','unknown')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((path='orca_local' AND device_id IS NOT NULL AND length(btrim(device_id))>0
          AND binding_id IS NOT NULL AND binding_version IS NOT NULL)
      OR (path='gateway_remote' AND device_id IS NULL AND binding_id IS NULL AND binding_version IS NULL)),
  UNIQUE (org,space_id,work_id,id,path),
  FOREIGN KEY (org,space_id,work_id,route_id,bot_id,creator_id,path,epoch,fence)
    REFERENCES torchling_governance.execution_route(org,space_id,work_id,id,bot_id,creator_id,path,generation,fence)
    ON DELETE RESTRICT,
  FOREIGN KEY (org,space_id,creator_id,bot_id,binding_id)
    REFERENCES torchling_governance.bot_device_binding(org,space_id,user_id,bot_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (bot_id,binding_version)
    REFERENCES torchling_governance.bot_device_binding(bot_id,binding_version) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS torchling_governance.execution_command (
  org text NOT NULL, space_id text NOT NULL, work_id uuid NOT NULL, request_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('reserve','unknown')),
  digest bytea NOT NULL CHECK (octet_length(digest)=32),
  attempt_id uuid NOT NULL, path text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (work_id,request_id),
  FOREIGN KEY (org,space_id,work_id,attempt_id,path)
    REFERENCES torchling_governance.execution_attempt(org,space_id,work_id,id,path) ON DELETE RESTRICT
);

-- T27 is sealed. No credential issuer, receipt writer or runtime permission is
-- installed by this migration. A request cannot establish provenance.
CREATE TABLE IF NOT EXISTS torchling_governance.runtime_receipt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL, space_id text NOT NULL, work_id uuid NOT NULL,
  attempt_id uuid NOT NULL, path text NOT NULL,
  producer text NOT NULL CHECK (btrim(producer)<>''), instance_id text NOT NULL CHECK (btrim(instance_id)<>''),
  event_key text NOT NULL CHECK (btrim(event_key)<>''), event_seq bigint NOT NULL CHECK (event_seq>0),
  kind text NOT NULL CHECK (btrim(kind)<>''),
  epoch bigint NOT NULL CHECK (epoch>0), fence bigint NOT NULL CHECK (fence>0),
  work_revision int NOT NULL CHECK (work_revision>0), evidence_id uuid NOT NULL UNIQUE,
  occurred_at timestamptz NOT NULL, expires_at timestamptz NOT NULL CHECK (expires_at>occurred_at),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  disposition text NOT NULL CHECK (disposition IN ('archived','recorded')),
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
  local_run_id text, orca_session_id text, gateway_task_id text,
  UNIQUE (org,producer,event_key),
  FOREIGN KEY (org,space_id,work_id,attempt_id,path)
    REFERENCES torchling_governance.execution_attempt(org,space_id,work_id,id,path) ON DELETE RESTRICT,
  CHECK ((path='orca_local' AND local_run_id IS NOT NULL AND orca_session_id IS NOT NULL AND gateway_task_id IS NULL)
      OR (path='gateway_remote' AND gateway_task_id IS NOT NULL AND local_run_id IS NULL AND orca_session_id IS NULL)),
  CHECK (local_run_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$'
    AND lower(local_run_id) NOT IN ('0','null','none','unknown','pending','placeholder','undefined','na')),
  CHECK (orca_session_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$'
    AND lower(orca_session_id) NOT IN ('0','null','none','unknown','pending','placeholder','undefined','na')),
  CHECK (gateway_task_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$'
    AND lower(gateway_task_id) NOT IN ('0','null','none','unknown','pending','placeholder','undefined','na'))
);
CREATE UNIQUE INDEX IF NOT EXISTS execution_receipt_recorded_seq
  ON torchling_governance.runtime_receipt(attempt_id,event_seq) WHERE disposition='recorded';

-- Additive upgrade. Preserve historical evidence, but reject repeated local
-- identifiers, nil UUIDs and placeholder tokens on all future T27 inserts.
DO $identity$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint
    WHERE conrelid='torchling_governance.runtime_receipt'::regclass
      AND conname='execution_distinct_runtime_ids') THEN
    ALTER TABLE torchling_governance.runtime_receipt ADD CONSTRAINT execution_distinct_runtime_ids
      CHECK ((path<>'orca_local' OR local_run_id<>orca_session_id)
        AND coalesce(local_run_id,gateway_task_id) !~* '^(0+|0{8}-0{4}-0{4}-0{4}-0{12}|n[.]a[.]?|tbd)$'
        AND (orca_session_id IS NULL OR orca_session_id !~* '^(0+|0{8}-0{4}-0{4}-0{4}-0{12}|n[.]a[.]?|tbd)$'))
      NOT VALID;
  END IF;
END;
$identity$;

DO $security$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['execution_route','execution_attempt','execution_command','runtime_receipt'] LOOP
    EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON TABLE torchling_governance.%I FROM PUBLIC,rakazo_app',t);
    IF t IN ('execution_command','runtime_receipt') THEN
      EXECUTE format('CREATE OR REPLACE TRIGGER immutable_execution_record BEFORE UPDATE OR DELETE OR TRUNCATE
        ON torchling_governance.%I FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change()',t);
    END IF;
    IF has_table_privilege('rakazo_app','torchling_governance.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
      OR has_any_column_privilege('rakazo_app','torchling_governance.'||t,'SELECT,INSERT,UPDATE,REFERENCES') THEN
      RAISE EXCEPTION 'Application role has excess rights to %',t;
    END IF;
  END LOOP;
END;
$security$;

-- Called only by execution_record, under T14, T25, T17 locks. Resolve the
-- original group independently of any current workspace default.
CREATE OR REPLACE FUNCTION torchling_governance.execution_authorized(
  w torchling_governance.work_orders, a torchling_governance.work_assignments
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $authorize$
DECLARE
  eligible boolean;
  group_key text;
  source_id text;
  authority_version bigint;
  source_owner uuid;
BEGIN
  IF a.authority='catalog' OR NOT EXISTS (
    SELECT 1 FROM torchling_governance.work_people(w.org,w.space_id,w.creator_id) p WHERE p.id=w.creator_id
  ) OR NOT EXISTS (
    SELECT 1 FROM torchling_governance.work_people(w.org,w.space_id,w.reviewer_id) p WHERE p.id=w.reviewer_id
  ) THEN RETURN false; END IF;
  IF w.state='returned' AND NOT EXISTS (
    SELECT FROM torchling_governance.work_reviews review
      WHERE review.org=w.org AND review.space_id=w.space_id AND review.work_id=w.id
        AND review.delivery_id=w.current_delivery_id AND review.criteria_version=w.criteria_version
        AND review.decision='return'
  ) THEN RETURN false; END IF;

  IF left(w.thread_id,4)='tlt_' OR left(w.message_id,4)='tlm_' THEN
    IF to_regprocedure('torchling_governance.group_work_source(text,text,text,text)') IS NULL THEN
      RETURN false;
    END IF;
    PERFORM 1 FROM torchling_governance.group_work_source(w.org,w.space_id,w.thread_id,w.message_id) g
      WHERE g.active AND left(g.group_id,4)='tlg_' AND a.bot_id=ANY(g.bot_ids);
    IF NOT FOUND THEN RETURN false; END IF;
  ELSIF w.thread_id IS NOT NULL THEN
    SELECT g.id INTO group_key FROM public.chat_groups g
      JOIN public.threads t ON t."spaceId"=g."spaceId" AND t."groupId"=g.id
      JOIN public.messages m ON m."threadId"=t.id AND m.id=w.message_id
      WHERE g."spaceId"=w.space_id AND t.id=w.thread_id AND g."userId"=w.creator_id
        AND t."userId"=w.creator_id AND m.role IN ('user','bot') AND g."archivedAt" IS NULL
        AND t."externalConversationId" IS NULL AND t."helperBotId" IS NULL
      FOR SHARE OF g,t,m;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM 1 FROM public.chat_group_members gm
      WHERE gm."groupId"=group_key AND gm."botId"=a.bot_id FOR SHARE;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;

  WITH choices AS MATERIALIZED (
    SELECT * FROM torchling_governance.work_bot_choices(w.org,w.space_id,group_key)
  )
  SELECT EXISTS (SELECT FROM choices b WHERE b.id=a.bot_id AND b.authority=a.authority
    AND b.ai_org_id IS NOT DISTINCT FROM a.ai_org_id AND b.leader_revision IS NOT DISTINCT FROM a.leader_revision
    AND (group_key IS NULL OR (SELECT count(*) FROM choices)>=2)) INTO eligible;
  IF NOT eligible THEN RETURN false; END IF;

  IF torchling_governance.execution_hold(w.space_id,a.bot_id) IS NOT NULL THEN RETURN false; END IF;
  IF a.authority='project' THEN
    -- A workspace audience entry alone does not prove current project authority.
    SELECT r.source,r.authority_epoch INTO source_id,authority_version
      FROM torchling_governance.workspace_requests r
      WHERE r.org=w.org AND r.kind='project' AND r.state='approved' AND r.result_id=w.space_id
        AND r.applicant=w.creator_id AND r.authority_epoch IS NOT NULL
        AND NOT EXISTS (SELECT FROM torchling_governance.workspace_requests other
          WHERE other.org=w.org AND other.kind='project' AND other.state='approved'
            AND other.result_id=w.space_id AND other.id<>r.id)
      FOR SHARE OF r;
    IF NOT FOUND OR torchling_governance.execution_hold(source_id,a.bot_id) IS NOT NULL THEN
      RETURN false;
    END IF;
    SELECT p.principal_id INTO source_owner FROM torchling_governance.project_sources s
      JOIN torchling_governance.principals p ON p.principal_id=s.owner_id
      JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id
      WHERE s.project_id=source_id AND s.version>0 AND o.platform_organization_id=w.org
        AND p.platform='rakazo' AND p.platform_account_id=w.creator_id FOR SHARE OF s,p,o;
    IF NOT FOUND OR torchling_governance.project_guard(source_id,source_owner,authority_version) IS NOT NULL THEN
      RETURN false;
    END IF;
  END IF;
  RETURN true;
END;
$authorize$;
REVOKE ALL ON FUNCTION torchling_governance.execution_authorized(
  torchling_governance.work_orders,torchling_governance.work_assignments) FROM PUBLIC,rakazo_app;

-- The only app-callable operation. The definer can lock immutable T17 rows
-- without granting the app UPDATE. No session id is stored in any ledger.
CREATE OR REPLACE FUNCTION torchling_governance.execution_record(
  p_org text,p_space text,p_user text,p_session text,p_work uuid,p_revision integer,
  p_action text,p_request uuid DEFAULT NULL,p_path text DEFAULT NULL,
  p_device text DEFAULT NULL,p_binding uuid DEFAULT NULL,p_version bigint DEFAULT NULL,
  p_route uuid DEFAULT NULL,p_generation bigint DEFAULT NULL,p_fence bigint DEFAULT NULL,p_attempt uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
  SET lock_timeout='1s' AS $record$
DECLARE
  w torchling_governance.work_orders%ROWTYPE;
  r torchling_governance.execution_route%ROWTYPE;
  a torchling_governance.work_assignments%ROWTYPE;
  t torchling_governance.execution_attempt%ROWTYPE;
  prior torchling_governance.execution_command%ROWTYPE;
  login_expires public.session."expiresAt"%TYPE;
  acceptance_hash bytea;
  command_hash bytea;
  replayed boolean := false;
BEGIN
  IF session_user<>'rakazo_app' OR current_setting('transaction_isolation')<>'read committed'
    OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' OR public.app_rls_bypass()
    OR p_user IS NULL OR p_user IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')
    OR p_space IS NULL OR p_space IS DISTINCT FROM nullif(current_setting('app.space_id',true),'')
    OR nullif(btrim(p_session),'') IS NULL OR nullif(btrim(p_org),'') IS NULL
    OR to_regprocedure('torchling_governance.device_current_binding(text,text,text,text,text,uuid,bigint)') IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_work IS NULL OR p_revision IS NULL OR p_revision<1 OR p_action IS NULL
    OR p_action NOT IN ('read','reserve','unknown','preflight')
    OR (p_action IN ('read','preflight'))<>(p_request IS NULL)
    OR (p_action='reserve')<>(p_path IS NOT NULL)
    OR (p_path IS NOT NULL AND p_path NOT IN ('orca_local','gateway_remote'))
    OR (p_path='orca_local' AND (nullif(btrim(p_device),'') IS NULL OR length(p_device)>160
      OR p_version IS NULL OR p_version NOT BETWEEN 1 AND 9007199254740991 OR p_binding IS NULL))
    OR (p_path IS DISTINCT FROM 'orca_local' AND num_nonnulls(p_device,p_binding,p_version)<>0)
    OR num_nonnulls(p_route,p_generation,p_fence,p_attempt)<>
       (CASE WHEN p_action IN ('unknown','preflight') THEN 4 ELSE 0 END) THEN
    RETURN jsonb_build_object('code','INVALID_INPUT');
  END IF;

  -- Avoid disclosing even the presence of the order to a stale login.
  IF NOT EXISTS (SELECT FROM public.session s WHERE s.id=p_session AND s."userId"=p_user
    AND s."expiresAt">timezone('UTC',clock_timestamp())) THEN RETURN NULL; END IF;
  SELECT o.* INTO w FROM torchling_governance.work_orders o
    WHERE o.org=p_org AND o.space_id=p_space AND o.creator_id=p_user AND o.id=p_work FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','NOT_FOUND'); END IF;
  SELECT x.* INTO r FROM torchling_governance.execution_route x
    WHERE x.org=p_org AND x.space_id=p_space AND x.work_id=w.id AND x.closed_at IS NULL FOR UPDATE;
  SELECT x.* INTO a FROM torchling_governance.work_assignments x
    WHERE x.org=p_org AND x.space_id=p_space AND x.work_id=w.id
      AND x.bot_id=w.lead_bot_id AND x.granted_by=p_user FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF torchling_governance.execution_authorized(w,a) IS NOT TRUE THEN RETURN NULL; END IF;
  IF r.id IS NOT NULL THEN
    SELECT x.* INTO t FROM torchling_governance.execution_attempt x
      WHERE x.org=p_org AND x.space_id=p_space AND x.work_id=w.id AND x.route_id=r.id FOR UPDATE;
    IF NOT FOUND OR (t.state='unknown')<>(r.state='unknown') THEN
      RAISE EXCEPTION 'Inconsistent execution reservation';
    END IF;
    IF r.path='orca_local' THEN
      PERFORM 1 FROM torchling_governance.device_current_binding(
        p_org,p_space,p_session,a.bot_id,t.device_id,t.binding_id,t.binding_version);
      IF NOT FOUND THEN RETURN jsonb_build_object('code','STALE_BINDING'); END IF;
    END IF;
  ELSIF p_path='orca_local' THEN
    PERFORM 1 FROM torchling_governance.device_current_binding(
      p_org,p_space,p_session,a.bot_id,p_device,p_binding,p_version);
    IF NOT FOUND THEN RETURN jsonb_build_object('code','STALE_BINDING'); END IF;
  END IF;

  SELECT s."expiresAt" INTO login_expires FROM public.session s
    WHERE s.id=p_session AND s."userId"=p_user FOR SHARE;
  IF login_expires IS NULL OR login_expires<=timezone('UTC',clock_timestamp()) THEN RETURN NULL; END IF;
  IF w.revision<>p_revision OR (p_action<>'read' AND
     (w.state NOT IN ('open','returned') OR (r.id IS NOT NULL AND r.work_revision<>w.revision))) THEN
    RETURN jsonb_build_object('code','STALE_WORK');
  END IF;

  -- execution_authorized above checks work_people for today's exact reviewer,
  -- the creator, assignment, source and holds. Keep those locks through the
  -- decision. A failed check never invalidates the existing route lock.
  IF p_action IN ('reserve','preflight') THEN
    -- Bound the entire storage projection before it reaches the application.
    IF octet_length(w.title)::bigint+octet_length(w.objective)+octet_length(w.scope)
      +octet_length(w.deliverable)+octet_length(w.criteria)>131072 THEN
      RETURN jsonb_build_object('code','UNSUPPORTED_LOCAL_ORDER');
    END IF;
    IF w.reviewer_id IS NULL OR w.reviewer_id=w.lead_bot_id OR w.reviewer_id !~ '[^[:space:][:cntrl:]]'
      OR w.criteria_version IS NULL OR w.criteria_version<1
      -- Storage guard only for sealed values. The API validates the opened
      -- snapshot before committing a reservation and again before launch.
      OR w.criteria IS NULL
      OR (left(w.criteria,5)<>'rkz1:' AND length(w.criteria)>4000
          AND NOT (left(w.criteria,1)=chr(92) AND length(w.criteria)=4001))
      OR translate(w.criteria,U&'\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\200b\200c\200d\2028\2029\202f\205f\2060\3000\feff','')
         !~ '[^[:space:][:cntrl:]]' THEN
      RETURN jsonb_build_object('code','INVALID_ACCEPTANCE');
    END IF;
    acceptance_hash := sha256(convert_to(jsonb_build_array(
      w.reviewer_id,w.criteria_version,w.criteria)::text,'UTF8'));
  END IF;
  IF p_action='preflight' THEN
    IF r.id IS NULL OR r.id<>p_route OR r.generation<>p_generation OR r.fence<>p_fence
      OR t.id<>p_attempt OR r.state<>'active' OR t.state<>'registered' THEN
      RETURN jsonb_build_object('code','ROUTE_CONFLICT');
    END IF;
    IF r.acceptance_digest IS DISTINCT FROM acceptance_hash THEN
      RETURN jsonb_build_object('code','INVALID_ACCEPTANCE');
    END IF;
    -- No host credential, queue writer or dispatch permission is granted here.
  ELSIF p_action<>'read' THEN
    command_hash := sha256(convert_to(jsonb_build_array(p_org,p_space,p_user,p_work,p_revision,p_action,
      p_path,p_device,p_binding,p_version,p_route,p_generation,p_fence,p_attempt)::text,'UTF8'));
    SELECT x.* INTO prior FROM torchling_governance.execution_command x
      WHERE x.org=p_org AND x.space_id=p_space AND x.work_id=w.id AND x.request_id=p_request;
    IF FOUND THEN
      IF prior.digest<>command_hash OR prior.attempt_id IS DISTINCT FROM t.id THEN
        RETURN jsonb_build_object('code','REQUEST_CONFLICT');
      END IF;
      replayed := true;
    ELSIF p_action='reserve' THEN
      IF r.id IS NOT NULL THEN RETURN jsonb_build_object('code','ROUTE_OCCUPIED'); END IF;
      INSERT INTO torchling_governance.execution_route
        (org,space_id,work_id,creator_id,bot_id,work_revision,generation,fence,path,engine,acceptance_digest)
        VALUES(p_org,p_space,w.id,p_user,a.bot_id,w.revision,1,1,p_path,
          CASE WHEN p_path='orca_local' THEN 'orca' ELSE 'gateway' END,acceptance_hash)
        RETURNING * INTO STRICT r;
      INSERT INTO torchling_governance.execution_attempt
        (org,space_id,work_id,creator_id,bot_id,route_id,path,epoch,fence,device_id,binding_id,binding_version)
        VALUES(p_org,p_space,w.id,p_user,a.bot_id,r.id,r.path,r.generation,r.fence,p_device,p_binding,p_version)
        RETURNING * INTO STRICT t;
    ELSE
      IF r.id IS NULL OR r.id<>p_route OR r.generation<>p_generation OR r.fence<>p_fence
        OR t.id<>p_attempt OR r.state<>'active' THEN
        RETURN jsonb_build_object('code','ROUTE_CONFLICT');
      END IF;
      UPDATE torchling_governance.execution_route SET state='unknown',frozen_at=clock_timestamp()
        WHERE id=r.id AND state='active' AND closed_at IS NULL RETURNING * INTO STRICT r;
      UPDATE torchling_governance.execution_attempt SET state='unknown'
        WHERE id=t.id AND state='registered' RETURNING * INTO STRICT t;
    END IF;
    IF NOT replayed THEN
      INSERT INTO torchling_governance.execution_command
        (org,space_id,work_id,request_id,action,digest,attempt_id,path)
        VALUES(p_org,p_space,w.id,p_request,p_action,command_hash,t.id,r.path);
      IF NOT FOUND THEN RAISE EXCEPTION 'Missing execution command'; END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('workId',w.id,'revision',w.revision,'workState',w.state,
    'replayed',replayed,'attemptId',t.id,
    'route',CASE WHEN r.id IS NOT NULL THEN jsonb_build_object('routeId',r.id,
      'generation',r.generation,'fence',r.fence,'path',r.path,'state',r.state,'workRevision',r.work_revision) END);
END;
$record$;

REVOKE ALL ON FUNCTION torchling_governance.execution_record(
  text,text,text,text,uuid,integer,text,uuid,text,text,uuid,bigint,uuid,bigint,bigint,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.execution_record(
  text,text,text,text,uuid,integer,text,uuid,text,text,uuid,bigint,uuid,bigint,bigint,uuid) TO rakazo_app;
COMMIT;
