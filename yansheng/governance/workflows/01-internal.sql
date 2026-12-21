-- Install as database owner after the AI organization and work-order migrations.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='4s';
DO $$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname=session_user AND current_user=session_user
   AND NOT rolsuper AND NOT rolbypassrls AND rolname<>'rakazo_app')
 THEN RAISE EXCEPTION 'expected unprivileged migration owner'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS torchling_governance.ai_org_internal_workflows (
 team uuid NOT NULL REFERENCES torchling_governance.ai_organizations ON DELETE CASCADE,
 version integer NOT NULL CHECK(version>0), nodes jsonb NOT NULL CHECK(jsonb_array_length(nodes) BETWEEN 1 AND 16),
 author text NOT NULL, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(team,version)
);
CREATE TABLE IF NOT EXISTS torchling_governance.ai_org_workflow_task_states (
 team uuid NOT NULL, task_id text NOT NULL, source text NOT NULL CHECK(source IN ('task','order','cross')),
 title text NOT NULL, version integer NOT NULL, current_node_id text NOT NULL,
 status text NOT NULL CHECK(status IN ('pending','running','blocked','waiting_review','completed')),
 entered_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 summary text NOT NULL DEFAULT '', history jsonb NOT NULL DEFAULT '[]', revision int NOT NULL DEFAULT 1,
 PRIMARY KEY(team,task_id), FOREIGN KEY(team,version)
 REFERENCES torchling_governance.ai_org_internal_workflows(team,version) ON DELETE CASCADE
);
ALTER TABLE torchling_governance.ai_org_workflow_task_states ADD COLUMN IF NOT EXISTS instance_id uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS ai_org_workflow_instance ON torchling_governance.ai_org_workflow_task_states(instance_id);
CREATE INDEX IF NOT EXISTS ai_org_active_tasks ON torchling_governance.ai_org_workflow_task_states(team,status,updated_at DESC);
CREATE TABLE IF NOT EXISTS torchling_governance.workflow_access_events (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org text NOT NULL, actor text NOT NULL,
 action text NOT NULL, resource text, allowed boolean NOT NULL, detail text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE OR REPLACE FUNCTION torchling_governance.wf_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN RAISE insufficient_privilege USING MESSAGE='workflow audit is append-only'; END $$;
CREATE OR REPLACE TRIGGER wf_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON torchling_governance.workflow_access_events FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.wf_immutable();

CREATE OR REPLACE FUNCTION torchling_governance.wf_result(
 p_org text, actor text, action text, resource text, code int, detail text, data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO torchling_governance.workflow_access_events(org,actor,action,resource,allowed,detail)
 VALUES(p_org,actor,action,resource,code=200,detail);
 RETURN data||jsonb_build_object('status',code,'message',detail);
END $$;

-- Deferred for new organizations so that the committed roster, including the leader, is available.
CREATE OR REPLACE FUNCTION torchling_governance.wf_init(p_team uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE a torchling_governance.ai_organizations; reviewer text; developer text;
BEGIN
 SELECT * INTO a FROM torchling_governance.ai_organizations WHERE id=p_team;
 IF NOT FOUND OR EXISTS(SELECT FROM torchling_governance.ai_org_internal_workflows WHERE team=p_team) THEN RETURN; END IF;
 SELECT b.id INTO reviewer FROM torchling_governance.ai_org_members m
 JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."archivedAt" IS NULL
 WHERE m.ai_org=p_team AND m.bot<>a.leader ORDER BY (b.name ~ '测|验证|审查') DESC,b.id LIMIT 1;
 SELECT b.id INTO developer FROM torchling_governance.ai_org_members m
 JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."archivedAt" IS NULL
 WHERE m.ai_org=p_team AND m.bot<>a.leader AND m.bot IS DISTINCT FROM reviewer
 ORDER BY (b.name ~ '开发|研发') DESC,b.id LIMIT 1;
 INSERT INTO torchling_governance.ai_org_internal_workflows(team,version,nodes,author,reason)
 SELECT p_team,1,jsonb_agg(jsonb_build_object('nodeId',k,'name',n,'duty',d,'assigneeBotId',b,
 'entry',e,'handoff',h) ORDER BY i),a.leader,'组织初始分工' FROM (VALUES
 (1,'goal','目标拆解','明确问题与验收标准',a.leader,'已收到需求','形成任务清单'),
 (2,'build','方案与研发','制定方案并完成实现',coalesce(developer,a.leader),'目标明确','提交成果与说明'),
 (3,'verify',CASE WHEN reviewer IS NULL THEN '成果复核' ELSE '独立验证' END,
 '按标准逐项核验',coalesce(reviewer,a.leader),'已提交成果','给出验证结论'),
 (4,'deliver','汇总交付','汇总结果与改进建议',a.leader,'验证通过','提交交付报告')
 ) n(i,k,n,d,b,e,h) ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.wf_track(
 p_team uuid, p_id text, p_source text, p_title text, p_status text DEFAULT 'pending')
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE v torchling_governance.ai_org_internal_workflows; t timestamptz:=clock_timestamp();
BEGIN
 PERFORM FROM torchling_governance.ai_organizations WHERE id=p_team FOR SHARE;
 PERFORM torchling_governance.wf_init(p_team);
 SELECT * INTO v FROM torchling_governance.ai_org_internal_workflows WHERE team=p_team ORDER BY version DESC LIMIT 1;
 INSERT INTO torchling_governance.ai_org_workflow_task_states
 (team,task_id,source,title,version,current_node_id,status,entered_at,updated_at,history)
 VALUES(p_team,p_id,p_source,p_title,v.version,v.nodes->0->>'nodeId',p_status,t,t,
 jsonb_build_array(jsonb_build_object('nodeId',v.nodes->0->>'nodeId','version',v.version,
 'assigneeBotId',v.nodes->0->>'assigneeBotId','name',v.nodes->0->>'name','status',p_status,'at',t,'summary','已接入流程')))
 ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.wf_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a uuid; k text; s text; label text; origin text;
 st0 torchling_governance.ai_org_workflow_task_states; prior jsonb; moment timestamptz;
BEGIN
 IF TG_TABLE_NAME='ai_organizations' THEN
   PERFORM torchling_governance.wf_init(NEW.id); RETURN NEW;
 ELSIF TG_TABLE_NAME='tasks' THEN
   SELECT id INTO a FROM torchling_governance.ai_organizations WHERE space_id=NEW."spaceId";
   origin:='task'; k:='task/'||NEW.id; label:='Bot 任务 · '||right(NEW.id,6);
   s:=CASE WHEN NEW.status IN ('completed','cancelled','canceled') THEN 'completed'
     WHEN NEW.status='failed' THEN 'blocked' WHEN NEW.status='running' THEN 'running' ELSE 'pending' END;
 ELSE
   SELECT id INTO a FROM torchling_governance.ai_organizations WHERE space_id=NEW.space_id AND org=NEW.org;
   origin:='order'; k:='order/'||NEW.id; label:='工作单 · '||right(NEW.id::text,6);
   s:=CASE NEW.state WHEN 'approved' THEN 'completed' WHEN 'pending_review' THEN 'waiting_review'
     WHEN 'returned' THEN 'blocked' ELSE 'pending' END;
 END IF;
 IF a IS NULL THEN RETURN NEW; END IF;
 PERFORM torchling_governance.wf_track(a,k,origin,label,s);
 IF origin='order' AND TG_OP='UPDATE' THEN
   IF NEW.state='returned' AND OLD.state IS DISTINCT FROM NEW.state THEN
     SELECT * INTO st0 FROM torchling_governance.ai_org_workflow_task_states WHERE team=a AND task_id=k FOR UPDATE;
     SELECT w.nodes->greatest(0,n.i::int-2) INTO prior
       FROM torchling_governance.ai_org_internal_workflows w,jsonb_array_elements(w.nodes) WITH ORDINALITY n(item,i)
       WHERE w.team=a AND w.version=st0.version AND n.item->>'nodeId'=st0.current_node_id;
     moment:=clock_timestamp();
     UPDATE torchling_governance.ai_org_workflow_task_states SET current_node_id=prior->>'nodeId',
       status='blocked',revision=revision+1,updated_at=moment,entered_at=moment,summary='工作单验收退回',
       history=history||jsonb_build_object('at',moment,'name',prior->>'name','nodeId',prior->>'nodeId',
       'fromNodeId',st0.current_node_id,'version',st0.version,'actor',NEW.reviewer_id,'action','return',
       'assigneeBotId',prior->>'assigneeBotId','status','blocked','summary','工作单验收退回')
       WHERE team=a AND task_id=k;
     RETURN NEW;
   END IF;
 END IF;
 UPDATE torchling_governance.ai_org_workflow_task_states st SET status=s,updated_at=clock_timestamp(),
   revision=revision+1,summary='来源状态同步',history=history||jsonb_build_object(
   'at',clock_timestamp(),'name',(SELECT n->>'name' FROM torchling_governance.ai_org_internal_workflows w,
    jsonb_array_elements(w.nodes) n WHERE w.team=st.team AND w.version=st.version AND n->>'nodeId'=st.current_node_id),
    'status',s,'summary','来源状态同步')
 WHERE team=a AND task_id=k AND status<>s AND status<>'completed' AND s<>'pending'
 AND (s<>'running' OR status='pending');
 RETURN NEW;
END $$;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='torchling_governance.ai_organizations'::regclass AND tgname='wf_new_team') THEN
 CREATE CONSTRAINT TRIGGER wf_new_team AFTER INSERT ON torchling_governance.ai_organizations
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION torchling_governance.wf_capture();
 END IF;
END $$;
CREATE OR REPLACE TRIGGER wf_order AFTER INSERT OR UPDATE OF state ON torchling_governance.work_orders
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.wf_capture();
CREATE OR REPLACE TRIGGER wf_task AFTER INSERT OR UPDATE OF status ON public.tasks
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.wf_capture();
DO $$
DECLARE a record; r record;
BEGIN
 FOR a IN SELECT id,space_id FROM torchling_governance.ai_organizations LOOP
  PERFORM torchling_governance.wf_init(a.id);
  FOR r IN SELECT id,state FROM torchling_governance.work_orders WHERE space_id=a.space_id AND state<>'approved' LOOP
   PERFORM torchling_governance.wf_track(a.id,'order/'||r.id,'order','工作单 · '||right(r.id::text,6),
   CASE r.state WHEN 'pending_review' THEN 'waiting_review' WHEN 'returned' THEN 'blocked' ELSE 'pending' END);
  END LOOP;
  FOR r IN SELECT id,status FROM public.tasks WHERE "spaceId"=a.space_id AND status NOT IN ('completed','cancelled','canceled') LOOP
   PERFORM torchling_governance.wf_track(a.id,'task/'||r.id,'task','Bot 任务 · '||right(r.id,6),
   CASE r.status WHEN 'running' THEN 'running' WHEN 'failed' THEN 'blocked' ELSE 'pending' END);
  END LOOP;
 END LOOP;
END $$;
REVOKE ALL ON torchling_governance.ai_org_internal_workflows,torchling_governance.ai_org_workflow_task_states,
 torchling_governance.workflow_access_events FROM PUBLIC,rakazo_app;
REVOKE ALL ON FUNCTION torchling_governance.wf_immutable(),torchling_governance.wf_init(uuid),
 torchling_governance.wf_track(uuid,text,text,text,text),torchling_governance.wf_capture(),
 torchling_governance.wf_result(text,text,text,text,int,text,jsonb) FROM PUBLIC,rakazo_app;
COMMIT;
