CREATE TABLE IF NOT EXISTS torchling_governance.skill_center_role_bindings (
  org text NOT NULL, role_key text NOT NULL, skill text NOT NULL, version text NOT NULL,
  mode text NOT NULL CHECK(mode IN ('required','recommended')),
  PRIMARY KEY (org,role_key,skill),
  FOREIGN KEY(org,skill,version) REFERENCES torchling_governance.skill_center_versions(org,skill,version)
);
CREATE TABLE IF NOT EXISTS torchling_governance.skill_center_role_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org text NOT NULL, role_key text NOT NULL, skill text NOT NULL, version text NOT NULL,
  uid text NOT NULL, bot text, run text, task text,
  event text NOT NULL CHECK(event IN ('required','recommended','unbound','loaded','blocked','skipped','read','missing_file')), reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(org,skill,version) REFERENCES torchling_governance.skill_center_versions(org,skill,version)
);
DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='torchling_governance.skill_center_role_bindings'::regclass AND pg_get_constraintdef(oid) LIKE '%discoverable%') THEN
    ALTER TABLE torchling_governance.skill_center_role_bindings DROP CONSTRAINT skill_center_role_bindings_mode_check,
      ADD CONSTRAINT skill_center_role_bindings_mode_check CHECK(mode IN ('required','recommended','discoverable'));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='torchling_governance.skill_center_role_events'::regclass AND pg_get_constraintdef(oid) LIKE '%discovered%') THEN
    ALTER TABLE torchling_governance.skill_center_role_events DROP CONSTRAINT skill_center_role_events_event_check,
      ADD CONSTRAINT skill_center_role_events_event_check CHECK(event IN ('required','recommended','discoverable','unbound','loaded','blocked','skipped','read','missing_file','discovered'));
  END IF;
END;
$constraints$;
CREATE INDEX IF NOT EXISTS skill_center_role_history ON torchling_governance.skill_center_role_events(org,role_key,skill,seq DESC);
CREATE INDEX IF NOT EXISTS skill_center_bot_history ON torchling_governance.skill_center_role_events(org,uid,bot,seq DESC);
-- Install fallback role lookups only on sites without the private appointment migration.
DO $install$ BEGIN
IF to_regprocedure('torchling_governance.private_roles_for(text,text,text,text)') IS NULL THEN
CREATE OR REPLACE FUNCTION torchling_governance.skill_center_role_catalog(orgid text)
RETURNS TABLE(id text,name text) LANGUAGE sql STABLE AS $$
 SELECT 'personal-main'::text,'私人主助手'::text
 UNION ALL
 SELECT 'position/'||v.id::text,v.name||' · 第 '||v.revision::text||' 版'
 FROM torchling_governance.position_versions v JOIN torchling_governance.principals p ON p.principal_id=v.owner_id
 JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id
 WHERE o.platform_organization_id=orgid
$$;
CREATE OR REPLACE FUNCTION torchling_governance.skill_center_bot_roles(orgid text,uid text,spaceid text,botid text)
RETURNS TABLE(id text) LANGUAGE sql STABLE AS $$
 WITH visible AS (
 SELECT b.id FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId"
 JOIN public."user" u ON u.id=uid AND u."deactivatedAt" IS NULL
 JOIN torchling_governance.visible_workspaces(orgid,uid) w ON w.id=s.id
 WHERE b.id=botid AND s.id=spaceid AND s."organizationId"=orgid AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL
 )
 SELECT 'personal-main'::text FROM visible b JOIN torchling_governance.personal_workspaces h ON h.main_bot=b.id
 WHERE h.org=orgid AND h.uid=$2 AND h.space=spaceid
 UNION ALL
 SELECT 'position/'||v.id::text FROM visible b JOIN torchling_governance.principals p ON p.bot_id=b.id
 JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id AND o.platform_organization_id=orgid
 JOIN torchling_governance.public_roster r ON r.principal_id=p.principal_id
 JOIN torchling_governance.position_versions v ON v.id=r.position_id
 WHERE p.kind='public_ai' AND p.platform='rakazo' AND p.status='active'
$$;
END IF;
END $install$;
