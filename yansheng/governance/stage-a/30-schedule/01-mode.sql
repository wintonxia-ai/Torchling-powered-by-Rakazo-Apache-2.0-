BEGIN;
CREATE TABLE IF NOT EXISTS torchling_governance.a_bot_mode (
  org text NOT NULL,
  space_id text NOT NULL,
  bot_id text NOT NULL,
  personality_revision bigint NOT NULL CHECK (personality_revision > 0),
  six_levels jsonb NOT NULL CHECK (
    jsonb_typeof(six_levels)='object' AND
    six_levels ?& ARRAY['exploration','focus','action','verification','caution','collaboration'] AND
    six_levels - ARRAY['exploration','focus','action','verification','caution','collaboration'] = '{}'::jsonb AND
    (six_levels->'exploration') IN ('0'::jsonb,'25'::jsonb,'50'::jsonb,'75'::jsonb,'100'::jsonb) AND
    (six_levels->'focus') IN ('0'::jsonb,'25'::jsonb,'50'::jsonb,'75'::jsonb,'100'::jsonb) AND
    (six_levels->'action') IN ('0'::jsonb,'25'::jsonb,'50'::jsonb,'75'::jsonb,'100'::jsonb) AND
    (six_levels->'verification') IN ('0'::jsonb,'25'::jsonb,'50'::jsonb,'75'::jsonb,'100'::jsonb) AND
    (six_levels->'caution') IN ('0'::jsonb,'25'::jsonb,'50'::jsonb,'75'::jsonb,'100'::jsonb) AND
    (six_levels->'collaboration') IN ('0'::jsonb,'25'::jsonb,'50'::jsonb,'75'::jsonb,'100'::jsonb)
  ),
  preset_revision text NOT NULL,
  source_ref jsonb NOT NULL,
  changed_by text NOT NULL,
  PRIMARY KEY(org,space_id,bot_id,personality_revision)
);

ALTER TABLE torchling_governance.a_bot_mode ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_bot_mode FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS schedule_scope ON torchling_governance.a_bot_mode;
CREATE POLICY schedule_scope ON torchling_governance.a_bot_mode TO rakazo_app
USING (
  org = NULLIF(current_setting('app.org_id',true),'')
  AND space_id = NULLIF(current_setting('app.space_id',true),'')
  AND changed_by = NULLIF(current_setting('app.user_id',true),'')
  AND bot_id = NULLIF(current_setting('app.bot_id',true),'')
)
WITH CHECK (
  org = NULLIF(current_setting('app.org_id',true),'')
  AND space_id = NULLIF(current_setting('app.space_id',true),'')
  AND changed_by = NULLIF(current_setting('app.user_id',true),'')
  AND bot_id = NULLIF(current_setting('app.bot_id',true),'')
);
REVOKE ALL ON torchling_governance.a_bot_mode FROM PUBLIC, rakazo_app;
GRANT SELECT, INSERT ON torchling_governance.a_bot_mode TO rakazo_app;
COMMIT;
