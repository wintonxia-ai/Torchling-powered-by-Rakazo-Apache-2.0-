-- Standalone PG15 append. Never extend the frozen Stage-A ledger.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = pg_catalog;
DO $install$
DECLARE
  names constant text[] := ARRAY['a_doc_cad_jobs','a_doc_cad_derivatives','a_doc_cad_refs'];
  tenant constant text := $policy$org = nullif(current_setting('app.org_id',true),'') AND current_setting('app.rls_bypass',true) = 'off'$policy$;
  installed integer;
  tab text;
  digest text;
BEGIN
  IF current_user <> 'tlowner' OR current_user <> session_user
    OR current_setting('server_version_num')::int / 10000 <> 15
    OR NOT pg_try_advisory_xact_lock(195326,7649)
    OR NOT EXISTS (SELECT FROM pg_namespace WHERE nspname='torchling_governance' AND nspowner=current_user::regrole)
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('tlowner','rakazo_app','rakazo_doc_engine')
        AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) <> 3
    OR EXISTS (SELECT FROM pg_auth_members WHERE member IN ('rakazo_app'::regrole,'rakazo_doc_engine'::regrole)
               OR roleid='rakazo_doc_engine'::regrole)
    OR NOT has_table_privilege(current_user,'torchling_governance.a_doc_revisions','REFERENCES')
    OR EXISTS (SELECT FROM pg_auth_members WHERE member=current_user::regrole
        AND roleid NOT IN ('tl_stage_a_migrator'::regrole,'torchling_workspace_reader'::regrole))
    OR has_schema_privilege('rakazo_doc_engine','torchling_governance','CREATE')
    OR (SELECT count(*) FROM pg_class c WHERE c.oid IN ('torchling_governance.a_doc_open_tickets'::regclass,
      'torchling_governance.a_doc_revisions'::regclass,'torchling_governance.a_doc_assets'::regclass,
      'torchling_governance.a_doc_acl_epochs'::regclass)
      AND c.relowner='tl_stage_a_migrator'::regrole AND relrowsecurity AND relforcerowsecurity) <> 4
    OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='torchling_governance.a_doc_revisions'::regclass
       AND pg_get_constraintdef(oid)='UNIQUE (org, doc_id, id)' AND convalidated)
    OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='torchling_governance.a_doc_open_tickets'::regclass
       AND pg_get_constraintdef(oid)='PRIMARY KEY (id)' AND convalidated)
  THEN RAISE EXCEPTION 'CAD requires restricted PG15 roles, frozen keys and FORCE RLS'; END IF;
  SELECT count(*) INTO installed FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relname=ANY(names);
  IF installed=0 THEN
    CREATE TABLE torchling_governance.a_doc_cad_jobs (
      org text NOT NULL, job_id uuid NOT NULL, doc_id uuid NOT NULL, source_revision_id uuid NOT NULL,
      source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
      profile text NOT NULL CHECK(profile ~ '^[a-f0-9]{64}$'),
      kind text NOT NULL CHECK(kind IN ('dxf','model')),
      actor_id text NOT NULL, ticket_id uuid NOT NULL, etag text NOT NULL,
      global_epoch bigint NOT NULL CHECK(global_epoch>0), user_epoch bigint NOT NULL CHECK(user_epoch>0),
      limits_json jsonb NOT NULL CHECK(limits_json=jsonb_build_object('bytes',67108864,'seconds',CASE kind WHEN 'dxf' THEN 90 ELSE 120 END)),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), started_at timestamptz, finished_at timestamptz,
      status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','succeeded','failed','timed_out','cancelled','blocked')),
      reason text CHECK(reason IN ('invalid_format','unsupported_format','unsupported_version','limit_exceeded','encrypted','multi_volume',
        'missing_part','invalid_output','conversion_failed','capability_disabled','resource_pressure','queue_full','quota_exceeded',
        'revision_changed','expired','revoked','offline')),
      PRIMARY KEY(org,job_id),
      UNIQUE(org,job_id,doc_id,source_revision_id,source_sha256,profile,kind),
      FOREIGN KEY(org,doc_id,source_revision_id) REFERENCES torchling_governance.a_doc_revisions(org,doc_id,id) ON DELETE RESTRICT,
      CHECK((status IN ('blocked','failed'))=(reason IS NOT NULL)),
      CHECK((status IN ('queued','running'))=(finished_at IS NULL)),
      CHECK(status IN ('blocked','cancelled') OR (status='queued')=(started_at IS NULL))
    );
    CREATE UNIQUE INDEX cad_active ON torchling_governance.a_doc_cad_jobs(org,doc_id,source_revision_id,profile)
      WHERE status IN ('queued','running');
    CREATE INDEX cad_queue ON torchling_governance.a_doc_cad_jobs(org,status,created_at);

    CREATE TABLE torchling_governance.a_doc_cad_derivatives (
      org text NOT NULL, cache_key text NOT NULL CHECK(cache_key ~ '^[a-f0-9]{64}$'), profile text NOT NULL,
      generation uuid NOT NULL, job_id uuid NOT NULL, doc_id uuid NOT NULL, source_revision_id uuid NOT NULL,
      source_sha256 text NOT NULL, key_version integer NOT NULL CHECK(key_version>0), kind text NOT NULL,
      state text NOT NULL DEFAULT 'staging' CHECK(state IN ('staging','ready','quarantined','evicting','gone')),
      bytes bigint NOT NULL DEFAULT 0 CHECK(bytes BETWEEN 0 AND 67108864),
      reserved_bytes bigint NOT NULL DEFAULT 67108864 CHECK(reserved_bytes BETWEEN 0 AND 67108864),
      manifest_json jsonb, last_used_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      pinned boolean NOT NULL DEFAULT false, reproducible boolean NOT NULL DEFAULT true, invalidated_at timestamptz,
      PRIMARY KEY(org,cache_key,profile,generation), UNIQUE(org,job_id),
      FOREIGN KEY(org,doc_id,source_revision_id) REFERENCES torchling_governance.a_doc_revisions(org,doc_id,id) ON DELETE RESTRICT,
      FOREIGN KEY(org,job_id,doc_id,source_revision_id,source_sha256,profile,kind)
        REFERENCES torchling_governance.a_doc_cad_jobs(org,job_id,doc_id,source_revision_id,source_sha256,profile,kind) ON DELETE RESTRICT,
      CHECK(state<>'staging' OR (bytes=0 AND reserved_bytes=67108864 AND manifest_json IS NULL)),
      CHECK(state<>'ready' OR (bytes>0 AND reserved_bytes=0 AND manifest_json IS NOT NULL
        AND (manifest_json#>>'{manifest,generation}'=generation::text AND jsonb_typeof(manifest_json->'digests')='object'
          AND jsonb_array_length(manifest_json#>'{manifest,parts}')=CASE kind WHEN 'dxf' THEN 1 ELSE 8 END) IS TRUE)),
      CHECK(state<>'gone' OR (bytes=0 AND reserved_bytes=0 AND manifest_json IS NULL))
    );
    CREATE UNIQUE INDEX cad_ready ON torchling_governance.a_doc_cad_derivatives(org,cache_key,profile) WHERE state='ready';
    CREATE INDEX cad_lru ON torchling_governance.a_doc_cad_derivatives(org,state,last_used_at);

    CREATE TABLE torchling_governance.a_doc_cad_refs (
      org text NOT NULL, cache_key text NOT NULL, profile text NOT NULL, generation uuid NOT NULL,
      ref_id uuid NOT NULL, ticket_id uuid NOT NULL, doc_id uuid NOT NULL,
      purpose text NOT NULL CHECK(purpose IN ('read','view','export')),
      expires_at timestamptz NOT NULL, released_at timestamptz,
      PRIMARY KEY(org,cache_key,profile,generation,ref_id),
      FOREIGN KEY(org,cache_key,profile,generation) REFERENCES torchling_governance.a_doc_cad_derivatives ON DELETE RESTRICT
    );
    CREATE INDEX cad_expiry ON torchling_governance.a_doc_cad_refs(org,cache_key,profile,generation,expires_at)
      WHERE released_at IS NULL;

    EXECUTE $ddl$
      CREATE FUNCTION torchling_governance.cad_transition() RETURNS trigger
      LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $trigger$
      BEGIN
        IF TG_TABLE_NAME='a_doc_cad_jobs' THEN
          IF (OLD.status='queued' AND NEW.status IN ('running','blocked','cancelled'))
            OR (OLD.status='running' AND NEW.status IN ('failed','blocked','cancelled','timed_out'))
            OR (OLD.status='running' AND NEW.status='succeeded' AND EXISTS (
              SELECT FROM torchling_governance.a_doc_cad_derivatives d WHERE (d.org,d.job_id)=(NEW.org,NEW.job_id)
              AND d.state='ready' AND d.invalidated_at IS NULL))
          THEN RETURN NEW; END IF;
        ELSIF TG_TABLE_NAME='a_doc_cad_refs' THEN
          IF TG_OP='UPDATE' AND OLD.released_at IS NULL AND NEW.released_at IS NOT NULL THEN RETURN NEW; END IF;
          IF NEW.released_at IS NULL AND NEW.expires_at>clock_timestamp() AND EXISTS (
            SELECT FROM torchling_governance.a_doc_cad_derivatives d
            JOIN torchling_governance.a_doc_open_tickets t ON t.org=d.org AND t.doc_id=d.doc_id AND t.bound_revision_id=d.source_revision_id
            WHERE (d.org,d.cache_key,d.profile,d.generation,d.doc_id,t.id)=(NEW.org,NEW.cache_key,NEW.profile,NEW.generation,NEW.doc_id,NEW.ticket_id)
              AND d.state='ready' AND d.invalidated_at IS NULL AND t.channel_kind='api_bearer'
              AND t.revoked_at IS NULL AND NEW.expires_at<=t.expires_at FOR UPDATE OF d)
          THEN RETURN NEW; END IF;
        ELSE
          IF OLD.invalidated_at IS NOT NULL AND NEW.invalidated_at IS DISTINCT FROM OLD.invalidated_at
            THEN RAISE EXCEPTION 'CAD invalidated' USING ERRCODE='23514'; END IF;
          IF (OLD.state='staging' AND NEW.state='ready' AND NEW.invalidated_at IS NULL AND EXISTS (
              SELECT FROM torchling_governance.a_doc_cad_jobs j JOIN torchling_governance.a_doc_assets a ON a.org=j.org AND a.id=j.doc_id
              WHERE (j.org,j.job_id)=(NEW.org,NEW.job_id) AND j.status='running'
                AND a.current_revision_id=j.source_revision_id AND a.current_etag=j.etag AND a.deleted_at IS NULL
                AND a.security_state='verified' AND (a.customer_expires_at IS NULL OR a.customer_expires_at>clock_timestamp())))
            OR (OLD.state='evicting' AND NEW.state='gone')
          THEN RETURN NEW; END IF;
          IF (OLD.bytes,OLD.reserved_bytes,OLD.manifest_json) IS NOT DISTINCT FROM (NEW.bytes,NEW.reserved_bytes,NEW.manifest_json) THEN
            IF OLD.state=NEW.state OR (OLD.state IN ('staging','ready') AND NEW.state='quarantined')
              OR (OLD.state IN ('ready','quarantined') AND NEW.state='evicting' AND NOT OLD.pinned AND OLD.reproducible
                AND NOT EXISTS (SELECT FROM torchling_governance.a_doc_cad_refs r
                WHERE (r.org,r.cache_key,r.profile,r.generation)=(OLD.org,OLD.cache_key,OLD.profile,OLD.generation) AND r.released_at IS NULL))
            THEN RETURN NEW; END IF;
          END IF;
        END IF;
        RAISE EXCEPTION 'Invalid CAD transition' USING ERRCODE='23514';
      END $trigger$
    $ddl$;
    REVOKE ALL ON FUNCTION torchling_governance.cad_transition() FROM PUBLIC, rakazo_app;
    FOREACH tab IN ARRAY names LOOP
      EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',tab);
      EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY',tab);
      EXECUTE format('REVOKE ALL ON torchling_governance.%I FROM PUBLIC, rakazo_app, rakazo_doc_engine',tab);
      EXECUTE format('GRANT SELECT,INSERT ON torchling_governance.%I TO rakazo_doc_engine',tab);
      EXECUTE format('CREATE POLICY cad_tenant ON torchling_governance.%I AS RESTRICTIVE FOR ALL TO rakazo_doc_engine USING (%s) WITH CHECK (%s)',tab,tenant,tenant);
      EXECUTE format('CREATE POLICY cad_read ON torchling_governance.%I FOR SELECT TO rakazo_doc_engine USING (true)',tab);
      EXECUTE format('CREATE TRIGGER cad_guard BEFORE %s ON torchling_governance.%I FOR EACH ROW EXECUTE FUNCTION torchling_governance.cad_transition()',
        CASE tab WHEN 'a_doc_cad_refs' THEN 'INSERT OR UPDATE' ELSE 'UPDATE' END,tab);
    END LOOP;

    GRANT UPDATE(status,started_at,finished_at,reason) ON torchling_governance.a_doc_cad_jobs TO rakazo_doc_engine;
    GRANT UPDATE(state,bytes,reserved_bytes,manifest_json,last_used_at,invalidated_at)
      ON torchling_governance.a_doc_cad_derivatives TO rakazo_doc_engine;
    GRANT UPDATE(expires_at,released_at) ON torchling_governance.a_doc_cad_refs TO rakazo_doc_engine;
    CREATE POLICY cad_submit ON torchling_governance.a_doc_cad_jobs FOR INSERT TO rakazo_doc_engine
      WITH CHECK (status='queued' AND EXISTS (
        SELECT FROM torchling_governance.a_doc_open_tickets t
        JOIN torchling_governance.a_doc_assets a ON a.org=t.org AND a.id=t.doc_id
        JOIN torchling_governance.a_doc_revisions v ON v.org=t.org AND v.doc_id=t.doc_id AND v.id=t.bound_revision_id
        JOIN torchling_governance.a_doc_acl_epochs g ON g.org=t.org AND g.doc_id=t.doc_id AND g.subject_user_id='*'
        LEFT JOIN torchling_governance.a_doc_acl_epochs u ON u.org=t.org AND u.doc_id=t.doc_id AND u.subject_user_id=t.user_id
        WHERE (t.org,t.doc_id,t.id,t.user_id,t.bound_revision_id,t.bound_etag,v.content_sha256,t.bound_global_epoch,t.bound_user_epoch)
          =(a_doc_cad_jobs.org,a_doc_cad_jobs.doc_id,ticket_id,a_doc_cad_jobs.actor_id,source_revision_id,a_doc_cad_jobs.etag,
            source_sha256,global_epoch,user_epoch)
          AND t.channel_kind='api_bearer' AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp()
          AND t.bound_user_epoch=coalesce(u.revocation_epoch,1) AND t.bound_global_epoch=g.revocation_epoch
          AND a.current_revision_id=v.id AND a.current_etag=t.bound_etag AND v.purged_at IS NULL
          AND a.security_state='verified' AND a.deleted_at IS NULL
          AND (a.customer_expires_at IS NULL OR a.customer_expires_at>clock_timestamp())));
    CREATE POLICY cad_finish ON torchling_governance.a_doc_cad_jobs FOR UPDATE TO rakazo_doc_engine
      USING (status IN ('queued','running')) WITH CHECK (status<>'queued');
    CREATE POLICY cad_reserve ON torchling_governance.a_doc_cad_derivatives FOR INSERT TO rakazo_doc_engine
      WITH CHECK (state='staging' AND invalidated_at IS NULL AND EXISTS (SELECT FROM torchling_governance.a_doc_cad_jobs j
        WHERE (j.org,j.job_id)=(a_doc_cad_derivatives.org,a_doc_cad_derivatives.job_id) AND j.status='running'));
    CREATE POLICY cad_publish ON torchling_governance.a_doc_cad_derivatives FOR UPDATE TO rakazo_doc_engine
      USING (state<>'gone') WITH CHECK (true);
    CREATE POLICY cad_open ON torchling_governance.a_doc_cad_refs FOR INSERT TO rakazo_doc_engine
      WITH CHECK (released_at IS NULL);
    CREATE POLICY cad_release ON torchling_governance.a_doc_cad_refs FOR UPDATE TO rakazo_doc_engine
      USING (released_at IS NULL) WITH CHECK (true);
  ELSIF installed<>3 THEN
    RAISE EXCEPTION 'Incomplete CAD schema';
  END IF;

  -- Portable PG15 fingerprint, excluding OIDs, page statistics and data. Never repair drift by re-granting.
  SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(c.relname,c.relowner::regrole::text,
    c.relrowsecurity,c.relforcerowsecurity,c.relacl::text,
    (SELECT jsonb_agg(jsonb_build_array(attname,format_type(atttypid,atttypmod),attnotnull,attacl::text,
      pg_get_expr(adbin,adrelid)) ORDER BY attnum) FROM pg_attribute LEFT JOIN pg_attrdef ON adrelid=attrelid AND adnum=attnum
      WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped),
    (SELECT jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid),convalidated) ORDER BY conname COLLATE "C") FROM pg_constraint WHERE conrelid=c.oid),
    (SELECT jsonb_agg(jsonb_build_array(pg_get_indexdef(indexrelid),indisvalid) ORDER BY indexrelid::regclass::text COLLATE "C") FROM pg_index WHERE indrelid=c.oid),
    (SELECT jsonb_agg(jsonb_build_array(polname,polpermissive,polcmd,ARRAY(SELECT unnest(polroles)::regrole::text),
       pg_get_expr(polqual,polrelid),pg_get_expr(polwithcheck,polrelid)) ORDER BY polname COLLATE "C") FROM pg_policy WHERE polrelid=c.oid),
    (SELECT jsonb_agg(jsonb_build_array(pg_get_triggerdef(t.oid),t.tgenabled,replace(pg_get_functiondef(p.oid),chr(13),''),p.proacl::text,p.proowner::regrole::text))
       FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE tgrelid=c.oid AND NOT tgisinternal)
    ) ORDER BY c.relname COLLATE "C")::text,'UTF8')),'hex') INTO digest
    FROM pg_class c WHERE relnamespace='torchling_governance'::regnamespace AND relname=ANY(names);
  IF digest IS DISTINCT FROM '7b3a32f128b6c30398320369b8988ae294153d61c62b27869f44f7a03f14b814' THEN RAISE EXCEPTION 'CAD catalog drift (%)', digest; END IF;
END $install$;
COMMIT;
