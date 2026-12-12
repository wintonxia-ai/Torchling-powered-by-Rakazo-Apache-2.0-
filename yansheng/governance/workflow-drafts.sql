-- One immutable row per saved draft revision. Drafts are private to an account and organization.
CREATE TABLE IF NOT EXISTS torchling_governance.workflow_draft_revisions (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  owner_id text NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  draft_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  definition jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org, owner_id, draft_id, revision)
);

-- Legacy drafts without an explicit space belong to their owner's original home.
ALTER TABLE torchling_governance.workflow_draft_revisions ADD COLUMN IF NOT EXISTS space_id text REFERENCES public.spaces(id) ON DELETE CASCADE;

-- Confirmation is an expiring, single-use intent. No coordinator rights are created here.
CREATE TABLE IF NOT EXISTS torchling_governance.team_workflow_confirmations (
 id uuid PRIMARY KEY, org text NOT NULL, owner_id text NOT NULL, space_id text NOT NULL,
 leader text NOT NULL, grant_revision integer NOT NULL, charter_revision integer NOT NULL,
 operation text NOT NULL CHECK(operation IN ('publish','start','bind_routine')),
 draft_id uuid NOT NULL, revision integer NOT NULL, fingerprint text NOT NULL,
 business_task text, routine text, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '15 minutes',
 approved_message text UNIQUE, approved_at timestamptz,
 UNIQUE(org,owner_id,space_id,id)
);

-- A release pins the validated definition and the exact saved revision.
CREATE TABLE IF NOT EXISTS torchling_governance.workflow_releases (
  org text NOT NULL,owner_id text NOT NULL,draft_id uuid NOT NULL,revision integer NOT NULL,
  space_id text NOT NULL REFERENCES public.spaces(id), definition jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,owner_id,draft_id,revision),
  FOREIGN KEY(org,owner_id,draft_id,revision)
    REFERENCES torchling_governance.workflow_draft_revisions(org,owner_id,draft_id,revision)
);

CREATE TABLE IF NOT EXISTS torchling_governance.workflow_coordinators (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  owner_id text NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  bot text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK(revision>0), active boolean NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org,owner_id,space_id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.workflow_instances (
  id uuid PRIMARY KEY, org text NOT NULL, owner_id text NOT NULL, space_id text NOT NULL,
  draft_id uuid NOT NULL, revision integer NOT NULL, coordinator text NOT NULL, grant_revision integer NOT NULL,
  state text NOT NULL CHECK(state IN ('running','paused','failed','completed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(org,owner_id,draft_id,revision) REFERENCES torchling_governance.workflow_releases
);
CREATE INDEX IF NOT EXISTS workflow_owner_instances ON torchling_governance.workflow_instances(org,owner_id,space_id,created_at DESC);
CREATE TABLE IF NOT EXISTS torchling_governance.workflow_node_runs (
  instance uuid NOT NULL REFERENCES torchling_governance.workflow_instances ON DELETE CASCADE,
  node uuid NOT NULL, state text NOT NULL CHECK(state IN ('pending','running','waiting','completed','failed','skipped')),
  attempt integer NOT NULL DEFAULT 0, lease uuid, expires_at timestamptz, artifact uuid, reason text,
  updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(instance,node)
);
CREATE TABLE IF NOT EXISTS torchling_governance.workflow_artifacts (
  id uuid PRIMARY KEY, instance uuid NOT NULL, node uuid NOT NULL, version integer NOT NULL,
  label text NOT NULL, body text NOT NULL, sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(instance,node,version),
  FOREIGN KEY(instance,node) REFERENCES torchling_governance.workflow_node_runs
);
CREATE TABLE IF NOT EXISTS torchling_governance.workflow_events (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, instance uuid NOT NULL REFERENCES torchling_governance.workflow_instances,
  node uuid, kind text NOT NULL, actor text NOT NULL, note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workflow_event_history ON torchling_governance.workflow_events(instance,sequence);
CREATE OR REPLACE VIEW torchling_governance.current_private_coordinators AS
  SELECT g.* FROM torchling_governance.workflow_coordinators g
  JOIN public.bots b ON b.id=g.bot AND b."spaceId"=g.space_id AND b."userId"=g.owner_id AND b."archivedAt" IS NULL
  JOIN public.spaces s ON s.id=g.space_id AND s."organizationId"=g.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
  JOIN public.member m ON m."organizationId"=g.org AND m."userId"=g.owner_id AND m.role IN ('owner','admin','member')
  JOIN public."user" u ON u.id=g.owner_id AND u."deactivatedAt" IS NULL WHERE g.active
    AND EXISTS (SELECT 1 FROM torchling_governance.private_skill_workspaces h WHERE h.org=g.org AND h.uid=g.owner_id AND h.space=g.space_id AND h.main_bot=g.bot);

ALTER TABLE torchling_governance.workflow_node_runs ADD COLUMN IF NOT EXISTS target uuid;

CREATE TABLE IF NOT EXISTS torchling_governance.workflow_returns(
  instance uuid NOT NULL REFERENCES torchling_governance.workflow_instances,
  source uuid NOT NULL,destination uuid NOT NULL,attempt integer NOT NULL,
  PRIMARY KEY(instance,source,destination,attempt)
);

CREATE TABLE IF NOT EXISTS torchling_governance.workflow_design_events(
  org text NOT NULL,owner_id text NOT NULL,thread text NOT NULL,run text NOT NULL,
  draft_id uuid NOT NULL,revision integer NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,owner_id,thread,run)
);
