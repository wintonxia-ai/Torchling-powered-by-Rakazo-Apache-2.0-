-- Online supplement. Never append to or rewrite the frozen installation ledger.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog, torchling_governance, pg_temp;
DO $guard$
BEGIN
  IF current_user <> 'tlowner' OR session_user <> current_user OR pg_is_in_recovery()
    OR current_setting('server_version_num')::int / 10000 <> 15
    OR NOT pg_try_advisory_xact_lock(195326,681)
    OR NOT EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND datdba=current_user::regrole)
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('tlowner','rakazo_app','rakazo_stage_a_billing')
        AND NOT (rolsuper OR rolbypassrls OR rolcreaterole)) <> 3
    OR NOT EXISTS (SELECT FROM torchling_install.migrations
        HAVING min(step)=378 AND max(step) IN (526,530) AND count(*)=max(step)-377
          AND count(DISTINCT step)=count(*) AND count(DISTINCT plan_sha256)=1
          AND bool_or(step=526 AND sha256='103d68f301ebd6cd5ea87500d2506adbf5baa2ef4eb18ceab045538da301b49d')
          AND (max(step)=526 OR bool_or(step=530 AND sha256='5c479079f6122e1ee40f782c6b1694cacbfaa0110048ef84a451b4b916add2fe')))
    THEN RAISE EXCEPTION 'Expected owner and complete 526/530 installation'; END IF;
END $guard$;

-- One deployment-wide cutover. Budget edits and repeat installations cannot
-- move the boundary or bring pre-cutover placeholders into the live ledger.
CREATE TABLE IF NOT EXISTS torchling_governance.spend_enforcement (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enforcement_started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE spend_enforcement ENABLE ROW LEVEL SECURITY;
ALTER TABLE spend_enforcement FORCE ROW LEVEL SECURITY;
REVOKE ALL ON spend_enforcement FROM PUBLIC, rakazo_app, rakazo_stage_a_billing;
DO $watermark$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_class WHERE oid='spend_enforcement'::regclass AND relkind='r'
        AND relowner=current_user::regrole AND relnamespace='torchling_governance'::regnamespace)
  THEN RAISE EXCEPTION 'Unexpected cutover table'; END IF;
  IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid='spend_enforcement'::regclass AND polname='install_once') THEN
    CREATE POLICY install_once ON spend_enforcement FOR INSERT TO tlowner WITH CHECK (singleton);
  END IF;
  IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid='spend_enforcement'::regclass AND polname='runtime_read') THEN
    CREATE POLICY runtime_read ON spend_enforcement FOR SELECT TO rakazo_app USING (public.app_rls_bypass());
  END IF;
  IF (SELECT count(*) FROM pg_policy WHERE polrelid='spend_enforcement'::regclass) <> 2
  THEN RAISE EXCEPTION 'Unexpected cutover policies'; END IF;
END $watermark$;
INSERT INTO spend_enforcement(singleton) VALUES (true) ON CONFLICT DO NOTHING;
GRANT SELECT ON spend_enforcement TO rakazo_app;

