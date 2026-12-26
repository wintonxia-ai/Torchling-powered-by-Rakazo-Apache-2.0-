CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "threads_botId_home_key" ON "threads"("botId") WHERE "botId" IS NOT NULL AND "isHome" = true;
