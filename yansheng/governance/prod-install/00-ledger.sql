-- Separate from public (the migration CLI grants public.* to the runtime)
-- and from the 117 application-facing a_* tables. Bootstrap in one transaction.
CREATE SCHEMA torchling_install AUTHORIZATION tlowner;
REVOKE ALL ON SCHEMA torchling_install FROM PUBLIC, rakazo_app;
CREATE TABLE torchling_install.migrations (
  step integer PRIMARY KEY CHECK (step > 377),
  path text NOT NULL,
  role_name name NOT NULL CHECK (role_name IN ('tlowner','tl_stage_a_migrator','DBA')),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  plan_sha256 text NOT NULL CHECK (plan_sha256 ~ '^[a-f0-9]{64}$'),
  installed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON torchling_install.migrations FROM PUBLIC, rakazo_app;
ALTER TABLE torchling_install.migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_install.migrations FORCE ROW LEVEL SECURITY;
CREATE POLICY ledger_read ON torchling_install.migrations FOR SELECT TO tlowner USING (true);
CREATE POLICY ledger_append ON torchling_install.migrations FOR INSERT TO tlowner WITH CHECK (true);

-- Match the pinned graphile-worker 0.18.0 installSchema bootstrap. Without
-- the empty metadata table the first probe generates a handled PG error.
-- Never insert migration IDs here. The native Graphile migrator runs all 20 versions.
CREATE SCHEMA graphile_worker AUTHORIZATION tlowner;
CREATE TABLE graphile_worker.migrations (
  id integer PRIMARY KEY,
  ts timestamptz NOT NULL DEFAULT now(),
  breaking boolean NOT NULL DEFAULT false
);
