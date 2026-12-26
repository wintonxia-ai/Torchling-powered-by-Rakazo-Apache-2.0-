BEGIN;
SET LOCAL lock_timeout = '4s';
ALTER TABLE "threads"
  ADD COLUMN IF NOT EXISTS "isHome" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "title" TEXT,
  ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
-- Existing rows are Home by construction. Enforce new writes immediately,
-- then validate outside the short exclusive lock.
DO $check$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.threads'::regclass AND conname='threads_topic_bot_only') THEN
  ALTER TABLE "threads" ADD CONSTRAINT "threads_topic_bot_only"
  CHECK ("isHome" OR ("botId" IS NOT NULL AND "groupId" IS NULL
    AND "helperBotId" IS NULL AND "externalConversationId" IS NULL)) NOT VALID;
 END IF;
END $check$;
-- Space membership alone cannot reveal another member's topic through
-- search or a nested Prisma read. messages_tenant already checks threads.
DO $policies$
BEGIN
  IF EXISTS (SELECT FROM pg_policy WHERE polrelid='public.threads'::regclass AND polname='threads_tenant') THEN
    IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid='public.threads'::regclass AND polname='threads_topic_owner') THEN
    CREATE POLICY threads_topic_owner ON public.threads AS RESTRICTIVE TO rakazo_app
      USING ("isHome" OR "userId"=NULLIF(current_setting('app.user_id',true),'')
             OR (SELECT public.app_rls_bypass()));
    END IF;
    IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid='public.events'::regclass AND polname='events_topic_owner') THEN
    CREATE POLICY events_topic_owner ON public.events AS RESTRICTIVE FOR SELECT TO rakazo_app
      USING ((SELECT public.app_rls_bypass()) OR EXISTS (
        SELECT FROM public.threads t WHERE t.id=events."threadId" AND t."spaceId"=events."spaceId"
      ));
    END IF;
  END IF;
END $policies$;
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '4s';
ALTER TABLE "threads" VALIDATE CONSTRAINT "threads_topic_bot_only";
COMMIT;
