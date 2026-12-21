-- Isolated T24. Apply after torchling-devices.sql as the governance migration owner.
BEGIN;
SET LOCAL lock_timeout='2s';

-- A set, never a free-form object that could carry a file name or path.
CREATE OR REPLACE FUNCTION torchling_governance.directory_actions(p jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(p)='array' THEN
    CASE WHEN jsonb_array_length(p) BETWEEN 1 AND 4
              AND p <@ '["search","read","send_model","send_group"]'::jsonb
              AND jsonb_array_length(p)=(SELECT count(DISTINCT a) FROM jsonb_array_elements_text(p) a)
         THEN (SELECT jsonb_agg(a ORDER BY a) FROM jsonb_array_elements_text(p) a) END
  END
$$;

-- Reserved for independently verified host results. No app writer, proof mint,
-- device transport, path, or client-supplied "verified" flag. Empty by default.
CREATE TABLE IF NOT EXISTS torchling_governance.directory_host_selection (
  id uuid PRIMARY KEY,
  org text NOT NULL, space_id text NOT NULL, user_id text NOT NULL, bot_id text NOT NULL,
  binding_id uuid NOT NULL, binding_version bigint NOT NULL CHECK (binding_version>0),
  device_id text NOT NULL,
  instance_digest bytea NOT NULL CHECK (octet_length(instance_digest)=32),
  orca_bot_digest bytea NOT NULL CHECK (octet_length(orca_bot_digest)=32),
  root_ref text NOT NULL CHECK (root_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  actions jsonb NOT NULL CHECK (torchling_governance.directory_actions(actions) IS NOT NULL),
  verified_at timestamptz NOT NULL CHECK (isfinite(verified_at)),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at) AND expires_at>verified_at),
  revoked_at timestamptz,
  FOREIGN KEY (org,space_id,user_id,bot_id,binding_id)
    REFERENCES torchling_governance.bot_device_binding(org,space_id,user_id,bot_id,id),
  UNIQUE (org,space_id,user_id,bot_id,binding_id,binding_version,root_ref,id)
);

