BEGIN;
CREATE TABLE IF NOT EXISTS torchling_governance.public_library_receipts (
 org text NOT NULL, actor text NOT NULL, source_space text NOT NULL, request_id uuid NOT NULL,
 action text NOT NULL, family text NOT NULL, kind text NOT NULL, template_id text NOT NULL,
 revision integer NOT NULL CHECK(revision>0), digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'), target_ref jsonb NOT NULL,
 stage text NOT NULL, result_ref jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org,actor,source_space,request_id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.public_library_bindings (
 org text NOT NULL, space text NOT NULL, owner_id text NOT NULL, object_kind text NOT NULL,
 object_id text NOT NULL, slot text NOT NULL, revision integer NOT NULL CHECK(revision>0),
 request_id uuid NOT NULL, source_space text NOT NULL, template_ref jsonb NOT NULL, payload_snapshot jsonb NOT NULL,
 snapshot_digest text NOT NULL CHECK(snapshot_digest ~ '^[0-9a-f]{64}$'), appointment_ref jsonb, membership_ref jsonb,
 effective_state text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org,space,owner_id,object_kind,object_id,slot,revision),
 UNIQUE(org,space,owner_id,object_kind,object_id,slot,request_id)
);
DO $$
DECLARE t regclass; shape text; expected text; pk text; unique_key text; receipts boolean;
BEGIN
 FOREACH t IN ARRAY ARRAY['torchling_governance.public_library_receipts'::regclass,'torchling_governance.public_library_bindings'::regclass] LOOP
  receipts := t='torchling_governance.public_library_receipts'::regclass;
  SELECT string_agg(attname||':'||atttypid::regtype::text||CASE WHEN attnotnull THEN '' ELSE '?' END,',' ORDER BY attnum)
    INTO shape FROM pg_attribute WHERE attrelid=t AND attnum>0 AND NOT attisdropped;
  expected := CASE WHEN receipts THEN
   'org:text,actor:text,source_space:text,request_id:uuid,action:text,family:text,kind:text,template_id:text,revision:integer,digest:text,request_hash:text,target_ref:jsonb,stage:text,result_ref:jsonb,created_at:timestamp with time zone,updated_at:timestamp with time zone'
   ELSE 'org:text,space:text,owner_id:text,object_kind:text,object_id:text,slot:text,revision:integer,request_id:uuid,source_space:text,template_ref:jsonb,payload_snapshot:jsonb,snapshot_digest:text,appointment_ref:jsonb?,membership_ref:jsonb?,effective_state:text,created_at:timestamp with time zone' END;
  SELECT pg_get_constraintdef(oid) INTO pk FROM pg_constraint WHERE conrelid=t AND contype='p';
  SELECT pg_get_constraintdef(oid) INTO unique_key FROM pg_constraint WHERE conrelid=t AND contype='u';
  IF shape IS DISTINCT FROM expected OR pk IS DISTINCT FROM (CASE WHEN receipts THEN
    'PRIMARY KEY (org, actor, source_space, request_id)' ELSE 'PRIMARY KEY (org, space, owner_id, object_kind, object_id, slot, revision)' END)
    OR (NOT receipts AND unique_key IS DISTINCT FROM 'UNIQUE (org, space, owner_id, object_kind, object_id, slot, request_id)')
    OR (SELECT count(*) FROM pg_constraint WHERE conrelid=t AND contype='c' AND convalidated)<>(CASE WHEN receipts THEN 3 ELSE 2 END)
    OR EXISTS(SELECT FROM pg_policy WHERE polrelid=t AND polname<>'library_scope')
    THEN RAISE EXCEPTION 'Unexpected public library schema for %',t; END IF;
 END LOOP;
END $$;
ALTER TABLE torchling_governance.public_library_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.public_library_receipts FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.public_library_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.public_library_bindings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.public_library_receipts,torchling_governance.public_library_bindings FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT ON torchling_governance.public_library_receipts,torchling_governance.public_library_bindings TO rakazo_app;
DROP POLICY IF EXISTS library_scope ON torchling_governance.public_library_receipts;
CREATE POLICY library_scope ON torchling_governance.public_library_receipts TO rakazo_app USING (
 current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'')
 AND actor=nullif(current_setting('app.user_id',true),'') AND source_space=nullif(current_setting('app.space_id',true),'')
 AND EXISTS(SELECT FROM public.space_members m JOIN public.spaces s ON s.id=m."spaceId" AND s."organizationId"=m."organizationId"
 WHERE m."organizationId"=public_library_receipts.org AND m."spaceId"=source_space AND m."userId"=actor
 AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL)
);
DROP POLICY IF EXISTS library_scope ON torchling_governance.public_library_bindings;
CREATE POLICY library_scope ON torchling_governance.public_library_bindings TO rakazo_app USING (
 current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'')
 AND owner_id=nullif(current_setting('app.user_id',true),'') AND space=nullif(current_setting('app.space_id',true),'')
 AND EXISTS(SELECT FROM public.space_members m JOIN public.spaces s ON s.id=m."spaceId" AND s."organizationId"=m."organizationId"
 WHERE m."organizationId"=public_library_bindings.org AND m."spaceId"=public_library_bindings.space AND m."userId"=owner_id
 AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL)
);
COMMIT;
