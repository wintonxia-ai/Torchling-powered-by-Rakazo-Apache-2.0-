-- A06/T23. Isolated database only, after company-workspaces.sql and torchling-work.sql.
BEGIN;
SET LOCAL lock_timeout='2s';

-- Keep the original UserDevice key (text). Its login or pairing can disappear
-- without rewriting this history. A proof_ref identifies the original pairing,
-- never a device credential or proof of an Orca process.
CREATE TABLE IF NOT EXISTS torchling_governance.bot_device_binding (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL REFERENCES torchling_governance.company_workspaces(org),
  space_id text NOT NULL,
  user_id text NOT NULL,
  bot_id text NOT NULL,
  device_id text NOT NULL,
  binding_version bigint NOT NULL CHECK (binding_version BETWEEN 1 AND 9007199254740991),
  starts_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ends_at timestamptz CHECK (ends_at >= starts_at),
  proof_ref text NOT NULL CHECK (proof_ref <> ''),
  instance_key text CHECK (btrim(instance_key) <> ''),
  orca_bot_key text CHECK (btrim(orca_bot_key) <> ''),
  UNIQUE(bot_id,binding_version),
  UNIQUE(org,space_id,user_id,bot_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS device_one_open_per_bot
  ON torchling_governance.bot_device_binding(bot_id) WHERE ends_at IS NULL;
CREATE INDEX IF NOT EXISTS device_binding_by_device
  ON torchling_governance.bot_device_binding(device_id);

-- An append-only confirmation is consumed by the matching replacement event.
-- Unbind advances the version even with no open binding, preventing ABA.
CREATE TABLE IF NOT EXISTS torchling_governance.device_binding_events (
  org text NOT NULL, space_id text NOT NULL, user_id text NOT NULL, bot_id text NOT NULL,
  request_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('bind','prepare-replace','replace','unbind')),
  version bigint NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991),
  old_id uuid, new_id uuid,
  device_id text, confirmation_id uuid,
  session_digest bytea NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org,user_id,request_id,action),
  FOREIGN KEY (org,space_id,user_id,bot_id,old_id)
    REFERENCES torchling_governance.bot_device_binding(org,space_id,user_id,bot_id,id),
  FOREIGN KEY (org,space_id,user_id,bot_id,new_id)
    REFERENCES torchling_governance.bot_device_binding(org,space_id,user_id,bot_id,id),
  CHECK ((old_id IS NULL)=(action='bind')),
  CHECK ((new_id IS NOT NULL)=(action IN ('bind','replace'))),
  CHECK ((device_id IS NULL)=(action='unbind')),
  CHECK ((confirmation_id IS NOT NULL)=(action IN ('prepare-replace','replace'))),
  CHECK (old_id <> new_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS device_binding_version_event
  ON torchling_governance.device_binding_events(bot_id,version) WHERE action <> 'prepare-replace';
CREATE UNIQUE INDEX IF NOT EXISTS device_binding_first_request
  ON torchling_governance.device_binding_events(org,user_id,request_id) WHERE action <> 'replace';
CREATE UNIQUE INDEX IF NOT EXISTS device_binding_confirmation
  ON torchling_governance.device_binding_events(confirmation_id,action) WHERE confirmation_id IS NOT NULL;
CREATE OR REPLACE TRIGGER immutable_device_event BEFORE UPDATE OR DELETE OR TRUNCATE
  ON torchling_governance.device_binding_events FOR EACH STATEMENT
  EXECUTE FUNCTION torchling_governance.reject_event_change();

-- Only the functions below can touch the tables. No direct app role access,
-- including to session digests, proof references or future runtime mappings.
ALTER TABLE torchling_governance.bot_device_binding ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.device_binding_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.bot_device_binding,torchling_governance.device_binding_events
  FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.device_space(p_org text,p_space text,p_session text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := nullif(current_setting('app.user_id',true),'');
  title text;
BEGIN
  IF caller IS NULL OR p_space IS DISTINCT FROM nullif(current_setting('app.space_id',true),'')
      OR p_space IS NULL THEN RETURN NULL; END IF;
  SELECT h.space_name INTO title FROM torchling_governance.work_people(p_org,p_space,caller) h
    WHERE h.id=caller AND (
      EXISTS (SELECT 1 FROM torchling_governance.personal_workspaces p
        WHERE p.org=p_org AND p.space=p_space AND p.uid=caller)
      OR EXISTS (SELECT 1 FROM torchling_governance.ai_organizations a
        WHERE a.org=p_org AND a.space_id=p_space AND a.owner_id=caller));
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.session s WHERE s.id=p_session AND s."userId"=caller
    AND s."expiresAt" > timezone('UTC',clock_timestamp()) FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN title;
END;
$$;

CREATE OR REPLACE FUNCTION torchling_governance.device_bots(p_org text,p_space text)
RETURNS TABLE(id text,name text) LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
  SELECT b.id,b.name FROM public.bots b
  WHERE b."spaceId"=p_space AND b."userId"=nullif(current_setting('app.user_id',true),'')
    AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL
    AND torchling_governance.bot_access_workspace(p_org,b."userId",b.id,p_space)=p_space
    AND NOT EXISTS (SELECT 1 FROM torchling_governance.representative_posts r WHERE r.bot=b.id)
    AND NOT EXISTS (SELECT 1 FROM torchling_governance.public_bot_resource_spaces r WHERE r.bot=b.id)
    AND NOT EXISTS (SELECT 1 FROM torchling_governance.principals p
      WHERE p.bot_id=b.id AND p.platform='rakazo' AND p.kind='public_ai')
$$;

-- The desktop can be signed in under a different live session of this account.
-- A pre-session legacy registration, phone or ended login cannot be selected.
CREATE OR REPLACE FUNCTION torchling_governance.device_computers(p_device text)
RETURNS TABLE(id text,name text,platform text,proof_ref text) LANGUAGE sql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
  SELECT d.id,d.name,d.platform,'user_devices/'||d.id||'/'||extract(epoch FROM d."createdAt")::text
  FROM public.user_devices d JOIN public.session s ON s.id=d."sessionId" AND s."userId"=d."userId"
  WHERE d."userId"=nullif(current_setting('app.user_id',true),'') AND (p_device IS NULL OR d.id=p_device)
    AND d.kind='computer' AND d.platform IN ('win32','linux','darwin') AND d."revokedAt" IS NULL
    AND s."expiresAt" > timezone('UTC',clock_timestamp())
  ORDER BY d.id FOR SHARE OF d,s
$$;

CREATE OR REPLACE FUNCTION torchling_governance.device_list(p_org text,p_space text,p_session text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  caller text := nullif(current_setting('app.user_id',true),'');
  title text := torchling_governance.device_space(p_org,p_space,p_session);
BEGIN
  IF title IS NULL THEN RETURN NULL; END IF;
  RETURN (
    WITH computers AS MATERIALIZED (SELECT * FROM torchling_governance.device_computers(NULL))
    SELECT jsonb_build_object(
      'space',jsonb_build_object('id',p_space,'name',title),
      'devices',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'deviceId',d.id,'name',d.name,'platform',d.platform) ORDER BY d.name,d.id) FROM computers d),'[]'),
      'bots',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'botId',b.id,'name',b.name,'version',coalesce(e.version,0),
        'binding',CASE WHEN t.id IS NOT NULL THEN jsonb_build_object('bindingId',t.id,
          'deviceId',t.device_id,'startsAt',t.starts_at,
          'state',CASE WHEN d.id IS NULL OR t.starts_at>clock_timestamp() THEN 'unavailable' ELSE 'bound' END)
        END) ORDER BY b.name,b.id)
        FROM torchling_governance.device_bots(p_org,p_space) b
        LEFT JOIN LATERAL (SELECT a.version,a.new_id FROM torchling_governance.device_binding_events a
          WHERE a.bot_id=b.id AND a.action<>'prepare-replace' AND a.org=p_org AND a.space_id=p_space
            AND a.user_id=caller ORDER BY a.version DESC LIMIT 1) e ON true
        LEFT JOIN torchling_governance.bot_device_binding t ON t.id=e.new_id AND t.ends_at IS NULL
        LEFT JOIN computers d ON d.id=t.device_id AND d.proof_ref=t.proof_ref),'[]'))
  );
