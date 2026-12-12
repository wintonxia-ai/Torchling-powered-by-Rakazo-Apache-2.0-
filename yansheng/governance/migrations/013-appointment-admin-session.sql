-- New decisions reference their native login. Historical signature evidence stays intact.
ALTER TABLE torchling_governance.appointment_audit ADD COLUMN IF NOT EXISTS platform_user_id text;
