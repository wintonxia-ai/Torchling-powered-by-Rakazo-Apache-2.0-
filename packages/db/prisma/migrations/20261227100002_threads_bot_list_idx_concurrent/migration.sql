CREATE INDEX CONCURRENTLY IF NOT EXISTS "threads_botId_archivedAt_isHome_createdAt_idx" ON "threads"("botId", "archivedAt", "isHome", "createdAt" DESC) WHERE "botId" IS NOT NULL;
