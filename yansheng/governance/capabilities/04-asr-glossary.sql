-- Standalone capability, installed by the governance schema owner.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';

CREATE TABLE IF NOT EXISTS torchling_governance.a_asr_glossary_entries (
  org_id text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  user_id text REFERENCES public."user"(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('misheard', 'pin')),
  wrong_text text NOT NULL,
  correct_text text NOT NULL,
  CHECK (char_length(wrong_text) BETWEEN 1 AND 80 AND btrim(wrong_text) <> ''
         AND wrong_text !~ '[[:cntrl:]]'),
  CHECK (char_length(correct_text) BETWEEN 1 AND 80 AND btrim(correct_text) <> ''
         AND correct_text !~ '[[:cntrl:]]'),
  UNIQUE NULLS NOT DISTINCT (org_id, user_id, wrong_text)
);
ALTER TABLE torchling_governance.a_asr_glossary_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_asr_glossary_entries FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_asr_glossary_entries FROM PUBLIC;

-- A member sees the common vocabulary and their own overrides. No bypass
-- branch, including for background transcription and the table owner.
DROP POLICY IF EXISTS asr_read ON torchling_governance.a_asr_glossary_entries;
CREATE POLICY asr_read ON torchling_governance.a_asr_glossary_entries
  FOR SELECT USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (user_id IS NULL OR user_id = nullif(current_setting('app.user_id', true), ''))
    AND EXISTS (
      SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
      WHERE m."organizationId"=org_id AND m."userId"=nullif(current_setting('app.user_id', true), '')
        AND m.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL
    )
  );
-- One write policy, with the same predicate applied to the previous and new row.
DROP POLICY IF EXISTS asr_edit ON torchling_governance.a_asr_glossary_entries;
CREATE POLICY asr_edit ON torchling_governance.a_asr_glossary_entries FOR ALL USING (
  org_id = nullif(current_setting('app.org_id', true), '')
  AND EXISTS (
    SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
    WHERE m."organizationId"=org_id AND m."userId"=nullif(current_setting('app.user_id', true), '')
      AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')
      AND (user_id=m."userId" OR (user_id IS NULL AND m.role IN ('owner','admin')))
  )
);

DO $grant$
BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname='rakazo_app') THEN
    GRANT SELECT ON torchling_governance.a_asr_glossary_entries TO rakazo_app;
  END IF;
END
$grant$;
COMMIT;
