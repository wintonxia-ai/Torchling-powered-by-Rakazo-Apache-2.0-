CREATE TABLE IF NOT EXISTS torchling_governance.engineering_requests(
 request_id uuid PRIMARY KEY,conversation uuid NOT NULL REFERENCES torchling_governance.bot_dm(id) ON DELETE CASCADE,
 turn_seq bigint NOT NULL UNIQUE REFERENCES torchling_governance.bot_dm_turn(seq) ON DELETE CASCADE,
 org text NOT NULL,bot text NOT NULL,uid text NOT NULL,target jsonb NOT NULL,
 state text NOT NULL DEFAULT 'queued',task_id uuid UNIQUE,tries integer NOT NULL DEFAULT 0,
 next_at timestamptz NOT NULL DEFAULT now(),delivery_id uuid UNIQUE,delivery_digest text,
 evidence jsonb,created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE torchling_governance.engineering_requests ADD COLUMN IF NOT EXISTS work_order jsonb;
ALTER TABLE torchling_governance.engineering_requests ADD COLUMN IF NOT EXISTS grant_id text;

ALTER TABLE torchling_governance.engineering_requests ADD COLUMN IF NOT EXISTS terminal_status text, ADD COLUMN IF NOT EXISTS accepted_at timestamptz;
ALTER TABLE torchling_governance.engineering_requests ADD COLUMN IF NOT EXISTS gateway_attempt uuid,
 ADD COLUMN IF NOT EXISTS gateway_attempt_state text, ADD COLUMN IF NOT EXISTS gateway_engine text,
 ADD COLUMN IF NOT EXISTS gateway_trace uuid;
