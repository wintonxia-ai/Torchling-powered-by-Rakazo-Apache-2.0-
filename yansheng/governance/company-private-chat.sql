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
COMMIT;
