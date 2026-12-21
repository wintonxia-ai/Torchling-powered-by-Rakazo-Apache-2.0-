-- Apply as the owner of torchling_governance after torchling-work.sql.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE IF NOT EXISTS torchling_governance.goals (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE RESTRICT,
  owner_id text NOT NULL REFERENCES public."user"(id) ON DELETE RESTRICT,
  bot_id text NOT NULL,
  title text NOT NULL,
  vision text NOT NULL,
  metric text NOT NULL,
  cadence text NOT NULL CHECK (cadence IN ('on-demand','daily','weekly','monthly','quarterly')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','achieved')),
  revision int NOT NULL DEFAULT 1 CHECK (revision>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  achieved_at timestamptz,
  CHECK ((status='achieved')=(achieved_at IS NOT NULL)),
  UNIQUE(org,space_id,owner_id,id)
);
CREATE INDEX IF NOT EXISTS goals_by_owner ON torchling_governance.goals
  (org,space_id,owner_id,updated_at DESC,id);
CREATE TABLE IF NOT EXISTS torchling_governance.goal_rounds (
  org text NOT NULL,space_id text NOT NULL,owner_id text NOT NULL,
  goal_id uuid NOT NULL,work_id uuid NOT NULL,
  round_no int NOT NULL CHECK (round_no>0),created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,space_id,owner_id,goal_id,work_id),
  UNIQUE(org,space_id,owner_id,goal_id,round_no),
  FOREIGN KEY(org,space_id,owner_id,goal_id) REFERENCES torchling_governance.goals(org,space_id,owner_id,id),
  FOREIGN KEY(org,space_id,work_id) REFERENCES torchling_governance.work_orders(org,space_id,id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.goal_notes (
  id uuid PRIMARY KEY,org text NOT NULL,space_id text NOT NULL,owner_id text NOT NULL,
  goal_id uuid NOT NULL,body text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(org,space_id,owner_id,goal_id) REFERENCES torchling_governance.goals(org,space_id,owner_id,id)
);
CREATE INDEX IF NOT EXISTS goal_notes_by_goal ON torchling_governance.goal_notes
  (org,space_id,owner_id,goal_id,created_at DESC);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['goals','goal_rounds','goal_notes'] LOOP
    EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('DROP POLICY IF EXISTS own_visible_goals ON torchling_governance.%I',t);
    EXECUTE format($policy$
      CREATE POLICY own_visible_goals ON torchling_governance.%I TO rakazo_app
       USING (space_id=nullif(current_setting('app.space_id',true),'')
         AND owner_id=nullif(current_setting('app.user_id',true),'')
         AND EXISTS(SELECT 1 FROM torchling_governance.visible_workspaces(org,owner_id) v
          WHERE v.id=space_id AND v.kind IN ('private','ai-organization','project')))
      $policy$, t);
    EXECUTE format('REVOKE ALL ON torchling_governance.%I FROM PUBLIC,rakazo_app',t);
    EXECUTE format('GRANT SELECT, INSERT ON torchling_governance.%I TO rakazo_app',t);
  END LOOP;
END $$;
GRANT UPDATE(title,vision,metric,cadence,bot_id,status,revision,updated_at,achieved_at)
  ON torchling_governance.goals TO rakazo_app;
GRANT UPDATE(body) ON torchling_governance.goal_notes TO rakazo_app;
-- Owner-managed planning amounts, independent of provider billing or enforcement.
CREATE TABLE IF NOT EXISTS torchling_governance.ai_space_budgets (
  org text NOT NULL,
  space_id text NOT NULL REFERENCES torchling_governance.ai_organizations(space_id) ON DELETE RESTRICT,
  owner_id text NOT NULL REFERENCES public."user"(id) ON DELETE RESTRICT,
  month date NOT NULL CHECK (extract(day from month)=1),
  cents integer NOT NULL CHECK (cents BETWEEN 0 AND 999999999),
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
  PRIMARY KEY (org,space_id,owner_id,month)
);
ALTER TABLE torchling_governance.ai_space_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.ai_space_budgets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_space_budget ON torchling_governance.ai_space_budgets;
CREATE POLICY own_space_budget ON torchling_governance.ai_space_budgets TO rakazo_app
  USING (space_id=nullif(current_setting('app.space_id',true),'')
    AND owner_id=nullif(current_setting('app.user_id',true),'')
    AND EXISTS(SELECT 1 FROM torchling_governance.visible_workspaces(org,owner_id) v
      WHERE v.id=space_id AND v.kind='ai-organization'));
REVOKE ALL ON torchling_governance.ai_space_budgets FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT,UPDATE(cents,revision) ON torchling_governance.ai_space_budgets TO rakazo_app;
COMMIT;
