CREATE TABLE IF NOT EXISTS torchling_governance.bot_debug_grants(org text NOT NULL REFERENCES public.organization(id),uid text NOT NULL REFERENCES public."user"(id),active boolean NOT NULL DEFAULT false,reason text NOT NULL,PRIMARY KEY(org,uid));
CREATE OR REPLACE VIEW torchling_governance.active_bot_debuggers AS
 SELECT g.org,g.uid FROM torchling_governance.bot_debug_grants g JOIN public.member m ON m."organizationId"=g.org AND m."userId"=g.uid
 JOIN public."user" u ON u.id=g.uid WHERE g.active AND m.role IN ('admin','owner','member') AND u."deactivatedAt" IS NULL;
CREATE TABLE IF NOT EXISTS torchling_governance.bot_debug_accesses(org text NOT NULL,uid text NOT NULL,space text NOT NULL,operation text NOT NULL,reason text NOT NULL,at timestamptz NOT NULL DEFAULT now());

ALTER TABLE torchling_governance.provider_dispatch_events ADD COLUMN IF NOT EXISTS provenance jsonb NOT NULL DEFAULT '[]';

ALTER TABLE torchling_governance.bot_debug_grants
  ADD COLUMN IF NOT EXISTS can_view_payload boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_export_payload boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS capture_until timestamptz;
ALTER TABLE torchling_governance.bot_debug_accesses
  ADD COLUMN IF NOT EXISTS attempt uuid,
  ADD COLUMN IF NOT EXISTS run text,
  ADD COLUMN IF NOT EXISTS result text NOT NULL DEFAULT 'allowed';
ALTER TABLE torchling_governance.provider_dispatch_events
  ADD COLUMN IF NOT EXISTS parent_run text,
  ADD COLUMN IF NOT EXISTS conversation text,
  ADD COLUMN IF NOT EXISTS message_ref text,
  ADD COLUMN IF NOT EXISTS payload_state text NOT NULL DEFAULT 'legacy',
  ADD COLUMN IF NOT EXISTS payload_sealed text,
  ADD COLUMN IF NOT EXISTS payload_expires timestamptz;
CREATE INDEX IF NOT EXISTS provider_dispatch_expiring_payload
 ON torchling_governance.provider_dispatch_events(payload_expires) WHERE payload_sealed IS NOT NULL;

ALTER TABLE torchling_governance.provider_dispatch_events
  ADD COLUMN IF NOT EXISTS wire_info jsonb NOT NULL DEFAULT '{}',
  DROP CONSTRAINT IF EXISTS provider_dispatch_events_phase_check;
ALTER TABLE torchling_governance.provider_dispatch_events ADD CONSTRAINT provider_dispatch_events_phase_check
  CHECK(phase IN ('dispatch','response','transport_error','sdk_result','unsupported'));

CREATE TABLE IF NOT EXISTS torchling_governance.task_delegations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org text NOT NULL, uid text NOT NULL, space text NOT NULL,
 initiator text NOT NULL, thread text NOT NULL, parent_run text NOT NULL, source_message text,
 executor text NOT NULL, kind text NOT NULL CHECK (kind IN ('bot','openhands')), sent_message text UNIQUE,
 child_run text UNIQUE, engineering_turn bigint UNIQUE, result_message text, return_run text,
 created_at timestamptz NOT NULL DEFAULT now(), returned_at timestamptz,
 UNIQUE(org,parent_run,kind,executor,sent_message)
);
CREATE UNIQUE INDEX IF NOT EXISTS delegation_engineering_source ON torchling_governance.task_delegations(org,parent_run) WHERE kind='openhands';
CREATE INDEX IF NOT EXISTS delegation_actor ON torchling_governance.task_delegations(org,uid,space,created_at DESC);

-- NULL plan_version identifies historical dispatches without recorded planning evidence.
ALTER TABLE torchling_governance.task_delegations
  ADD COLUMN IF NOT EXISTS plan_version integer,
  ADD COLUMN IF NOT EXISTS dispatch_key text,
  ADD COLUMN IF NOT EXISTS task_digest text,
  ADD COLUMN IF NOT EXISTS origin_task text,
  ADD COLUMN IF NOT EXISTS executor_space text,
  ADD COLUMN IF NOT EXISTS role_key text,
  ADD COLUMN IF NOT EXISTS role_name text,
  ADD COLUMN IF NOT EXISTS decision text CHECK(decision IN ('admitted','denied')),
  ADD COLUMN IF NOT EXISTS decision_reason text;
CREATE UNIQUE INDEX IF NOT EXISTS one_delegation_plan_per_call
  ON torchling_governance.task_delegations(org,parent_run,dispatch_key) WHERE dispatch_key IS NOT NULL;

ALTER TABLE torchling_governance.bot_debug_grants
  ADD COLUMN IF NOT EXISTS capture_thread text,
  ADD COLUMN IF NOT EXISTS capture_after_seq integer,
  ADD COLUMN IF NOT EXISTS capture_rounds integer CHECK (capture_rounds BETWEEN 1 AND 50),
  ADD COLUMN IF NOT EXISTS capture_id uuid;

-- A human message is one turn, including retries and child/return runs of a dispatch.
CREATE OR REPLACE FUNCTION torchling_governance.debug_window_turns(
  owner_uid text, home text, target_thread text, after_seq integer, until_at timestamptz, round_limit integer
) RETURNS TABLE(message text, seq integer, at timestamp) LANGUAGE sql STABLE AS $$
  SELECT m.id,m.seq,m."createdAt" FROM public.messages m
  JOIN public.threads t ON t.id=m."threadId"
  WHERE t.id=target_thread AND t."userId"=owner_uid AND t."spaceId"=home
    AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND m.role='user'
    AND m."authorUserId"=owner_uid AND m.seq>after_seq AND m."createdAt" <= until_at AT TIME ZONE 'UTC'
  ORDER BY m.seq LIMIT greatest(0,least(round_limit,50))
$$;

CREATE OR REPLACE FUNCTION torchling_governance.debug_capture_id(
  target_org text, owner_uid text, home text, target_run text, source_thread text, source_message text
) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT d.capture_id FROM torchling_governance.bot_debug_grants d
  WHERE d.org=target_org AND d.uid=owner_uid AND d.can_view_payload AND d.capture_until>now() AND EXISTS (
    SELECT 1 FROM torchling_governance.debug_window_turns(owner_uid,home,d.capture_thread,
      d.capture_after_seq,d.capture_until,d.capture_rounds) turn
    WHERE (source_thread=d.capture_thread AND turn.message=source_message)
      OR EXISTS (SELECT 1 FROM public.runs r WHERE r."threadId"=d.capture_thread AND r."userId"=owner_uid AND r."sourceMessageId"=turn.message AND r.id=target_run)
      OR EXISTS (SELECT 1 FROM torchling_governance.task_delegations link
        WHERE link.org=d.org AND link.uid=d.uid AND link.space=home AND link.thread=d.capture_thread
          AND link.source_message=turn.message AND target_run IN(link.child_run,link.return_run))
  )
$$;
