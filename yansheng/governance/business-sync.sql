
-- Each row mirrors the business authority for exactly one explicitly mapped workspace.
CREATE TABLE IF NOT EXISTS torchling_governance.business_task_mirrors (
 org text NOT NULL, owner_id text NOT NULL, space_id text NOT NULL, business_task_id text NOT NULL,
 version integer NOT NULL DEFAULT 0, business_state text NOT NULL DEFAULT '', last_event uuid,
 PRIMARY KEY (org,owner_id,space_id,business_task_id)
);
ALTER TABLE torchling_governance.workflow_instances ADD COLUMN IF NOT EXISTS business_task_id text;
ALTER TABLE torchling_governance.workflow_instances ADD COLUMN IF NOT EXISTS event_version integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS torchling_governance.sync_inbox (
 org text NOT NULL,owner_id text NOT NULL,space_id text NOT NULL,event_id uuid NOT NULL,idem text NOT NULL,
 task text NOT NULL,version integer NOT NULL,state text NOT NULL,payload_hash text NOT NULL,
 disposition text NOT NULL,at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org,owner_id,space_id,event_id),UNIQUE(org,owner_id,space_id,idem)
);
CREATE TABLE IF NOT EXISTS torchling_governance.sync_outbox (
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),instance uuid NOT NULL REFERENCES torchling_governance.workflow_instances,
 version integer NOT NULL, source_event bigint NOT NULL UNIQUE REFERENCES torchling_governance.workflow_events,
 envelope jsonb NOT NULL,disposition text NOT NULL DEFAULT 'pending',tries integer NOT NULL DEFAULT 0,
 lease uuid, available_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz, UNIQUE(instance,version)
);
CREATE INDEX IF NOT EXISTS sync_delivery_queue ON torchling_governance.sync_outbox(disposition,available_at);
CREATE TABLE IF NOT EXISTS torchling_governance.sync_replays(
 event_id uuid NOT NULL REFERENCES torchling_governance.sync_outbox,actor text NOT NULL,reason text NOT NULL,at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION torchling_governance.export_workflow_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; eid uuid:=gen_random_uuid(); prev uuid; artifact uuid;
BEGIN
 UPDATE torchling_governance.workflow_instances SET event_version=event_version+1
 WHERE id=NEW.instance AND business_task_id IS NOT NULL RETURNING * INTO r;
 IF NOT FOUND THEN RETURN NEW; END IF;
 SELECT event_id INTO prev FROM torchling_governance.sync_outbox WHERE instance=r.id AND version=r.event_version-1;
 IF NEW.kind='delivered' THEN SELECT id INTO artifact FROM torchling_governance.workflow_artifacts WHERE instance=r.id AND node=NEW.node AND id::text=NEW.note; END IF;
 INSERT INTO torchling_governance.sync_outbox(event_id,instance,version,source_event,envelope)
 VALUES(eid,r.id,r.event_version,NEW.sequence,jsonb_build_object(
 'event_id',eid,'schema_version','1.0','producer','torchling.workflow_runtime','event_type','workflow.'||NEW.kind,
 'occurred_at',NEW.created_at,'aggregate_type','workflow_instance','aggregate_id',r.id,'aggregate_version',r.event_version,
 'business_task_id',r.business_task_id,'workflow_instance_id',r.id,'node_run_id',CASE WHEN NEW.node IS NULL THEN NULL ELSE r.id::text||'/'||NEW.node::text END,
 'correlation_id',r.id,'causation_id',prev,'idempotency_key','workflow:'||r.id::text||':'||r.event_version,
 'actor',jsonb_build_object('id',NEW.actor,'type',CASE WHEN NEW.actor=r.owner_id THEN 'user' ELSE 'bot_identity' END),
 'payload',jsonb_strip_nulls(jsonb_build_object('workflow_status',r.state,'artifact_id',artifact,'node_id',NEW.node))));
 RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER export_workflow_event AFTER INSERT ON torchling_governance.workflow_events
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.export_workflow_event();