CREATE TABLE IF NOT EXISTS torchling_governance.org_monthly_budgets (
  org_id text PRIMARY KEY CHECK (org_id <> ''),
  month_cap_cny numeric(14,6) CHECK (month_cap_cny >= 0 AND month_cap_cny < 'Infinity'),
  allow_premium_video boolean NOT NULL DEFAULT false,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (NOT allow_premium_video OR nullif(updated_by,'') IS NOT NULL)
);
-- Financial history survives deletion of a run, effect, account or organization.
CREATE TABLE IF NOT EXISTS torchling_governance.org_spend_reservations (
  org_id text NOT NULL CHECK (org_id <> ''),
  call_id text NOT NULL CHECK (call_id <> ''),
  billing_month text NOT NULL CHECK (billing_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  estimated_cny numeric(14,6) NOT NULL CHECK (estimated_cny >= 0 AND estimated_cny < 'Infinity'),
  settled_cny numeric(14,6) CHECK (settled_cny >= 0 AND settled_cny < 'Infinity'),
  state text NOT NULL CHECK (state IN ('reserved','settled','released','reconciling')),
  kind text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,call_id),
  CHECK ((state='settled') = (settled_cny IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS org_spend_month ON org_spend_reservations(org_id,billing_month);
CREATE TABLE IF NOT EXISTS torchling_governance.cloud_gui_task_usage (
  org_id text NOT NULL, root_task_id text NOT NULL,
  screenshots_used int NOT NULL DEFAULT 0,
  actions_used int NOT NULL DEFAULT 0,
  max_screenshots int NOT NULL DEFAULT 30,
  max_actions int NOT NULL DEFAULT 60,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,root_task_id),
  CHECK (screenshots_used BETWEEN 0 AND max_screenshots AND actions_used BETWEEN 0 AND max_actions)
);
DO $access$
DECLARE t text; actual text[];
BEGIN
  FOREACH t IN ARRAY ARRAY['org_monthly_budgets','org_spend_reservations','cloud_gui_task_usage'] LOOP
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid=t::regclass AND relkind='r'
      AND relowner=current_user::regrole AND relnamespace='torchling_governance'::regnamespace)
    THEN RAISE EXCEPTION 'Unexpected relation %', t; END IF;
    SELECT array_agg(attname::text ORDER BY attnum) INTO actual FROM pg_attribute
      WHERE attrelid=t::regclass AND attnum>0 AND NOT attisdropped;
    IF actual <> (CASE t
      WHEN 'org_monthly_budgets' THEN ARRAY['org_id','month_cap_cny','allow_premium_video','updated_by','updated_at']
      WHEN 'org_spend_reservations' THEN ARRAY['org_id','call_id','billing_month','estimated_cny','settled_cny','state','kind','created_at','updated_at']
      ELSE ARRAY['org_id','root_task_id','screenshots_used','actions_used','max_screenshots','max_actions','updated_at'] END)
    THEN RAISE EXCEPTION 'Unexpected structure %',t; END IF;
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC',t);
    IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid=t::regclass AND polname='runtime_scope') THEN
      EXECUTE format('CREATE POLICY runtime_scope ON %I FOR ALL TO rakazo_app USING (public.app_rls_bypass()%s)',t,
        CASE WHEN t='cloud_gui_task_usage' THEN ' OR torchling_governance.pi_member(org_id,current_setting(''app.user_id'',true))' ELSE '' END);
    END IF;
    IF t<>'cloud_gui_task_usage' AND NOT EXISTS (
      SELECT FROM pg_policy WHERE polrelid=t::regclass AND polname='billing_scope') THEN
      EXECUTE format('CREATE POLICY billing_scope ON %I FOR ALL TO rakazo_stage_a_billing USING
        (org_id=nullif(current_setting(''app.org_id'',true),'''') AND current_setting(''app.rls_bypass'',true)=''off'')',t);
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid='org_monthly_budgets'::regclass AND polname='budget_admin') THEN
    CREATE POLICY budget_admin ON org_monthly_budgets FOR ALL TO rakazo_app
      USING (torchling_governance.pi_member(org_id,current_setting('app.user_id',true),true))
      WITH CHECK (updated_by=current_setting('app.user_id',true)
        AND torchling_governance.pi_member(org_id,updated_by,true));
  END IF;
  IF (SELECT count(*) FROM pg_policy WHERE polrelid IN
    ('org_monthly_budgets'::regclass,'org_spend_reservations'::regclass,'cloud_gui_task_usage'::regclass)) <> 6
  THEN RAISE EXCEPTION 'Unexpected budget policies'; END IF;
END $access$;
-- Pre-22 installations do not yet expose the schema to the scoped billing login.
GRANT USAGE ON SCHEMA torchling_governance TO rakazo_stage_a_billing;
GRANT SELECT ON org_monthly_budgets TO rakazo_app,rakazo_stage_a_billing;
GRANT INSERT,UPDATE(month_cap_cny,allow_premium_video,updated_by,updated_at) ON org_monthly_budgets TO rakazo_app;
GRANT SELECT,INSERT,UPDATE(state,settled_cny,updated_at) ON org_spend_reservations TO rakazo_app,rakazo_stage_a_billing;
-- The conditional UPSERT also lowers both limits. Identity columns stay immutable.
-- Aggregate/report only WHERE root_task_id NOT LIKE '@gui-exec:%' (zero-use execution receipts).
GRANT SELECT,INSERT,UPDATE(screenshots_used,actions_used,max_screenshots,max_actions,updated_at)
 ON cloud_gui_task_usage TO rakazo_app;
COMMIT;
