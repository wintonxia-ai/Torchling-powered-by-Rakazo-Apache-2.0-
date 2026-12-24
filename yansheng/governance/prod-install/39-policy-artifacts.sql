BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='4s';

ALTER TABLE torchling_governance.enterprise_standard_versions
 ADD COLUMN IF NOT EXISTS origin text,
 ADD COLUMN IF NOT EXISTS compiled_digest text,
 ADD COLUMN IF NOT EXISTS compiled_digest_sha256 text,
 ADD COLUMN IF NOT EXISTS compiled_rules jsonb,
 ADD COLUMN IF NOT EXISTS rules_schema_version text;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conname='published_policy_complete' AND conrelid='torchling_governance.enterprise_standard_versions'::regclass) THEN
 ALTER TABLE torchling_governance.enterprise_standard_versions ADD CONSTRAINT published_policy_complete CHECK (
 num_nonnulls(origin, compiled_digest, compiled_digest_sha256, compiled_rules, rules_schema_version)=0 OR
 (num_nonnulls(origin, compiled_digest, compiled_digest_sha256, compiled_rules, rules_schema_version)=5 AND origin IN ('system_baseline','enterprise_custom')
 AND position(chr(13) in content)=0 AND position(chr(13) in compiled_digest)=0
 AND length(replace(compiled_digest,chr(10),'')) BETWEEN 1 AND CASE WHEN origin='system_baseline' THEN 300 ELSE 560 END
 AND compiled_digest_sha256=encode(sha256(convert_to(compiled_digest,'UTF8')),'hex')
 AND rules_schema_version='policy-rules.v1' AND jsonb_typeof(compiled_rules)='object'
 AND (compiled_rules->>'schemaVersion') IS NOT DISTINCT FROM rules_schema_version
 AND (compiled_rules->>'origin') IS NOT DISTINCT FROM origin
 AND jsonb_typeof(compiled_rules->'batchThreshold') IS NOT DISTINCT FROM 'number'
 AND (compiled_rules->>'batchThreshold') ~ '^[1-5]$'
 AND jsonb_typeof(compiled_rules->'largeBytesThreshold') IS NOT DISTINCT FROM 'number'
 AND (compiled_rules->>'largeBytesThreshold') ~ '^[1-9][0-9]{0,7}$'
 AND (compiled_rules->>'largeBytesThreshold')::numeric <= 10485760
 AND CASE WHEN origin='system_baseline' THEN
 encode(sha256(convert_to(content,'UTF8')),'hex')='15a0b3b388223b286304006158727b3e32a6037edda0ae24ac3cbbd7c3dc459d'
 AND compiled_digest_sha256='20f20926cd04c7b57a42095a38038abd8f93d2746e9d932eda7bedd18689e10a' AND compiled_rules=$r${"schemaVersion":"policy-rules.v1","origin":"system_baseline","baselineId":"torchling-baseline-v1","approvalFloor":"auto_review","batchThreshold":5,"largeBytesThreshold":10485760,"blockExternalShare":true,"allowedExternalDomains":[],"mandatoryActions":["external_send","public_publish","destructive_delete","bulk_mutation","permission_change","financial_commit","credential_access","host_system_exec"],"mandatoryBuiltinTools":["send_email","delete_email","claim_email_address","respond_agent_connection","set_child_instructions","set_child_bot_model","archive_bot","skill_delete","remove_mcp_server","secret_request","forget_secret","forget_memory","delete_shared_memory","create_space","user_computer_shell","user_computer_act","cloud_agent_launch","paid_request"],"deniedActions":["policy_self_modify","cross_tenant_or_ungranted_space_read","secret_plaintext_egress","untrusted_source_mutation"],"hardGuards":{"allowRelaxationByLowerLayers":false,"requireDryRunPreviewForMandatory":true,"taintStrictMode":"ask_on_mutation","disableMetaCreationWhenTainted":true,"stripPersonalMemoryInGroup":true,"redactSecretsOnOutput":true,"maxSpawnDepth":1,"consecutiveFailureStop":3,"unattendedApprovalTtlSeconds":1800},"platformLockedKeys":["deniedActions.policy_self_modify","deniedActions.cross_tenant_or_ungranted_space_read","deniedActions.secret_plaintext_egress","hardGuards.allowRelaxationByLowerLayers","hardGuards.stripPersonalMemoryInGroup"]}$r$::jsonb
 ELSE (compiled_rules->>'sourceSha256') IS NOT DISTINCT FROM encode(sha256(convert_to(content,'UTF8')),'hex') END)
 ) NOT VALID;
 END IF;
END $$;
ALTER TABLE torchling_governance.enterprise_standard_versions VALIDATE CONSTRAINT published_policy_complete;
ALTER TABLE torchling_governance.enterprise_standard_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.enterprise_standard_versions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.enterprise_standard_versions FROM PUBLIC;

