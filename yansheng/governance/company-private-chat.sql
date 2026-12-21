-- Isolated company-workspace extension. Existing shared history stays in its original threads.
BEGIN;
CREATE TABLE IF NOT EXISTS torchling_governance.bot_dm (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org text NOT NULL REFERENCES torchling_governance.company_workspaces(org),
 bot text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
 member_id text NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
 UNIQUE(org,bot,member_id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.bot_dm_model_consents (
 conversation uuid NOT NULL REFERENCES torchling_governance.bot_dm(id) ON DELETE CASCADE,
 membership text NOT NULL REFERENCES public.member(id) ON DELETE CASCADE,
 space text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
 recipient text NOT NULL, version text NOT NULL, granted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(conversation,membership,space,recipient)
);
CREATE TABLE IF NOT EXISTS torchling_governance.bot_dm_turn (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, conversation uuid NOT NULL REFERENCES torchling_governance.bot_dm ON DELETE CASCADE,
 nonce uuid NOT NULL, prompt text NOT NULL, answer text, state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','done','failed')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(conversation,nonce)
);
CREATE INDEX IF NOT EXISTS bot_dm_pending ON torchling_governance.bot_dm_turn(seq) WHERE state='pending';
CREATE INDEX IF NOT EXISTS bot_dm_history ON torchling_governance.bot_dm_turn(conversation,seq);
CREATE TABLE IF NOT EXISTS torchling_governance.bot_dm_review_log (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, reviewer text NOT NULL, conversation uuid NOT NULL,
 reason text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE OR REPLACE FUNCTION torchling_governance.dedicate_company_computer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE machine text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM torchling_governance.company_workspaces WHERE shared=NEW."spaceId") AND NOT EXISTS(
   SELECT 1 FROM torchling_governance.public_bot_resource_spaces WHERE bot=NEW.id AND space=NEW."spaceId") THEN
   IF EXISTS(SELECT 1 FROM public.computers pc WHERE (EXISTS (SELECT 1 FROM torchling_governance.company_workspaces c WHERE c.shared=pc."spaceId")
     OR EXISTS (SELECT 1 FROM torchling_governance.public_bot_resource_spaces r WHERE r.space=pc."spaceId")) AND pc.id=NEW."computerId" AND pc.scope='dedicated' AND pc."scopeKey"<>'bot:'||NEW.id) THEN
     RAISE EXCEPTION 'Company Bot computer is dedicated'; END IF;
   RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' AND OLD."computerId" IS DISTINCT FROM NEW."computerId"
    AND EXISTS(SELECT 1 FROM public.computers WHERE id=OLD."computerId" AND "scopeKey"='bot:'||NEW.id) THEN
   RAISE EXCEPTION 'Company Bot computer is dedicated';
 END IF;
 INSERT INTO public.computers(id,"spaceId","userId",scope,"scopeKey","homeKey",kind,"updatedAt")
 VALUES(gen_random_uuid()::text,NEW."spaceId",NEW."userId",'dedicated','bot:'||NEW.id,NEW.id,'fake',now())
 ON CONFLICT("scopeKey") DO NOTHING;
 SELECT id INTO STRICT machine FROM public.computers WHERE "scopeKey"='bot:'||NEW.id AND scope='dedicated'
   AND "spaceId"=NEW."spaceId" AND "homeKey"=NEW.id AND kind='fake';
 NEW."computerId":=machine;
 RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER torchling_company_computer BEFORE INSERT OR UPDATE OF "computerId","spaceId","archivedAt" ON public.bots
FOR EACH ROW EXECUTE FUNCTION torchling_governance.dedicate_company_computer();
UPDATE public.bots b SET "computerId"=b."computerId" FROM torchling_governance.company_workspaces c
 WHERE b."spaceId"=c.shared AND b."archivedAt" IS NULL AND NOT EXISTS(SELECT 1 FROM public.computers pc
 WHERE pc.id=b."computerId" AND pc.scope='dedicated' AND pc."scopeKey"='bot:'||b.id);
CREATE OR REPLACE FUNCTION torchling_governance.block_shared_dm_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.threads t WHERE t.id=NEW."threadId" AND t."botId" IS NOT NULL
   AND (EXISTS (SELECT 1 FROM torchling_governance.company_workspaces c WHERE c.shared=t."spaceId") OR
        EXISTS (SELECT 1 FROM torchling_governance.public_bot_resource_spaces r WHERE r.bot=t."botId"))) THEN RAISE EXCEPTION 'Use private company Bot chat'; END IF;
 RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER torchling_company_dm_only BEFORE INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION torchling_governance.block_shared_dm_write();
ALTER TABLE torchling_governance.bot_dm_turn ADD COLUMN IF NOT EXISTS model_connection text;

-- Keep this block in sync with provisioning in database-access.ts.
DO $private_chat_acl$
DECLARE
  legacy_sequence regclass;
BEGIN
  IF to_regrole('rakazo_app') IS NULL OR to_regclass('torchling_governance.bot_dm') IS NULL THEN
    RETURN;
  END IF;
  GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app;
  IF to_regclass('torchling_governance.chat_reply_choice') IS NOT NULL THEN
    GRANT SELECT ON torchling_governance.chat_reply_choice TO rakazo_app;
  END IF;
  -- SELECT FOR UPDATE and workflow handoffs (ON CONFLICT ... DO UPDATE).
  REVOKE INSERT,UPDATE,DELETE ON torchling_governance.bot_dm FROM rakazo_app;
  GRANT SELECT, INSERT(org,bot,member_id), UPDATE(member_id) ON torchling_governance.bot_dm TO rakazo_app;
  IF to_regclass('torchling_governance.bot_dm_turn') IS NOT NULL THEN
    REVOKE INSERT,UPDATE,DELETE ON torchling_governance.bot_dm_turn FROM rakazo_app;
    GRANT SELECT, INSERT(conversation,nonce,prompt,state,answer), UPDATE(state,answer)
      ON torchling_governance.bot_dm_turn TO rakazo_app;
    IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='torchling_governance.bot_dm_turn'::regclass
               AND attname='model_connection' AND NOT attisdropped) THEN
      GRANT INSERT(model_connection) ON torchling_governance.bot_dm_turn TO rakazo_app;
    END IF;
    -- Keep the optional messaging.sql reply fields after the table-level REVOKE.
    IF (SELECT count(*) FROM pg_attribute
          WHERE attrelid='torchling_governance.bot_dm_turn'::regclass
            AND attname IN ('reply_to','reply_answer') AND NOT attisdropped)=2 THEN
      GRANT INSERT(reply_to,reply_answer) ON torchling_governance.bot_dm_turn TO rakazo_app;
    END IF;
  END IF;
  IF to_regclass('torchling_governance.bot_dm_model_consents') IS NOT NULL THEN
    REVOKE INSERT,UPDATE,DELETE ON torchling_governance.bot_dm_model_consents FROM rakazo_app;
    GRANT SELECT, INSERT(conversation,membership,space,recipient,version), UPDATE(version,granted_at)
      ON torchling_governance.bot_dm_model_consents TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.bot_dm_review_log') IS NOT NULL THEN
    REVOKE SELECT,INSERT,UPDATE,DELETE ON torchling_governance.bot_dm_review_log FROM rakazo_app;
    GRANT INSERT(reviewer,conversation,reason) ON torchling_governance.bot_dm_review_log TO rakazo_app;
  END IF;
  -- IDENTITY generates values internally. Only legacy serial defaults call nextval as the app.
  FOR legacy_sequence IN
    SELECT pg_get_serial_sequence(a.attrelid::regclass::text,a.attname)::regclass
    FROM pg_attribute a
    WHERE ((a.attrelid=to_regclass('torchling_governance.bot_dm_turn') AND a.attname='seq')
        OR (a.attrelid=to_regclass('torchling_governance.bot_dm_review_log') AND a.attname='id'))
      AND a.attidentity='' AND a.atthasdef AND NOT a.attisdropped
  LOOP
    IF legacy_sequence IS NOT NULL THEN
      EXECUTE format('GRANT USAGE ON SEQUENCE %s TO rakazo_app',legacy_sequence);
    END IF;
  END LOOP;
END;
$private_chat_acl$;
COMMIT;