END;
$$;

CREATE OR REPLACE FUNCTION torchling_governance.device_change(
  p_org text,p_space text,p_session text,p_bot text,p_action text,p_request uuid,
  p_expected bigint,p_device text,p_confirmation uuid,p_confirm boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
SET lock_timeout='2s' AS $$
DECLARE
  caller text := nullif(current_setting('app.user_id',true),'');
  fingerprint bytea := sha256(convert_to(p_session,'UTF8'));
  prior torchling_governance.device_binding_events%ROWTYPE;
  current_binding torchling_governance.bot_device_binding%ROWTYPE;
  latest bigint;
  new_binding uuid;
  proof text;
  changed_at timestamptz;
  preview boolean := p_action='prepare-replace';
  confirmation uuid := p_confirmation;
  replayed boolean := false;
BEGIN
  IF torchling_governance.device_space(p_org,p_space,p_session) IS NULL THEN RETURN NULL; END IF;
  IF p_action IS NULL OR p_action NOT IN ('bind','prepare-replace','replace','unbind')
      OR p_expected IS NULL OR p_expected<0 OR p_request IS NULL
      OR (p_device IS NULL)<>(p_action='unbind')
      OR (p_confirmation IS NOT NULL)<>(p_action='replace')
      OR p_confirm IS DISTINCT FROM (p_action='replace') THEN
    RETURN jsonb_build_object('code','INVALID_INPUT');
  END IF;

  -- Serialize even the first binding. Subsequent statements at READ COMMITTED
  -- see the version committed by the preceding writer after this lock wait.
  PERFORM 1 FROM public.bots b WHERE b.id=p_bot AND b."spaceId"=p_space
    AND b."userId"=caller AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM torchling_governance.device_bots(p_org,p_space) b
                               WHERE b.id=p_bot) THEN
    RETURN jsonb_build_object('code','NOT_FOUND');
  END IF;

  SELECT e.* INTO prior FROM torchling_governance.device_binding_events e
    WHERE e.org=p_org AND e.user_id=caller AND e.request_id=p_request
    ORDER BY (e.action=p_action) DESC LIMIT 1;
  IF FOUND THEN
    IF prior.space_id<>p_space OR prior.bot_id<>p_bot OR prior.device_id IS DISTINCT FROM p_device
       OR prior.version<>p_expected+(CASE WHEN prior.action='prepare-replace' THEN 0 ELSE 1 END)
       OR prior.session_digest<>fingerprint THEN
      RETURN jsonb_build_object('code','REQUEST_CONFLICT');
    END IF;
    IF prior.action=p_action THEN
      IF p_action='replace' AND prior.confirmation_id<>p_confirmation THEN
        RETURN jsonb_build_object('code','CONFIRMATION_INVALID');
      END IF;
      replayed := true;
      latest := prior.version;
      new_binding := prior.new_id;
      confirmation := prior.confirmation_id;
      changed_at := prior.recorded_at;
    ELSIF p_action<>'replace' OR prior.action<>'prepare-replace' THEN
      RETURN jsonb_build_object('code','REQUEST_CONFLICT');
    END IF;
  END IF;

  IF NOT replayed THEN
    SELECT e.version INTO latest FROM torchling_governance.device_binding_events e
      WHERE e.bot_id=p_bot AND e.action<>'prepare-replace' ORDER BY e.version DESC LIMIT 1;
    latest := coalesce(latest,0);
    IF latest<>p_expected THEN RETURN jsonb_build_object('code','VERSION_CONFLICT'); END IF;
    SELECT t.* INTO current_binding FROM torchling_governance.bot_device_binding t
      WHERE t.bot_id=p_bot AND t.ends_at IS NULL FOR UPDATE;
    IF FOUND THEN
      IF current_binding.org<>p_org OR current_binding.space_id<>p_space
        OR current_binding.user_id<>caller OR current_binding.binding_version<>latest THEN RETURN NULL; END IF;
      IF p_action='bind' THEN RETURN jsonb_build_object('code','ALREADY_BOUND'); END IF;
      IF current_binding.device_id=p_device THEN RETURN jsonb_build_object('code','SAME_DEVICE'); END IF;
    ELSIF p_action<>'bind' THEN
      RETURN jsonb_build_object('code','NOT_BOUND');
    END IF;

    IF p_device IS NOT NULL THEN
      SELECT d.proof_ref INTO proof FROM torchling_governance.device_computers(p_device) d;
      IF NOT FOUND THEN RETURN jsonb_build_object('code','NOT_FOUND'); END IF;
    END IF;
    changed_at := clock_timestamp();
    IF p_action='replace' AND (prior.action IS DISTINCT FROM 'prepare-replace'
       OR prior.confirmation_id IS DISTINCT FROM p_confirmation
       OR prior.old_id IS DISTINCT FROM current_binding.id
       OR changed_at>=prior.recorded_at+interval '5 minutes') THEN
      RETURN jsonb_build_object('code','CONFIRMATION_INVALID');
    END IF;
    IF preview THEN
      confirmation := gen_random_uuid();
    ELSE
      latest := latest+1;
      -- Ending this exact row invalidates every ticket anchored to (id,version).
      -- Neither native device sessions nor the Bot's existing work are moved.
      IF current_binding.id IS NOT NULL THEN
        UPDATE torchling_governance.bot_device_binding SET ends_at=changed_at
          WHERE id=current_binding.id AND ends_at IS NULL;
      END IF;
      IF p_device IS NOT NULL THEN
        INSERT INTO torchling_governance.bot_device_binding
          (org,space_id,user_id,bot_id,device_id,binding_version,starts_at,proof_ref)
          VALUES (p_org,p_space,caller,p_bot,p_device,latest,changed_at,proof) RETURNING id INTO new_binding;
      END IF;
    END IF;
    INSERT INTO torchling_governance.device_binding_events
      (org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,
       confirmation_id,session_digest,recorded_at)
      VALUES (p_org,p_space,caller,p_bot,p_request,p_action,latest,current_binding.id,new_binding,
              p_device,confirmation,fingerprint,changed_at);
  END IF;
  IF preview THEN
    RETURN jsonb_build_object('confirmationId',confirmation,'expiresAt',changed_at+interval '5 minutes',
                              'replayed',replayed);
  END IF;
  RETURN jsonb_build_object('botId',p_bot,'version',latest,'bindingId',new_binding,'replayed',replayed,
    'result',CASE p_action WHEN 'bind' THEN 'bound' WHEN 'replace' THEN 'replaced' ELSE 'unbound' END);
