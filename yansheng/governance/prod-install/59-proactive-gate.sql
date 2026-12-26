-- Run as tlowner. Idempotent additive tables with FORCE RLS; zero alteration to existing tables.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog, torchling_governance, pg_temp;

-- Independent organization limits and per-user ceilings.
DO $$
BEGIN
  IF current_user <> 'tlowner' OR NOT EXISTS (
    SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls
  ) THEN RAISE insufficient_privilege; END IF;
END $$;

CREATE TABLE IF NOT EXISTS torchling_governance.a_proactive_org_policies (
  org_id text PRIMARY KEY CHECK (org_id <> ''),
  monthly_proactive_cap_cny numeric(12,4) NOT NULL DEFAULT 100.0000 CHECK (monthly_proactive_cap_cny BETWEEN 0 AND 99999999.9999),
  monthly_proactive_token_cap bigint NOT NULL DEFAULT 5000000 CHECK (monthly_proactive_token_cap BETWEEN 0 AND 9007199254740991),
  default_user_monthly_cap_cny numeric(12,4) NOT NULL DEFAULT 10.0000 CHECK (default_user_monthly_cap_cny BETWEEN 0 AND 99999999.9999),
  default_user_monthly_token_cap bigint NOT NULL DEFAULT 300000 CHECK (default_user_monthly_token_cap BETWEEN 0 AND 9007199254740991),
  default_bot_daily_cap int NOT NULL DEFAULT 2 CHECK (default_bot_daily_cap BETWEEN 0 AND 10),
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 2. 用户级全局勿扰时段（Quiet Hours）+ 早晚报窗口 + 个人独立主动额度偏好
CREATE TABLE IF NOT EXISTS torchling_governance.a_proactive_user_settings (
  org_id text NOT NULL CHECK (org_id <> ''),
  user_id text NOT NULL CHECK (user_id <> ''),
  quiet_enabled boolean NOT NULL DEFAULT true,
  quiet_start_min int NOT NULL DEFAULT 1320 CHECK (quiet_start_min BETWEEN 0 AND 1439), -- 默认 22:00
  quiet_end_min int NOT NULL DEFAULT 480 CHECK (quiet_end_min BETWEEN 0 AND 1439),      -- 默认 08:00
  quiet_weekends boolean NOT NULL DEFAULT true,                                         -- 默认周末静默
  digest_enabled boolean NOT NULL DEFAULT true,
  morning_digest_min int NOT NULL DEFAULT 510 CHECK (morning_digest_min BETWEEN 0 AND 1439), -- 默认 08:30
  evening_digest_min int NOT NULL DEFAULT 1110 CHECK (evening_digest_min BETWEEN 0 AND 1439),-- 默认 18:30
  bot_daily_proactive_cap int NOT NULL DEFAULT 2 CHECK (bot_daily_proactive_cap BETWEEN 0 AND 10),
  monthly_proactive_cap_cny numeric(12,4) CHECK (monthly_proactive_cap_cny IS NULL OR monthly_proactive_cap_cny BETWEEN 0 AND 99999999.9999),
  monthly_proactive_token_cap bigint CHECK (monthly_proactive_token_cap IS NULL OR monthly_proactive_token_cap BETWEEN 0 AND 9007199254740991),
  routine_offer_enabled boolean NOT NULL DEFAULT true,
  vip_sender_rules jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(vip_sender_rules) = 'array' AND jsonb_array_length(vip_sender_rules) <= 50),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id, user_id)
);

-- Buffered briefs and durable gate receipts share a dedupe key.
CREATE TABLE IF NOT EXISTS torchling_governance.a_proactive_digest_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL CHECK (org_id <> ''),
  recipient_user_id text NOT NULL CHECK (recipient_user_id <> ''),
  space_id text NOT NULL,
  source_bot_id text,
  exit_bot_id text, -- 唯一对外出口：L1 为 personal_workspaces.main_bot，L2 组织件锚定 leader
  source_kind text NOT NULL CHECK (source_kind IN (
    'stale_task','followup_reminder','wave5_deadline','goal_cadence','routine_digest',
    'evolution_proposal','mail_signal','drive_doc_change','approval_l2','decision_l2',
    'takeover_l2','redline_l2','vip_overdue_l2','stuck_work_l2','hop_exhausted_l2','budget_notice'
  )),
  tier text NOT NULL CHECK (tier IN ('L0','L1','L2')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','dispatched','suppressed','expired')),
  gate_reason text NOT NULL DEFAULT 'queued_digest',
  dedupe_key text NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 512),
  title text NOT NULL CHECK (length(title) <= 200),
  summary text NOT NULL DEFAULT '' CHECK (length(summary) <= 800),
  ref_kind text,    -- 'quick_work' | 'work_order' | 'decision' | 'goal' | 'run' | 'proposal' | 'mail' | 'doc'
  ref_id text,
  release_after timestamptz NOT NULL DEFAULT clock_timestamp(),
  dispatched_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id, recipient_user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS proactive_digest_pending_idx
  ON torchling_governance.a_proactive_digest_queue (org_id, recipient_user_id, release_after)
  WHERE status = 'pending' AND tier = 'L1';
