-- Standalone PG15 append. Never extend the frozen Stage-A ledger.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = pg_catalog;
DO $install$
DECLARE
  names constant text[] := ARRAY['a_doc_collab_rooms','a_doc_collab_members','a_doc_office_receipts'];
  tenant constant text := $policy$org = nullif(current_setting('app.org_id',true),'') AND current_setting('app.rls_bypass',true) = 'off'$policy$;
  installed integer;
  tab text;
  digest text;
BEGIN
  IF current_user <> 'tlowner' OR current_user <> session_user
    OR current_setting('server_version_num')::int / 10000 <> 15
    OR NOT pg_try_advisory_xact_lock(195326,7648)
    OR NOT EXISTS (SELECT FROM pg_namespace WHERE nspname='torchling_governance' AND nspowner=current_user::regrole)
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('tlowner','rakazo_app','rakazo_doc_engine')
        AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) <> 3
    OR EXISTS (SELECT FROM pg_auth_members WHERE member IN ('rakazo_app'::regrole,'rakazo_doc_engine'::regrole)
               OR roleid='rakazo_doc_engine'::regrole)
    OR has_schema_privilege('rakazo_doc_engine','torchling_governance','CREATE')
    OR (SELECT count(*) FROM pg_class c WHERE c.oid IN ('torchling_governance.a_doc_open_tickets'::regclass,
      'torchling_governance.a_doc_revisions'::regclass,'torchling_governance.a_doc_assets'::regclass,
      'torchling_governance.a_doc_acl_epochs'::regclass)
      AND c.relowner='tl_stage_a_migrator'::regrole AND relrowsecurity AND relforcerowsecurity) <> 4
    OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='torchling_governance.a_doc_revisions'::regclass
       AND pg_get_constraintdef(oid)='UNIQUE (org, doc_id, id)' AND convalidated)
    OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='torchling_governance.a_doc_open_tickets'::regclass
       AND pg_get_constraintdef(oid)='PRIMARY KEY (id)' AND convalidated)
  THEN RAISE EXCEPTION 'Collaboration requires restricted PG15 roles, frozen keys and FORCE RLS'; END IF;
  SELECT count(*) INTO installed FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relname=ANY(names);
  IF installed=0 THEN
    CREATE TABLE torchling_governance.a_doc_collab_rooms (
      org text NOT NULL, doc_id uuid NOT NULL, room_id uuid NOT NULL,
      engine text NOT NULL CHECK(engine IN ('yjs','office')),
      phase text NOT NULL CHECK(phase IN ('active','draining','closed','revoked')),
      base_revision_id uuid NOT NULL, base_etag text NOT NULL CHECK(length(btrim(base_etag)) BETWEEN 8 AND 128),
      global_epoch bigint NOT NULL CHECK(global_epoch>0),
      state_seq bigint NOT NULL DEFAULT 0 CHECK(state_seq>=0),
      y_update bytea, y_vector bytea, office_key text,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL CHECK(expires_at>created_at),
      PRIMARY KEY(org,doc_id,room_id),
      FOREIGN KEY(org,doc_id,base_revision_id) REFERENCES torchling_governance.a_doc_revisions(org,doc_id,id) ON DELETE RESTRICT,
      CHECK((engine='yjs' AND y_update IS NOT NULL AND octet_length(y_update) BETWEEN 1 AND 8388608
             AND y_vector IS NOT NULL AND octet_length(y_vector) BETWEEN 1 AND 262144 AND office_key IS NULL)
         OR (engine='office' AND y_update IS NULL AND y_vector IS NULL AND office_key IS NOT NULL
             AND office_key ~ '^[A-Za-z0-9_-]{32,128}$'))
    );
    CREATE UNIQUE INDEX collab_live ON torchling_governance.a_doc_collab_rooms(org,doc_id) WHERE phase IN ('active','draining');
    CREATE UNIQUE INDEX collab_office_key ON torchling_governance.a_doc_collab_rooms(office_key) WHERE office_key IS NOT NULL;
    CREATE INDEX collab_expiry ON torchling_governance.a_doc_collab_rooms(org,phase,expires_at);

    CREATE TABLE torchling_governance.a_doc_collab_members (
      org text NOT NULL, doc_id uuid NOT NULL, room_id uuid NOT NULL, ticket_id uuid NOT NULL,
      participant_id text NOT NULL CHECK(length(participant_id) BETWEEN 1 AND 160),
      user_epoch bigint NOT NULL CHECK(user_epoch>0),
      permission text NOT NULL CHECK(permission IN ('read','comment','edit')),
      joined_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL CHECK(expires_at>joined_at), revoked_at timestamptz,
      PRIMARY KEY(org,doc_id,room_id,ticket_id), UNIQUE(org,doc_id,room_id,participant_id),
      FOREIGN KEY(org,doc_id,room_id) REFERENCES torchling_governance.a_doc_collab_rooms ON DELETE RESTRICT,
      FOREIGN KEY(ticket_id) REFERENCES torchling_governance.a_doc_open_tickets(id) ON DELETE CASCADE
    );
    CREATE INDEX collab_tickets ON torchling_governance.a_doc_collab_members(org,ticket_id) WHERE revoked_at IS NULL;

    CREATE TABLE torchling_governance.a_doc_office_receipts (
      org text NOT NULL, doc_id uuid NOT NULL, room_id uuid NOT NULL, receipt_id uuid NOT NULL,
      event_hash bytea NOT NULL CHECK(octet_length(event_hash)=32),
      kind text NOT NULL CHECK(kind IN ('snapshot','candidate','final')), parent_id uuid,
      base_revision_id uuid NOT NULL, base_etag text NOT NULL CHECK(length(btrim(base_etag)) BETWEEN 8 AND 128),
      content_sha256 text NOT NULL CHECK(content_sha256 ~ '^[0-9a-f]{64}$'),
      storage_backend text, storage_key text,
      size_bytes bigint NOT NULL CHECK(size_bytes BETWEEN 1 AND 536870912),
      actor_ref text NOT NULL CHECK(length(btrim(actor_ref)) BETWEEN 1 AND 256),
      decision text NOT NULL CHECK(decision IN ('pending','accepted','rejected','stored')),
      committed_revision_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL CHECK(expires_at>created_at),
      PRIMARY KEY(org,doc_id,room_id,receipt_id), UNIQUE(org,doc_id,room_id,event_hash),
      FOREIGN KEY(org,doc_id,room_id) REFERENCES torchling_governance.a_doc_collab_rooms ON DELETE RESTRICT,
      FOREIGN KEY(org,doc_id,room_id,parent_id) REFERENCES torchling_governance.a_doc_office_receipts ON DELETE RESTRICT,
      FOREIGN KEY(org,doc_id,base_revision_id) REFERENCES torchling_governance.a_doc_revisions(org,doc_id,id) ON DELETE RESTRICT,
      FOREIGN KEY(org,doc_id,committed_revision_id) REFERENCES torchling_governance.a_doc_revisions(org,doc_id,id) ON DELETE RESTRICT,
      CHECK((kind='candidate')=(parent_id IS NOT NULL)),
      CHECK((kind='final' AND committed_revision_id IS NOT NULL AND storage_backend IS NULL AND storage_key IS NULL
              AND decision IN ('stored','accepted'))
        OR (kind<>'final' AND storage_backend IS NOT NULL AND storage_backend IN ('local_managed','s3_compatible')
              AND storage_key IS NOT NULL AND length(btrim(storage_key))>0
              AND ((kind='candidate' AND decision IN ('pending','accepted','rejected')
                    AND (decision='accepted')=(committed_revision_id IS NOT NULL))
                OR (kind='snapshot' AND decision='stored' AND committed_revision_id IS NULL))))
    );
    CREATE UNIQUE INDEX collab_final ON torchling_governance.a_doc_office_receipts(org,doc_id,room_id) WHERE kind='final';
    CREATE INDEX collab_objects ON torchling_governance.a_doc_office_receipts(org,storage_key);
    CREATE INDEX collab_receipts_expiry ON torchling_governance.a_doc_office_receipts(org,expires_at);

    -- A foreign key cannot express a predicate on the referenced row. Invoker RLS applies.
    EXECUTE $ddl$
      CREATE FUNCTION torchling_governance.collab_receipt_parent() RETURNS trigger
      LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $trigger$
      BEGIN
        IF NOT EXISTS (SELECT FROM torchling_governance.a_doc_collab_rooms r
            WHERE (r.org,r.doc_id,r.room_id)=(NEW.org,NEW.doc_id,NEW.room_id) AND r.engine='office')
          OR (NEW.kind='candidate' AND NOT EXISTS (
            SELECT FROM torchling_governance.a_doc_office_receipts s
            WHERE (s.org,s.doc_id,s.room_id,s.receipt_id)=(NEW.org,NEW.doc_id,NEW.room_id,NEW.parent_id)
              AND s.kind='snapshot' AND s.expires_at>clock_timestamp()))
        THEN RAISE EXCEPTION 'Invalid office room or parent' USING ERRCODE='23514'; END IF;
        RETURN NEW;
      END $trigger$
    $ddl$;
    REVOKE ALL ON FUNCTION torchling_governance.collab_receipt_parent() FROM PUBLIC, rakazo_app;
    CREATE TRIGGER collab_parent BEFORE INSERT ON torchling_governance.a_doc_office_receipts
      FOR EACH ROW EXECUTE FUNCTION torchling_governance.collab_receipt_parent();

    FOREACH tab IN ARRAY names LOOP
      EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',tab);
      EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY',tab);
      EXECUTE format('REVOKE ALL ON torchling_governance.%I FROM PUBLIC, rakazo_app, rakazo_doc_engine',tab);
      EXECUTE format('GRANT SELECT,INSERT,DELETE ON torchling_governance.%I TO rakazo_doc_engine',tab);
      EXECUTE format('CREATE POLICY collab_tenant ON torchling_governance.%I AS RESTRICTIVE FOR ALL TO rakazo_doc_engine USING (%s) WITH CHECK (%s)',tab,tenant,tenant);
      EXECUTE format('CREATE POLICY collab_read ON torchling_governance.%I FOR SELECT TO rakazo_doc_engine USING (true)',tab);
    END LOOP;
    GRANT UPDATE(phase,base_revision_id,base_etag,state_seq,y_update,y_vector,updated_at,expires_at)
      ON torchling_governance.a_doc_collab_rooms TO rakazo_doc_engine;
    GRANT UPDATE(revoked_at) ON torchling_governance.a_doc_collab_members TO rakazo_doc_engine;
    GRANT UPDATE(decision,committed_revision_id) ON torchling_governance.a_doc_office_receipts TO rakazo_doc_engine;
    CREATE POLICY room_start ON torchling_governance.a_doc_collab_rooms FOR INSERT TO rakazo_doc_engine
      WITH CHECK (phase='active' AND expires_at>clock_timestamp());
    CREATE POLICY room_change ON torchling_governance.a_doc_collab_rooms FOR UPDATE TO rakazo_doc_engine
      USING (phase IN ('active','draining')) WITH CHECK (true);
    CREATE POLICY room_expire ON torchling_governance.a_doc_collab_rooms FOR DELETE TO rakazo_doc_engine
      USING (phase IN ('closed','revoked') OR expires_at<=clock_timestamp());
    CREATE POLICY participant_join ON torchling_governance.a_doc_collab_members FOR INSERT TO rakazo_doc_engine
      WITH CHECK (revoked_at IS NULL AND expires_at>clock_timestamp() AND EXISTS (
        SELECT FROM torchling_governance.a_doc_open_tickets t
        JOIN torchling_governance.a_doc_collab_rooms r ON r.org=t.org AND r.doc_id=t.doc_id
        JOIN torchling_governance.a_doc_assets a ON a.org=r.org AND a.id=r.doc_id
        JOIN torchling_governance.a_doc_acl_epochs g ON g.org=t.org AND g.doc_id=t.doc_id AND g.subject_user_id='*'
        LEFT JOIN torchling_governance.a_doc_acl_epochs u ON u.org=t.org AND u.doc_id=t.doc_id AND u.subject_user_id=t.user_id
        WHERE (t.org,t.doc_id,t.id,r.room_id)=(a_doc_collab_members.org,a_doc_collab_members.doc_id,
                a_doc_collab_members.ticket_id,a_doc_collab_members.room_id)
          AND r.phase='active' AND t.channel_kind='api_bearer' AND t.revoked_at IS NULL
          AND a_doc_collab_members.expires_at<t.expires_at AND a_doc_collab_members.expires_at<=r.expires_at
          AND a_doc_collab_members.user_epoch=t.bound_user_epoch AND t.bound_user_epoch=coalesce(u.revocation_epoch,1)
          AND r.global_epoch=t.bound_global_epoch AND r.global_epoch=g.revocation_epoch
          AND r.base_revision_id=t.bound_revision_id AND r.base_etag=t.bound_etag
          AND a.current_revision_id=r.base_revision_id AND a.current_etag=r.base_etag
          AND a.security_state='verified' AND a.deleted_at IS NULL
          AND (a.customer_expires_at IS NULL OR a_doc_collab_members.expires_at<=a.customer_expires_at)
          AND (permission='read' OR t.derived_perm='edit' OR permission=t.derived_perm)));
    -- No binding column can be updated. The sole transition retires the member even after ticket revocation.
    CREATE POLICY participant_leave ON torchling_governance.a_doc_collab_members FOR UPDATE TO rakazo_doc_engine
      USING (revoked_at IS NULL) WITH CHECK (revoked_at IS NOT NULL);
    CREATE POLICY participant_expire ON torchling_governance.a_doc_collab_members FOR DELETE TO rakazo_doc_engine
      USING (revoked_at IS NOT NULL OR expires_at<=clock_timestamp());
    CREATE POLICY receipt_create ON torchling_governance.a_doc_office_receipts FOR INSERT TO rakazo_doc_engine WITH CHECK (true);
    CREATE POLICY receipt_decide ON torchling_governance.a_doc_office_receipts FOR UPDATE TO rakazo_doc_engine
      USING (kind='candidate' AND decision='pending') WITH CHECK (decision IN ('accepted','rejected'));
    CREATE POLICY receipt_expire ON torchling_governance.a_doc_office_receipts FOR DELETE TO rakazo_doc_engine
      USING ((expires_at<=clock_timestamp() AND decision<>'pending') OR EXISTS (
        SELECT FROM torchling_governance.a_doc_assets a WHERE a.org=a_doc_office_receipts.org
          AND a.id=a_doc_office_receipts.doc_id AND a.customer_expires_at<=clock_timestamp()));
  ELSIF installed<>3 THEN
    RAISE EXCEPTION 'Incomplete collaboration schema';
  END IF;

  -- Portable PG15 fingerprint, excluding OIDs, page statistics and data. Never repair drift by re-granting.
  SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(c.relname,c.relowner::regrole::text,
    c.relrowsecurity,c.relforcerowsecurity,c.relacl::text,
    (SELECT jsonb_agg(jsonb_build_array(attname,format_type(atttypid,atttypmod),attnotnull,attacl::text,
      pg_get_expr(adbin,adrelid)) ORDER BY attnum) FROM pg_attribute LEFT JOIN pg_attrdef ON adrelid=attrelid AND adnum=attnum
      WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped),
    (SELECT jsonb_agg(pg_get_constraintdef(oid) ORDER BY conname COLLATE "C") FROM pg_constraint WHERE conrelid=c.oid),
    (SELECT jsonb_agg(jsonb_build_array(pg_get_indexdef(indexrelid),indisvalid) ORDER BY indexrelid::regclass::text COLLATE "C") FROM pg_index WHERE indrelid=c.oid),
    (SELECT jsonb_agg(jsonb_build_array(polname,polpermissive,polcmd,ARRAY(SELECT unnest(polroles)::regrole::text),
       pg_get_expr(polqual,polrelid),pg_get_expr(polwithcheck,polrelid)) ORDER BY polname COLLATE "C") FROM pg_policy WHERE polrelid=c.oid),
    (SELECT jsonb_agg(jsonb_build_array(pg_get_triggerdef(t.oid),t.tgenabled,replace(pg_get_functiondef(p.oid),chr(13),''),p.proacl::text))
       FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE tgrelid=c.oid AND NOT tgisinternal)
    ) ORDER BY c.relname COLLATE "C")::text,'UTF8')),'hex') INTO digest
    FROM pg_class c WHERE relnamespace='torchling_governance'::regnamespace AND relname=ANY(names);
  IF digest IS DISTINCT FROM '1727d8ba30e93a6beb5b508cde5ed04400adc01939ae78b73e91e5263eb76645' THEN RAISE EXCEPTION 'Collaboration catalog drift (%)', digest; END IF;
END $install$;
COMMIT;