END;
$$;

-- Backend preflight only. The assignment pins the original binding, never
-- resolve a replacement by Bot id alone. Lock T23 after T14, T25 and T17.
CREATE OR REPLACE FUNCTION torchling_governance.device_current_binding(
  p_org text,p_space text,p_session text,p_bot text,p_device text,p_binding uuid,p_version bigint
) RETURNS TABLE(instance_key text,orca_bot_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
BEGIN
  IF p_device IS NULL OR torchling_governance.device_space(p_org,p_space,p_session) IS NULL
    THEN RETURN; END IF;
  RETURN QUERY SELECT t.instance_key,t.orca_bot_key
    FROM torchling_governance.bot_device_binding t
    JOIN torchling_governance.device_bots(p_org,p_space) b ON b.id=t.bot_id
    JOIN torchling_governance.device_computers(p_device) d ON d.id=t.device_id AND d.proof_ref=t.proof_ref
    WHERE t.id=p_binding AND t.binding_version=p_version AND t.bot_id=p_bot AND t.device_id=p_device
      AND t.org=p_org AND t.space_id=p_space AND t.user_id=nullif(current_setting('app.user_id',true),'')
      AND t.starts_at<=clock_timestamp() AND t.ends_at IS NULL FOR SHARE OF t;
END;
$$;

REVOKE ALL ON FUNCTION torchling_governance.device_space(text,text,text),
  torchling_governance.device_bots(text,text),torchling_governance.device_computers(text)
  FROM PUBLIC,rakazo_app;
REVOKE ALL ON FUNCTION torchling_governance.device_list(text,text,text),
  torchling_governance.device_current_binding(text,text,text,text,text,uuid,bigint),
  torchling_governance.device_change(text,text,text,text,text,uuid,bigint,text,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.device_list(text,text,text),
  torchling_governance.device_current_binding(text,text,text,text,text,uuid,bigint),
  torchling_governance.device_change(text,text,text,text,text,uuid,bigint,text,uuid,boolean) TO rakazo_app;
COMMIT;