CREATE INDEX IF NOT EXISTS proactive_digest_daily_cap_idx
  ON torchling_governance.a_proactive_digest_queue (org_id, recipient_user_id, source_bot_id, created_at DESC);
CREATE INDEX IF NOT EXISTS proactive_digest_fairness_ref_idx
  ON torchling_governance.a_proactive_digest_queue (org_id, ref_kind, ref_id, created_at DESC)
  WHERE ref_id IS NOT NULL;

-- 4. first-routine-offer 唯一指纹表（可重复任务仅问一次，拒绝永不再提）
CREATE TABLE IF NOT EXISTS torchling_governance.a_proactive_routine_offers (
  org_id text NOT NULL CHECK (org_id <> ''),
  user_id text NOT NULL CHECK (user_id <> ''),
  bot_id text NOT NULL CHECK (bot_id <> ''),
  pattern_hash text NOT NULL CHECK (length(pattern_hash) BETWEEN 16 AND 128),
  status text NOT NULL DEFAULT 'offered' CHECK (status IN ('offered','accepted','declined')),
  routine_id text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  responded_at timestamptz,
  PRIMARY KEY (org_id, user_id, bot_id, pattern_hash)
);

-- 强制开启 FORCE RLS 与最小授权（Worker 走 app_rls_bypass()，API 严守用户自身/管理员租户上下文）
ALTER TABLE a_proactive_org_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_proactive_org_policies FORCE ROW LEVEL SECURITY;
ALTER TABLE a_proactive_user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_proactive_user_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE a_proactive_digest_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_proactive_digest_queue FORCE ROW LEVEL SECURITY;
ALTER TABLE a_proactive_routine_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_proactive_routine_offers FORCE ROW LEVEL SECURITY;

REVOKE ALL ON a_proactive_org_policies, a_proactive_user_settings, a_proactive_digest_queue, a_proactive_routine_offers FROM PUBLIC, rakazo_app;
GRANT SELECT, INSERT, UPDATE ON a_proactive_org_policies TO rakazo_app;
GRANT SELECT, INSERT, UPDATE ON a_proactive_user_settings TO rakazo_app;
GRANT SELECT, INSERT, UPDATE(status, gate_reason, dispatched_at) ON a_proactive_digest_queue TO rakazo_app;
GRANT SELECT, INSERT, UPDATE(status, responded_at) ON a_proactive_routine_offers TO rakazo_app;

DROP POLICY IF EXISTS org_policy_read ON a_proactive_org_policies;
CREATE POLICY org_policy_read ON a_proactive_org_policies FOR SELECT TO rakazo_app
  USING (public.app_rls_bypass() OR torchling_governance.pi_member(org_id,current_setting('app.user_id',true)));
DROP POLICY IF EXISTS org_policy_admin ON a_proactive_org_policies;
CREATE POLICY org_policy_admin ON a_proactive_org_policies FOR ALL TO rakazo_app
  USING (public.app_rls_bypass() OR torchling_governance.pi_member(org_id,current_setting('app.user_id',true),true))
  WITH CHECK (public.app_rls_bypass() OR torchling_governance.pi_member(org_id,updated_by,true));

DROP POLICY IF EXISTS user_settings_own ON a_proactive_user_settings;
CREATE POLICY user_settings_own ON a_proactive_user_settings FOR ALL TO rakazo_app
  USING (public.app_rls_bypass() OR torchling_governance.pi_member(org_id,user_id))
  WITH CHECK (public.app_rls_bypass() OR torchling_governance.pi_member(org_id,user_id));

-- A recipient can read an audit trail but cannot manufacture or alter evidence.
DROP POLICY IF EXISTS digest_queue_own ON a_proactive_digest_queue;
CREATE POLICY digest_queue_own ON a_proactive_digest_queue FOR SELECT TO rakazo_app
  USING (torchling_governance.pi_member(org_id,recipient_user_id));