CREATE TABLE IF NOT EXISTS torchling_governance.directory_grant (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL, space_id text NOT NULL, user_id text NOT NULL, bot_id text NOT NULL,
  binding_id uuid NOT NULL, binding_version bigint NOT NULL,
  selection_id uuid NOT NULL UNIQUE,
  root_ref text NOT NULL,
  version bigint NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991),
  actions jsonb NOT NULL CHECK (torchling_governance.directory_actions(actions) IS NOT NULL),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at) AND expires_at>created_at),
  revoked_at timestamptz CHECK (revoked_at>=created_at),
  FOREIGN KEY (org,space_id,user_id,bot_id,binding_id)
    REFERENCES torchling_governance.bot_device_binding(org,space_id,user_id,bot_id,id),
  FOREIGN KEY (org,space_id,user_id,bot_id,binding_id,binding_version,root_ref,selection_id)
    REFERENCES torchling_governance.directory_host_selection
      (org,space_id,user_id,bot_id,binding_id,binding_version,root_ref,id),
  UNIQUE (binding_id,root_ref,version)
);
CREATE UNIQUE INDEX IF NOT EXISTS directory_one_open_root
  ON torchling_governance.directory_grant(binding_id,root_ref) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS torchling_governance.directory_grant_event (
  grant_id uuid NOT NULL REFERENCES torchling_governance.directory_grant(id),
  org text NOT NULL, user_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('grant','revoke','binding_ended','host_revoked','expired')),
  request_id uuid, command_digest bytea,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (grant_id,action),
  UNIQUE (org,user_id,request_id),
  CHECK ((action IN ('grant','revoke'))=(request_id IS NOT NULL)),
  CHECK ((request_id IS NULL)=(command_digest IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS directory_one_close_event
  ON torchling_governance.directory_grant_event(grant_id) WHERE action<>'grant';
CREATE OR REPLACE TRIGGER immutable_directory_event BEFORE UPDATE OR DELETE OR TRUNCATE
  ON torchling_governance.directory_grant_event FOR EACH STATEMENT
  EXECUTE FUNCTION torchling_governance.reject_event_change();

ALTER TABLE torchling_governance.directory_host_selection ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.directory_grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.directory_grant_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.directory_host_selection,torchling_governance.directory_grant,
  torchling_governance.directory_grant_event FROM PUBLIC,rakazo_app;

-- Close in the same transaction that invalidates the binding or the host proof.
-- Old attempts stay pinned to their original binding and grant. No task writes.
CREATE OR REPLACE FUNCTION torchling_governance.close_directory_grants()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  binding_ended boolean := TG_TABLE_NAME='bot_device_binding';
BEGIN
  WITH closed AS (
    UPDATE torchling_governance.directory_grant g SET revoked_at=clock_timestamp()
      WHERE g.revoked_at IS NULL AND
        ((binding_ended AND g.binding_id=NEW.id) OR (NOT binding_ended AND g.selection_id=NEW.id))
      RETURNING g.id,g.org,g.user_id,g.revoked_at
  )
  INSERT INTO torchling_governance.directory_grant_event(grant_id,org,user_id,action,recorded_at)
    SELECT c.id,c.org,c.user_id,CASE WHEN binding_ended THEN 'binding_ended' ELSE 'host_revoked' END,
      c.revoked_at FROM closed c;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER directory_binding_closed AFTER UPDATE OF ends_at
  ON torchling_governance.bot_device_binding FOR EACH ROW
  WHEN (OLD.ends_at IS NULL AND NEW.ends_at IS NOT NULL)
  EXECUTE FUNCTION torchling_governance.close_directory_grants();
CREATE OR REPLACE TRIGGER directory_host_revoked AFTER UPDATE OF revoked_at
  ON torchling_governance.directory_host_selection FOR EACH ROW
  WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
  EXECUTE FUNCTION torchling_governance.close_directory_grants();

-- Serialize even the first grant on a root. Taking T23 before the evidence
-- and T24 means a racing unbind either sees the grant or wins and rejects it.
CREATE OR REPLACE FUNCTION torchling_governance.directory_target(
  p_org text,p_space text,p_session text,p_binding uuid,p_version bigint,p_write boolean
) RETURNS torchling_governance.bot_device_binding LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := nullif(current_setting('app.user_id',true),'');
  t torchling_governance.bot_device_binding%ROWTYPE;
BEGIN
  IF current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' OR caller IS NULL
     OR torchling_governance.device_space(p_org,p_space,p_session) IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.bots b JOIN torchling_governance.bot_device_binding d ON d.bot_id=b.id
    WHERE d.id=p_binding AND d.binding_version=p_version AND d.org=p_org AND d.space_id=p_space
      AND d.user_id=caller AND d.ends_at IS NULL AND b."userId"=caller AND b."spaceId"=p_space
    FOR SHARE OF b;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_write THEN
    PERFORM 1 FROM torchling_governance.bot_device_binding d WHERE d.id=p_binding FOR UPDATE;
  END IF;
  SELECT d.* INTO t FROM torchling_governance.bot_device_binding d
    WHERE d.id=p_binding AND d.binding_version=p_version AND d.org=p_org AND d.space_id=p_space
      AND d.user_id=caller AND d.ends_at IS NULL FOR SHARE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM torchling_governance.device_current_binding(
      p_org,p_space,p_session,t.bot_id,t.device_id,p_binding,p_version)
  ) THEN RETURN NULL; END IF;
  RETURN t;
END;
$$;

CREATE OR REPLACE FUNCTION torchling_governance.directory_proven(
  t torchling_governance.bot_device_binding, h torchling_governance.directory_host_selection,
  at_time timestamptz
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT (h.binding_id=t.id AND h.binding_version=t.binding_version AND h.device_id=t.device_id
    AND h.org=t.org AND h.space_id=t.space_id AND h.bot_id=t.bot_id AND h.user_id=t.user_id
    AND h.revoked_at IS NULL AND h.verified_at>=t.starts_at AND h.verified_at<=at_time AND h.expires_at>at_time
    AND t.instance_key ~ '[^[:space:]]' AND t.orca_bot_key ~ '[^[:space:]]'
    AND h.instance_digest=sha256(convert_to(t.instance_key,'UTF8'))
    AND h.orca_bot_digest=sha256(convert_to(t.orca_bot_key,'UTF8'))) IS TRUE
$$;

CREATE OR REPLACE FUNCTION torchling_governance.directory_list(
  p_org text,p_space text,p_session text,p_binding uuid,p_version bigint
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  t torchling_governance.bot_device_binding%ROWTYPE;
BEGIN
  t := torchling_governance.directory_target(p_org,p_space,p_session,p_binding,p_version,false);
  IF t.id IS NULL THEN RETURN NULL; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('grantId',g.id,'version',g.version,
    'actions',g.actions,'expiresAt',g.expires_at) ORDER BY g.created_at DESC,g.id)
    FROM torchling_governance.directory_grant g
    JOIN torchling_governance.directory_host_selection h ON h.id=g.selection_id
    WHERE g.binding_id=t.id AND g.binding_version=t.binding_version AND g.revoked_at IS NULL
      AND g.expires_at>clock_timestamp() AND g.actions<@h.actions
      AND torchling_governance.directory_proven(t,h,clock_timestamp())), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION torchling_governance.directory_change(
  p_org text,p_space text,p_session text,p_binding uuid,p_version bigint,p_operation text,
  p_request uuid,p_target uuid,p_expected bigint,p_actions jsonb,p_expires timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  t torchling_governance.bot_device_binding%ROWTYPE;
  h torchling_governance.directory_host_selection%ROWTYPE;
  g torchling_governance.directory_grant%ROWTYPE;
  prior torchling_governance.directory_grant_event%ROWTYPE;
  canonical jsonb := torchling_governance.directory_actions(p_actions);
  fingerprint bytea;
  changed timestamptz;
  replayed boolean := false;
BEGIN
  IF p_target IS NULL OR p_request IS NULL OR p_expected IS NULL OR p_expected<0
     OR p_expected>9007199254740991 OR p_operation IS NULL OR p_operation NOT IN ('grant','revoke')
     OR (p_operation='grant' AND (canonical IS NULL OR p_expires IS NULL OR NOT isfinite(p_expires)))
     OR (p_operation='revoke' AND (p_expected=0 OR p_actions IS NOT NULL OR p_expires IS NOT NULL)) THEN
    RETURN jsonb_build_object('code','INVALID_INPUT');
  END IF;
  t := torchling_governance.directory_target(p_org,p_space,p_session,p_binding,p_version,true);
  IF t.id IS NULL THEN RETURN NULL; END IF;
  fingerprint := sha256(convert_to(jsonb_build_array(
    p_space,p_binding,p_version,p_operation,p_target,p_expected,canonical,extract(epoch FROM p_expires)
  )::text,'UTF8'));
  SELECT e.* INTO prior FROM torchling_governance.directory_grant_event e
    WHERE e.org=t.org AND e.user_id=t.user_id AND e.request_id=p_request;
  IF FOUND THEN
    IF prior.command_digest IS DISTINCT FROM fingerprint THEN
      RETURN jsonb_build_object('code','REQUEST_CONFLICT');
    END IF;
    SELECT d.* INTO STRICT g FROM torchling_governance.directory_grant d
      WHERE d.id=prior.grant_id AND d.binding_id=t.id;
    replayed := true;
  ELSIF p_operation='revoke' THEN
    SELECT d.* INTO g FROM torchling_governance.directory_grant d
      WHERE d.id=p_target AND d.binding_id=t.id AND d.binding_version=t.binding_version FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','NOT_FOUND'); END IF;
    IF g.version<>p_expected OR g.revoked_at IS NOT NULL THEN
      RETURN jsonb_build_object('code','VERSION_CONFLICT');
    END IF;
    changed := clock_timestamp();
    UPDATE torchling_governance.directory_grant SET revoked_at=changed WHERE id=g.id;
  ELSE
    SELECT s.* INTO h FROM torchling_governance.directory_host_selection s
      WHERE s.id=p_target AND s.binding_id=t.id AND s.binding_version=t.binding_version FOR SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','UNVERIFIED_HOST'); END IF;
    SELECT d.* INTO g FROM torchling_governance.directory_grant d
      WHERE d.binding_id=t.id AND d.root_ref=h.root_ref ORDER BY d.version DESC LIMIT 1 FOR UPDATE;
    changed := clock_timestamp();
    IF NOT torchling_governance.directory_proven(t,h,changed) OR NOT canonical<@h.actions
       OR p_expires<=changed OR p_expires>h.expires_at THEN
      RETURN jsonb_build_object('code','UNVERIFIED_HOST');
    END IF;
    IF coalesce(g.version,0)<>p_expected THEN RETURN jsonb_build_object('code','VERSION_CONFLICT'); END IF;
    IF g.id IS NOT NULL THEN
      IF g.revoked_at IS NULL AND g.expires_at>changed THEN RETURN jsonb_build_object('code','ALREADY_GRANTED'); END IF;
      -- A selection made before withdrawal cannot be used to reopen this root.
      IF h.verified_at<=coalesce(g.revoked_at,g.expires_at) OR EXISTS (
        SELECT 1 FROM torchling_governance.directory_grant used WHERE used.selection_id=h.id
      ) THEN RETURN jsonb_build_object('code','UNVERIFIED_HOST'); END IF;
      IF g.revoked_at IS NULL THEN
        UPDATE torchling_governance.directory_grant SET revoked_at=g.expires_at WHERE id=g.id;
        INSERT INTO torchling_governance.directory_grant_event(grant_id,org,user_id,action)
          VALUES(g.id,t.org,t.user_id,'expired');
      END IF;
    END IF;
    INSERT INTO torchling_governance.directory_grant
      (org,space_id,user_id,bot_id,binding_id,binding_version,selection_id,root_ref,version,
       actions,created_at,expires_at)
      VALUES(t.org,t.space_id,t.user_id,t.bot_id,t.id,t.binding_version,h.id,h.root_ref,p_expected+1,
             canonical,changed,p_expires) RETURNING * INTO g;
  END IF;
  IF NOT replayed THEN
    INSERT INTO torchling_governance.directory_grant_event
      (grant_id,org,user_id,action,request_id,command_digest,recorded_at)
      VALUES (g.id,t.org,t.user_id,p_operation,p_request,fingerprint,changed);
  END IF;
  RETURN jsonb_build_object('grantId',g.id,'version',g.version,'replayed',replayed,
    'result',CASE WHEN p_operation='grant' THEN 'granted' ELSE 'revoked' END);
END;
$$;

-- This predicate only checks T23/T24. It confers no execution or forwarding
-- rights. The trusted caller must intersect it with its locked task's actions.
CREATE OR REPLACE FUNCTION torchling_governance.directory_matches(
  p_org text,p_space text,p_session text,p_bot text,p_device text,p_binding uuid,p_version bigint,
  p_grant uuid,p_grant_version bigint,p_root text,p_action text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  t torchling_governance.bot_device_binding%ROWTYPE;
  h torchling_governance.directory_host_selection%ROWTYPE;
  g torchling_governance.directory_grant%ROWTYPE;
  checked_at timestamptz;
BEGIN
  t := torchling_governance.directory_target(p_org,p_space,p_session,p_binding,p_version,false);
  IF t.id IS NULL OR t.bot_id IS DISTINCT FROM p_bot OR t.device_id IS DISTINCT FROM p_device THEN
    RETURN false;
  END IF;
  SELECT s.* INTO h FROM torchling_governance.directory_host_selection s
    JOIN torchling_governance.directory_grant d ON d.selection_id=s.id
    WHERE d.id=p_grant AND d.binding_id=t.id AND d.version=p_grant_version AND d.root_ref=p_root
    FOR SHARE OF s;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT d.* INTO g FROM torchling_governance.directory_grant d
    WHERE d.id=p_grant AND d.selection_id=h.id AND d.binding_version=t.binding_version
      AND d.revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  checked_at := clock_timestamp();
  RETURN (torchling_governance.directory_proven(t,h,checked_at)
    AND g.created_at<=checked_at AND g.expires_at>checked_at AND g.actions<@h.actions
    AND g.actions ? p_action) IS TRUE;
END;
$$;

REVOKE ALL ON FUNCTION torchling_governance.directory_actions(jsonb),
  torchling_governance.close_directory_grants(),
  torchling_governance.directory_target(text,text,text,uuid,bigint,boolean),
  torchling_governance.directory_proven(torchling_governance.bot_device_binding,
    torchling_governance.directory_host_selection,timestamptz)
  FROM PUBLIC,rakazo_app;
REVOKE ALL ON FUNCTION torchling_governance.directory_list(text,text,text,uuid,bigint),
  torchling_governance.directory_change(text,text,text,uuid,bigint,text,uuid,uuid,bigint,jsonb,timestamptz),
  torchling_governance.directory_matches(text,text,text,text,text,uuid,bigint,uuid,bigint,text,text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.directory_list(text,text,text,uuid,bigint),
  torchling_governance.directory_change(text,text,text,uuid,bigint,text,uuid,uuid,bigint,jsonb,timestamptz),
  torchling_governance.directory_matches(text,text,text,text,text,uuid,bigint,uuid,bigint,text,text)
  TO rakazo_app;
COMMIT;
