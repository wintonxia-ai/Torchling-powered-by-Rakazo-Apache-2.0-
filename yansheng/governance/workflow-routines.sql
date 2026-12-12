CREATE TABLE IF NOT EXISTS torchling_governance.workflow_routine_links(
 org text NOT NULL,owner_id text NOT NULL,space_id text NOT NULL,routine text NOT NULL,
 draft uuid NOT NULL,revision integer NOT NULL,grant_revision integer NOT NULL,enabled_since timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org,owner_id,space_id,routine),FOREIGN KEY(org,owner_id,draft,revision) REFERENCES torchling_governance.workflow_releases
);
CREATE TABLE IF NOT EXISTS torchling_governance.workflow_routine_events(
 org text NOT NULL,native_run text NOT NULL,owner_id text NOT NULL,space_id text NOT NULL,routine text NOT NULL,
 trigger_id text NOT NULL,instance uuid REFERENCES torchling_governance.workflow_instances(id),
 outcome text NOT NULL,at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(org,native_run)
);
CREATE UNIQUE INDEX IF NOT EXISTS workflow_one_routine_trigger ON torchling_governance.workflow_routine_events(org,routine,trigger_id) WHERE instance IS NOT NULL;