DROP POLICY IF EXISTS digest_queue_worker ON a_proactive_digest_queue;
CREATE POLICY digest_queue_worker ON a_proactive_digest_queue FOR ALL TO rakazo_app
  USING (public.app_rls_bypass()) WITH CHECK (public.app_rls_bypass());

DROP POLICY IF EXISTS routine_offers_own ON a_proactive_routine_offers;
CREATE POLICY routine_offers_own ON a_proactive_routine_offers FOR SELECT TO rakazo_app
  USING (torchling_governance.pi_member(org_id,user_id));
DROP POLICY IF EXISTS routine_offers_respond ON a_proactive_routine_offers;
CREATE POLICY routine_offers_respond ON a_proactive_routine_offers FOR UPDATE TO rakazo_app
  USING (status='offered' AND torchling_governance.pi_member(org_id,user_id))
  WITH CHECK (status IN ('accepted','declined') AND torchling_governance.pi_member(org_id,user_id));
DROP POLICY IF EXISTS routine_offers_worker ON a_proactive_routine_offers;
CREATE POLICY routine_offers_worker ON a_proactive_routine_offers FOR ALL TO rakazo_app
  USING (public.app_rls_bypass()) WITH CHECK (public.app_rls_bypass());

-- The linked ledger grants no SELECT to rakazo_app. Only the keyed worker may
-- ask for a boolean. Restore its previous organization after the lookup.
CREATE OR REPLACE FUNCTION torchling_governance.proactive_linked_bot(company text, bot text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE prior text := current_setting('app.org_id',true); linked boolean;
BEGIN
  IF public.app_rls_bypass() IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
  IF to_regclass('torchling_governance.a_org_linked_public_bots') IS NULL THEN RETURN false; END IF;
  PERFORM set_config('app.org_id',company,true);
  SELECT EXISTS (SELECT FROM torchling_governance.a_org_linked_public_bots l
    WHERE l.org_id=company AND l.public_bot_id=bot AND l.status='active') INTO linked;
  PERFORM set_config('app.org_id',coalesce(prior,''),true);
  RETURN linked;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.proactive_linked_bot(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.proactive_linked_bot(text,text) TO rakazo_app;

-- Keep the immutable org mapping when a space is transferred or removed.
-- The owner aggregates across spaces. A tenant may see only their own figures,
-- plus the company aggregate for admins. No usage details or other users' totals.
CREATE OR REPLACE FUNCTION torchling_governance.proactive_month_usage(company text, actor text, at_time timestamptz)
RETURNS TABLE(month_key text, user_cny numeric, user_tokens numeric, org_cny numeric, org_tokens numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  system_call boolean := public.app_rls_bypass();
  elevated boolean := system_call OR torchling_governance.pi_member(company,actor,true);
  month_start timestamp := date_trunc('month',at_time AT TIME ZONE 'Asia/Shanghai');
BEGIN
  IF system_call IS NOT TRUE AND torchling_governance.pi_member(company,actor) IS NOT TRUE THEN
    RAISE insufficient_privilege;
  END IF;
  RETURN QUERY
    WITH usage AS (
      SELECT u."userId"=actor AS own,
        CASE WHEN jsonb_typeof(u."pricingSnapshot"->'costCny')='number'
          THEN greatest(0,(u."pricingSnapshot"->>'costCny')::numeric) ELSE 0 END AS cost,
        greatest(0,coalesce(nullif(u."totalTokens",0)::bigint,
          coalesce(u."inputTokens",0)::bigint+coalesce(u."outputTokens",0)
          +coalesce(u."cacheReadTokens",0)+coalesce(u."cacheWriteTokens",0))) AS tokens
      FROM public.usage_records u
      JOIN torchling_governance.usage_record_org a ON a.usage_id=u.id AND a.org=company
      WHERE u."operationKind"='proactive' AND (elevated OR u."userId"=actor)
        AND u."createdAt" >= (month_start AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'UTC'
        AND u."createdAt" < ((month_start+interval '1 month') AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'UTC'
    )
    SELECT to_char(month_start,'YYYY-MM'),coalesce(sum(cost) FILTER (WHERE own),0),
      coalesce(sum(tokens) FILTER (WHERE own),0),CASE WHEN elevated THEN coalesce(sum(cost),0) END,
      CASE WHEN elevated THEN coalesce(sum(tokens),0) END FROM usage;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.proactive_month_usage(text,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.proactive_month_usage(text,text,timestamptz) TO rakazo_app;

COMMIT;