-- Restrict the old permissive legacy policy. Existing evolution policies additionally require a decision.
DROP POLICY IF EXISTS policy_tenant ON torchling_governance.enterprise_standard_versions;
CREATE POLICY policy_tenant ON torchling_governance.enterprise_standard_versions AS RESTRICTIVE TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member'))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin')) AND (origin IS DISTINCT FROM 'system_baseline' OR revision=1));

DROP POLICY IF EXISTS policy_author ON torchling_governance.enterprise_standard_versions;
CREATE POLICY policy_author ON torchling_governance.enterprise_standard_versions AS RESTRICTIVE FOR INSERT TO rakazo_app, rakazo_stage_a_evolution WITH CHECK (published_by=nullif(current_setting('app.user_id',true),''));

GRANT SELECT(origin, compiled_digest, compiled_digest_sha256, compiled_rules, rules_schema_version),INSERT(origin, compiled_digest, compiled_digest_sha256, compiled_rules, rules_schema_version) ON torchling_governance.enterprise_standard_versions TO rakazo_app;
GRANT INSERT(origin, compiled_digest, compiled_digest_sha256, compiled_rules, rules_schema_version) ON torchling_governance.enterprise_standard_versions TO rakazo_stage_a_evolution;
CREATE OR REPLACE VIEW torchling_governance.policy_current_v1 WITH (security_invoker=true, security_barrier=true) AS
 SELECT DISTINCT ON (org) org, revision, version, enabled, content, origin, compiled_digest, compiled_digest_sha256, compiled_rules, rules_schema_version
 FROM torchling_governance.enterprise_standard_versions ORDER BY org, revision DESC;
REVOKE ALL ON torchling_governance.policy_current_v1 FROM PUBLIC;
GRANT SELECT ON torchling_governance.policy_current_v1 TO rakazo_app, rakazo_stage_a_evolution;

CREATE TABLE IF NOT EXISTS torchling_governance.policy_subject_artifacts (
 org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
 space_id text NOT NULL, subject_kind text NOT NULL CHECK(subject_kind IN ('charter','bot_specs')),
 subject_id text NOT NULL, revision integer NOT NULL CHECK(revision>0),
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 compiled_digest text NOT NULL CHECK(length(compiled_digest) BETWEEN 1 AND CASE WHEN subject_kind='charter' THEN 60 ELSE 560 END),
 compiled_digest_sha256 text NOT NULL CHECK(compiled_digest_sha256=encode(sha256(convert_to(compiled_digest,'UTF8')),'hex')),
 compiled_rules jsonb NOT NULL CHECK(jsonb_typeof(compiled_rules)='object'),
 PRIMARY KEY(org,space_id,subject_kind,subject_id,revision)
);
ALTER TABLE torchling_governance.policy_subject_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.policy_subject_artifacts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.policy_subject_artifacts FROM PUBLIC;

DROP POLICY IF EXISTS subject_reader ON torchling_governance.policy_subject_artifacts;
CREATE POLICY subject_reader ON torchling_governance.policy_subject_artifacts FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (subject_kind='charter' AND current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')) AND space_id=nullif(current_setting('app.space_id',true),'') AND EXISTS (SELECT FROM public.space_members m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."spaceId"=nullif(current_setting('app.space_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'')));

GRANT SELECT(org,space_id,subject_kind,subject_id,revision,source_sha256,compiled_digest,compiled_digest_sha256,compiled_rules)
 ON torchling_governance.policy_subject_artifacts TO rakazo_app, rakazo_stage_a_evolution;
-- Only the source publication triggers may derive an artifact. No new payload-read grant.
DROP POLICY IF EXISTS subject_derive ON torchling_governance.policy_subject_artifacts;
CREATE POLICY subject_derive ON torchling_governance.policy_subject_artifacts
 FOR INSERT TO CURRENT_USER WITH CHECK(pg_trigger_depth()>0);
