BEGIN;
ALTER TABLE torchling_governance.enterprise_standard_versions
  ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '企业规范' CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT '全企业私人和公共 Bot' CHECK (length(btrim(scope)) BETWEEN 1 AND 500),
  ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true;
GRANT SELECT(org,revision,version,title,scope,content,published_by,publisher,published_at,enabled),
  INSERT(org,revision,version,title,scope,content,published_by,publisher),
  UPDATE(enabled) ON torchling_governance.enterprise_standard_versions TO rakazo_app;
COMMIT;
