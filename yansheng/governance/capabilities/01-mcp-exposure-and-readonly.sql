-- Apply as the table owner before generating traffic with the new Prisma client.
BEGIN;

ALTER TABLE public.mcp_servers
  ADD COLUMN IF NOT EXISTS default_exposure_mode text NOT NULL DEFAULT 'always',
  ADD COLUMN IF NOT EXISTS read_only_only boolean NOT NULL DEFAULT false;

ALTER TABLE public.bot_mcp_servers
  ADD COLUMN IF NOT EXISTS exposure_mode text,
  ADD COLUMN IF NOT EXISTS read_only_only boolean;

DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.mcp_servers'::regclass
      AND conname = 'mcp_servers_default_exposure_mode_check'
  ) THEN
    ALTER TABLE public.mcp_servers
      ADD CONSTRAINT mcp_servers_default_exposure_mode_check
      CHECK (default_exposure_mode IN ('always', 'catalog', 'off'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.bot_mcp_servers'::regclass
      AND conname = 'bot_mcp_servers_exposure_mode_check'
  ) THEN
    ALTER TABLE public.bot_mcp_servers
      ADD CONSTRAINT bot_mcp_servers_exposure_mode_check
      CHECK (exposure_mode IS NULL OR exposure_mode IN ('always', 'catalog', 'off'));
  END IF;
END
$policy$;

COMMIT;