CREATE OR REPLACE FUNCTION torchling_governance.derive_subject_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $derive$
DECLARE company text; sid text; kind text; rev int; source_text text; excerpt text;
BEGIN
 IF TG_TABLE_SCHEMA<>'torchling_governance' THEN RAISE insufficient_privilege; END IF;
 IF TG_TABLE_NAME='ai_organizations' THEN
  IF TG_OP='UPDATE' AND NEW.revision=OLD.revision AND NEW.charter=OLD.charter THEN RETURN NEW; END IF;
  company:=NEW.org; sid:=NEW.space_id; kind:='charter'; rev:=NEW.revision;
  source_text:=NEW.charter;
  excerpt:=left(source_text,60);
 ELSIF TG_TABLE_NAME='bot_specs' THEN
  IF NOT NEW.active THEN RETURN NEW; END IF;
  SELECT s."organizationId",s.id INTO STRICT company,sid FROM public.bots b
   JOIN public.spaces s ON s.id=b."spaceId" WHERE b.id=NEW.publisher AND b."archivedAt" IS NULL;
  kind:='bot_specs'; rev:=NEW.version;
  source_text:=jsonb_build_object('title',NEW.title,'payload',NEW.payload)::text;
  -- No consumer privilege follows from this metadata. Spec payloads remain behind call_spec.
  excerpt:=left(NEW.title,120);
 ELSE RAISE insufficient_privilege; END IF;
 IF nullif(btrim(excerpt),'') IS NULL THEN RETURN NEW; END IF;
 INSERT INTO torchling_governance.policy_subject_artifacts
 (org,space_id,subject_kind,subject_id,revision,source_sha256,compiled_digest,compiled_digest_sha256,compiled_rules)
 VALUES(company,sid,kind,NEW.id::text,rev,encode(sha256(convert_to(source_text,'UTF8')),'hex'),
 excerpt,encode(sha256(convert_to(excerpt,'UTF8')),'hex'),
 jsonb_build_object('schemaVersion','policy-rules.v1','requiresActiveGrant',kind='bot_specs','allowRelaxationByLowerLayers',false));
 RETURN NEW;
END $derive$;
REVOKE ALL ON FUNCTION torchling_governance.derive_subject_v1() FROM PUBLIC;
CREATE OR REPLACE TRIGGER derive_charter AFTER INSERT OR UPDATE OF revision,charter
 ON torchling_governance.ai_organizations FOR EACH ROW EXECUTE FUNCTION torchling_governance.derive_subject_v1();
CREATE OR REPLACE TRIGGER derive_specs AFTER INSERT OR UPDATE OF version,payload,title
 ON torchling_governance.bot_specs FOR EACH ROW EXECUTE FUNCTION torchling_governance.derive_subject_v1();

DROP POLICY IF EXISTS subject_references ON torchling_governance.policy_subject_artifacts;
CREATE POLICY subject_references ON torchling_governance.policy_subject_artifacts
 FOR SELECT TO CURRENT_USER USING (org=nullif(current_setting('app.org_id',true),'') AND current_setting('app.rls_bypass',true)='off');
-- No private body, key, grant or title leaves the scope check.
CREATE OR REPLACE FUNCTION torchling_governance.policy_refs_v1(company text,caller text)
RETURNS TABLE(kind text,id text,revision int,digest text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $refs$
DECLARE viewer text:=nullif(current_setting('app.user_id',true),''); sid text:=nullif(current_setting('app.space_id',true),'');
BEGIN
 IF company IS DISTINCT FROM nullif(current_setting('app.org_id',true),'') OR viewer IS NULL OR sid IS NULL
 OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 OR NOT EXISTS(SELECT FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId"
 JOIN public.member m ON m."organizationId"=s."organizationId" AND m."userId"=viewer
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN public.space_members sm ON sm."organizationId"=company AND sm."spaceId"=sid AND sm."userId"=viewer
 WHERE b.id=caller AND b."archivedAt" IS NULL AND b."userId"=viewer AND s.id=sid AND s."organizationId"=company
 AND m.role IN ('member','admin','owner') AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL)
 THEN RAISE insufficient_privilege; END IF;
 RETURN QUERY
 SELECT 'charter'::text, a.id::text, a.revision,encode(sha256(convert_to(a.charter,'UTF8')),'hex')
 FROM torchling_governance.ai_organizations a JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.bot=caller
 WHERE a.org=company AND a.owner_id=viewer AND a.space_id=sid AND a.archived_at IS NULL AND m.link_space_id IS NULL
 UNION ALL
 SELECT 'bot_specs'::text, c.id::text, c.version, p.source_sha256
 FROM torchling_governance.spec_catalog(company,caller,viewer,sid) c
 JOIN torchling_governance.bot_spec_grants g ON g.spec=c.id AND g.owner_id=viewer AND g.space_id=sid
 AND g.consumer=caller AND g.state='approved'
 JOIN torchling_governance.bot_specs b ON b.id=c.id AND b.active AND b.version=c.version
 JOIN torchling_governance.policy_subject_artifacts p ON p.org=company AND p.subject_kind='bot_specs'
 AND p.subject_id=c.id::text AND p.revision=c.version
 WHERE c.owner_id=viewer AND c.space_id=sid ORDER BY 1,2;
END $refs$;
REVOKE ALL ON FUNCTION torchling_governance.policy_refs_v1(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.policy_refs_v1(text,text) TO rakazo_app,rakazo_stage_a_evolution;
COMMIT;
