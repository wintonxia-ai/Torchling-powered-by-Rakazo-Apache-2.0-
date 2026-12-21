BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE IF NOT EXISTS torchling_governance.skill_guide_receipts (
 org text NOT NULL, run_id text NOT NULL, bot text NOT NULL, space text NOT NULL, uid text NOT NULL,
 action text NOT NULL CHECK(action IN ('create','revise','inspect','practice')),
 tool text NOT NULL DEFAULT 'skill_read' CHECK(tool='skill_read'),
 guide text NOT NULL DEFAULT 'torchling/skill-engineering' CHECK(guide='torchling/skill-engineering'),
 digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'), call_id text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(org,run_id)
);
REVOKE ALL ON torchling_governance.skill_guide_receipts FROM PUBLIC,rakazo_app;
-- Reuse the route store's trusted caller, lease, source message and task validation.
CREATE OR REPLACE FUNCTION torchling_governance.record_skill_guide(ctx jsonb,sha text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE plan jsonb; verified boolean;
BEGIN
 plan:=torchling_governance.pi_route_plan(ctx,'read','{}'::jsonb);
 IF (plan->>'skillAction' IN ('create','revise','inspect','practice')) IS NOT TRUE
 OR ctx->>'publicConversation' IS NOT NULL OR NOT EXISTS(
 SELECT FROM torchling_governance.private_skill_workspaces w
 WHERE w.org=ctx->>'org' AND w.uid=ctx->>'userId' AND w.space=ctx->>'spaceId')
 THEN RETURN false; END IF;
 INSERT INTO torchling_governance.skill_guide_receipts AS log(org,run_id,bot,space,uid,action,digest,call_id)
 VALUES(ctx->>'org',ctx->>'runId',ctx->>'botId',ctx->>'spaceId',ctx->>'userId',plan->>'skillAction',sha,(ctx->>'runId')||'/skill/guide')
 ON CONFLICT(org,run_id) DO NOTHING;
 SELECT EXISTS(SELECT FROM torchling_governance.skill_guide_receipts r
 WHERE r.org=ctx->>'org' AND r.run_id=ctx->>'runId' AND r.digest=sha AND r.action=plan->>'skillAction'
 AND r.uid=ctx->>'userId' AND r.bot=ctx->>'botId' AND r.space=ctx->>'spaceId') INTO verified;
 RETURN verified;
END $body$;
REVOKE ALL ON FUNCTION torchling_governance.record_skill_guide(jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.record_skill_guide(jsonb,text) TO rakazo_app;
COMMIT;
