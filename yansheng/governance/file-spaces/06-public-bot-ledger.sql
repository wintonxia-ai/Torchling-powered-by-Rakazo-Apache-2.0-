-- Install after file-spaces/05-posts and Stage A. Run as tlowner.
BEGIN;
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
SET LOCAL lock_timeout='4s';
DO $$ BEGIN
 IF current_user<>'tlowner' OR pg_has_role('rakazo_app',current_user,'MEMBER')
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
 THEN RAISE insufficient_privilege; END IF;
END $$;
ALTER TABLE file_spaces DROP CONSTRAINT file_spaces_kind_check,
 ADD CONSTRAINT file_spaces_kind_check CHECK(kind IN ('private','company','project','ai-org','public-bot'));

CREATE TABLE IF NOT EXISTS torchling_governance.a_public_bot_ledger_policies(
 org_id text NOT NULL REFERENCES public.organization,bot_id text NOT NULL REFERENCES public.bots,
 write_mode text NOT NULL DEFAULT 'none' CHECK(write_mode IN ('none','scoped_ledger_write')),
 resource_file_space_id uuid NOT NULL UNIQUE REFERENCES file_spaces,
 allowed_folders text[] NOT NULL DEFAULT '{drafts,ledgers}' CHECK(cardinality(allowed_folders) BETWEEN 1 AND 5
 AND allowed_folders <@ ARRAY['drafts','ledgers','contracts','suppliers','receipts']),
 allowed_extensions text[] NOT NULL DEFAULT '{.md,.csv,.json,.xlsx,.docx,.pdf,.jpg,.jpeg,.png,.webp}',
 max_bytes_per_write int NOT NULL DEFAULT 2097152 CHECK(max_bytes_per_write BETWEEN 1024 AND 5242880),
 approved_by text NOT NULL,approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 version int NOT NULL DEFAULT 1 CHECK(version>0),PRIMARY KEY(org_id,bot_id),
 UNIQUE(org_id,bot_id,resource_file_space_id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.a_public_bot_ledger_writes(
 org_id text NOT NULL,bot_id text NOT NULL,file_space_id uuid NOT NULL,
 entry_id uuid NOT NULL DEFAULT gen_random_uuid(), file_id uuid NOT NULL,
 op text NOT NULL CHECK(op IN ('write_draft','append_ledger','archive_receipt','finalize_draft')),
 actor_user_id text NOT NULL,dm_turn_id text NOT NULL,idempotency_key text NOT NULL,
 content_sha256 text NOT NULL CHECK(content_sha256 ~ '^[0-9a-f]{64}$'),bytes int NOT NULL CHECK(bytes>0),
 sanitized_formula_count int NOT NULL CHECK(sanitized_formula_count>=0),created_at timestamptz NOT NULL,
 request_sha256 text NOT NULL,ledger_key text,columns_json jsonb,row_status text,amount numeric,
 relates_to uuid,receipt_id uuid, fingerprint text, result jsonb NOT NULL,
 PRIMARY KEY(org_id,bot_id,entry_id), UNIQUE(org_id,bot_id,idempotency_key),
 FOREIGN KEY(org_id,bot_id,file_space_id) REFERENCES a_public_bot_ledger_policies(org_id,bot_id,resource_file_space_id),
 FOREIGN KEY(file_space_id,file_id) REFERENCES space_entries(space_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_receipt_once ON a_public_bot_ledger_writes(org_id,bot_id,content_sha256) WHERE op='archive_receipt';
CREATE UNIQUE INDEX IF NOT EXISTS ledger_source_once ON a_public_bot_ledger_writes(org_id,bot_id,receipt_id) WHERE receipt_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ledger_transition_once ON a_public_bot_ledger_writes(org_id,bot_id,relates_to,row_status);
CREATE INDEX IF NOT EXISTS ledger_history ON a_public_bot_ledger_writes(org_id,bot_id,ledger_key,created_at);
CREATE INDEX IF NOT EXISTS ledger_fingerprint ON a_public_bot_ledger_writes(org_id,bot_id,fingerprint) WHERE fingerprint IS NOT NULL;
CREATE OR REPLACE TRIGGER ledger_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON a_public_bot_ledger_writes
 FOR EACH STATEMENT EXECUTE FUNCTION reject_event_change();

-- Approval is bound to a specific immutable draft and a real Wave 5 order.
CREATE TABLE IF NOT EXISTS torchling_governance.a_public_bot_contract_reviews(
 org_id text NOT NULL,bot_id text NOT NULL,draft_id uuid NOT NULL,work_id uuid NOT NULL UNIQUE,
 actor_id text NOT NULL,space_id text NOT NULL,request_id uuid NOT NULL,
 PRIMARY KEY(org_id,bot_id,draft_id), UNIQUE(org_id,actor_id,request_id),
 -- The guarded review op verifies the draft while holding the disk lock.
 -- An FK against the immutable audit would require UPDATE for FOR KEY SHARE.
 FOREIGN KEY(org_id,bot_id) REFERENCES a_public_bot_ledger_policies(org_id,bot_id),
 FOREIGN KEY(org_id,space_id,work_id) REFERENCES work_orders(org,space_id,id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['a_public_bot_ledger_policies','a_public_bot_ledger_writes','a_public_bot_contract_reviews'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON %I FROM PUBLIC,rakazo_app',t);
  EXECUTE format('DROP POLICY IF EXISTS ledger_org ON %I',t);
  EXECUTE format('CREATE POLICY ledger_org ON %I TO tlowner USING (org_id=current_setting(''app.org_id'',true)) WITH CHECK (org_id=current_setting(''app.org_id'',true))',t);
 END LOOP;
END $$;
REVOKE UPDATE,DELETE,TRUNCATE ON a_public_bot_ledger_writes FROM tlowner;

CREATE OR REPLACE FUNCTION torchling_governance.ledger_active(o text,b text,u text) RETURNS boolean
 LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 PERFORM FROM public_bot_resource_spaces r
 JOIN public.bots bot ON bot.id=r.bot AND bot."spaceId"=r.space AND bot."archivedAt" IS NULL
 JOIN public.spaces s ON s.id=r.space AND s."organizationId"=o AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN rakazo_organization_binding k ON k.platform_organization_id=o
 JOIN principals p ON p.organization_id=k.organization_id AND p.bot_id=b AND p.platform='rakazo' AND p.kind='public_ai' AND p.status='active'
 JOIN public_roster a ON a.principal_id=p.principal_id AND a.position_id IS NOT NULL
 JOIN public.member m ON m."organizationId"=o AND m."userId"=u AND m.role IN ('member','admin','owner')
 JOIN public."user" usr ON usr.id=u AND usr."deactivatedAt" IS NULL
 WHERE r.org=o AND r.bot=b FOR SHARE OF bot,p,a,m,usr;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM FROM representative_posts rp JOIN workspace_requests w ON w.id=rp.request AND w.org=o AND w.state='approved' AND w.result_id=b
 WHERE rp.bot=b AND (rp.recipients IS NULL OR u=ANY(rp.recipients) OR w.applicant=u) FOR SHARE OF rp,w;
 RETURN FOUND AND EXISTS(SELECT FROM public_chat_state c WHERE c.org=o AND c.bot=b AND c.reason IS NULL);
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.ledger_configure(o text,b text,reviewer text,x jsonb,expected int) RETURNS jsonb
 LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE disk uuid; p a_public_bot_ledger_policies; folder_name text; mode text:=x->>'writeMode';
BEGIN
 IF mode IS NULL OR mode NOT IN ('none','scoped_ledger_write') OR NOT ledger_active(o,b,reviewer)
 OR NOT EXISTS(SELECT FROM workspace_requests WHERE org=o AND kind='bot' AND result_id=b AND applicant<>reviewer AND state='approved')
 THEN RAISE insufficient_privilege; END IF;
 INSERT INTO file_spaces(org,kind,native,name)
 SELECT o,'public-bot',r.space,left(bot.name,120) FROM public_bot_resource_spaces r JOIN public.bots bot ON bot.id=r.bot
 WHERE r.org=o AND r.bot=b ON CONFLICT(org,native) DO NOTHING;
 SELECT f.id INTO STRICT disk FROM file_spaces f JOIN public_bot_resource_spaces r ON r.space=f.native AND r.org=f.org
 WHERE f.org=o AND f.kind='public-bot' AND r.bot=b FOR UPDATE OF f;
 SELECT * INTO p FROM a_public_bot_ledger_policies WHERE org_id=o AND bot_id=b FOR UPDATE;
 IF coalesce(p.version,0) IS DISTINCT FROM expected THEN RAISE serialization_failure; END IF;
 INSERT INTO a_public_bot_ledger_policies(org_id,bot_id,resource_file_space_id,write_mode,allowed_folders,max_bytes_per_write,approved_by)
 VALUES(o,b,disk,mode,ARRAY(SELECT jsonb_array_elements_text(coalesce(x->'allowedFolders','["drafts","ledgers"]'))),
 coalesce((x->>'maxBytesPerWrite')::int,2097152),reviewer)
 ON CONFLICT(org_id,bot_id) DO UPDATE SET write_mode=excluded.write_mode,allowed_folders=excluded.allowed_folders,
 max_bytes_per_write=excluded.max_bytes_per_write,approved_by=reviewer,approved_at=clock_timestamp(),version=a_public_bot_ledger_policies.version+1
 RETURNING * INTO p;
 FOREACH folder_name IN ARRAY ARRAY['drafts','ledgers','finalized','contracts','suppliers'] LOOP
  IF folder_name=ANY(p.allowed_folders) OR folder_name='finalized' THEN
   INSERT INTO space_entries(space_id,name,folder,created_by) VALUES(disk,folder_name,true,'bot:'||b) ON CONFLICT DO NOTHING;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('version',p.version,'spaceId',disk,'writeMode',mode);
END $$;

-- Preserve the existing application snapshot and the independent approver checks.
CREATE OR REPLACE FUNCTION torchling_governance.workspace_submit(sid text, rid uuid, k text, src text, snap jsonb,
 people text[], why text, epoch bigint, prior uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h record; b record;
BEGIN
 SELECT * INTO h FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' OR k NOT IN ('project','bot') OR length(btrim(coalesce(why,''))) NOT BETWEEN 1 AND 500
 OR people IS NULL OR cardinality(people)>100 OR array_ndims(people)>1 OR cardinality(people)<>(SELECT count(DISTINCT uid) FROM unnest(people) uid)
 OR EXISTS(SELECT FROM unnest(people) x WHERE x=h.user_id OR NOT EXISTS(
   SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=h.org_id
   AND u.id=x AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member') FOR SHARE OF m,u))
 THEN RETURN false; END IF;
 IF prior IS NOT NULL AND NOT EXISTS(SELECT FROM torchling_governance.workspace_requests
   WHERE id=prior AND org=h.org_id AND applicant=h.user_id AND state='rejected' AND kind=k AND source=src FOR SHARE)
 THEN RETURN false; END IF;
 IF k='bot' THEN
   IF epoch IS NOT NULL THEN RETURN false; END IF;
   SELECT x.name,x.color,x."avatarSet" INTO b FROM public.bots x
   JOIN torchling_governance.personal_workspaces p ON p.space=x."spaceId" AND p.uid=x."userId"
   WHERE p.org=h.org_id AND p.space=h.scope_id AND p.uid=h.user_id AND x.id=src AND x."archivedAt" IS NULL FOR SHARE OF x,p;
   IF NOT FOUND OR NOT torchling_governance.post_candidate(h.org_id,h.user_id,src,NULL)
    OR length(btrim(coalesce(snap->>'postName',''))) NOT BETWEEN 1 AND 160
    OR length(btrim(coalesce(snap#>>'{guide,responsibilities}',''))) NOT BETWEEN 1 AND 3000
    OR length(btrim(coalesce(snap->>'brief',''))) NOT BETWEEN 1 AND 8000
    OR coalesce(snap->>'skills','')<>'' OR coalesce(snap->'skillIds','[]')<>'[]'::jsonb THEN RETURN false; END IF;
   -- The public definition comes from this application. Never copy private instructions or skills.
   snap:=jsonb_build_object('ledger',coalesce(snap->'ledger','{"writeMode":"none"}'::jsonb),'name',btrim(snap->>'postName'),'sourceName',b.name,'direct',true,
    'description',snap#>>'{guide,responsibilities}','instructions',why,'color',b.color,'avatarSet',b."avatarSet")||jsonb_build_object('representative',true,'brief',snap->>'brief','skills',snap->>'skills',
      'guide',snap->'guide','skillIds',snap->'skillIds','recipients',CASE WHEN cardinality(people)>0 THEN people END);
 ELSIF epoch IS NOT NULL AND NOT EXISTS(SELECT FROM torchling_governance.lock_workspace_source(h.org_id,h.user_id,src,epoch,NULL))
 THEN RETURN false;
 ELSIF epoch IS NULL AND (snap->>'origin' IS DISTINCT FROM 'proposal' OR length(btrim(coalesce(snap->>'name','')))=0 OR src IS DISTINCT FROM 'proposal:['||to_json(h.user_id)::text||','||to_json(lower(snap->>'name'))::text||']') THEN RETURN false;
 END IF;
 INSERT INTO torchling_governance.workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,authority_epoch,prior_id)
 VALUES(rid,h.org_id,h.user_id,k,src,snap,people,why,epoch,prior);
 RETURN true;
END $$;

-- Shared decision gate. The UI reads this for the current session and every decision rechecks it.
CREATE OR REPLACE FUNCTION torchling_governance.workspace_decide(sid text,rid uuid,decision text,why text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h record; w torchling_governance.workspace_requests%ROWTYPE; dest text; result text; v jsonb; receivers text[];
BEGIN
 SELECT * INTO h FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' OR decision IS NULL OR decision NOT IN ('approved','rejected','withdrawn')
   OR (decision='rejected' AND length(btrim(coalesce(why,''))) NOT BETWEEN 1 AND 500) THEN RETURN NULL; END IF;
 SELECT * INTO w FROM torchling_governance.workspace_requests WHERE id=rid AND org=h.org_id FOR UPDATE;
 IF NOT FOUND OR (decision='withdrawn' AND w.applicant<>h.user_id)
   OR (decision<>'withdrawn' AND (NOT h.admin OR w.applicant=h.user_id OR (w.kind='bot' AND cardinality(w.audience)>0 AND NOT (h.user_id=ANY(w.audience))))) THEN RETURN NULL; END IF;
 IF w.kind='bot' AND decision IN ('approved','rejected')
   AND NOT torchling_governance.workspace_bot_approver(sid) THEN RETURN NULL; END IF;
 IF w.state<>'pending' THEN RETURN '{"conflict":true}'::jsonb; END IF;
 IF decision='approved' THEN
   PERFORM FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=h.org_id
   AND u.id=ANY(array_append(w.audience,w.applicant)) AND m.role IN ('member','admin','owner')
   AND u."deactivatedAt" IS NULL ORDER BY u.id FOR SHARE OF m,u;
   IF EXISTS(SELECT FROM unnest(array_append(w.audience,w.applicant)) x WHERE NOT EXISTS(
     SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=h.org_id
     AND u.id=x AND m.role IN ('member','admin','owner') AND u."deactivatedAt" IS NULL)) THEN RETURN NULL; END IF;
   result:=gen_random_uuid()::text; v:=w.snapshot;
   IF w.kind='project' THEN
     IF v->>'origin' IS DISTINCT FROM 'proposal' AND NOT EXISTS (SELECT FROM
        torchling_governance.lock_workspace_source(h.org_id,w.applicant,w.source,w.authority_epoch,w.id))
     THEN RETURN NULL; END IF;
     INSERT INTO public.spaces(id,"organizationId",name,"createdByUserId") VALUES(result,h.org_id,v->>'name',w.applicant);
     INSERT INTO public.space_members(id,"organizationId","spaceId","userId",role,"createdAt")
      SELECT gen_random_uuid()::text,h.org_id,result,x,CASE WHEN x=w.applicant THEN 'owner' ELSE 'member' END,now()
      FROM unnest(array_append(w.audience,w.applicant)) x;
   ELSE
     PERFORM FROM torchling_governance.personal_workspaces p JOIN public.bots b ON p.space=b."spaceId" AND p.uid=b."userId"
      WHERE p.org=h.org_id AND p.uid=w.applicant AND b.id=w.source AND b."archivedAt" IS NULL FOR SHARE OF b,p;
     IF NOT FOUND OR v->>'representative' IS DISTINCT FROM 'true' THEN RETURN NULL; END IF;
     IF NOT torchling_governance.post_candidate(h.org_id,w.applicant,w.source,w.id) THEN RETURN NULL; END IF;
     -- Human enrolment is administered separately. Do not create orphan copies.
     IF NOT EXISTS(SELECT FROM torchling_governance.rakazo_organization_binding ob
        JOIN torchling_governance.principals p ON p.organization_id=ob.organization_id
        WHERE ob.platform_organization_id=w.org AND p.platform='rakazo' AND p.kind='human'
          AND p.platform_account_id=w.applicant AND p.status='active' FOR SHARE OF ob,p)
     THEN RETURN '{"missingOwner":true}'::jsonb; END IF;
     dest:=torchling_governance.reserve_public_bot_space(h.org_id,result);
     INSERT INTO public.bots(id,"spaceId","userId",name,description,instructions,color,"avatarSet","updatedAt","crossSpaceCommunication","dailyCheckIns","fleetManagement")
      SELECT result,dest,w.applicant,b.name,b.description,b.instructions,b.color,b."avatarSet",now(),false,false,false
      FROM jsonb_populate_record(NULL::public.bots,v) b;
     INSERT INTO public.threads(id,"spaceId","userId","botId") VALUES(gen_random_uuid()::text,dest,w.applicant,result);
     IF jsonb_typeof(v->'guide')='object' THEN
       INSERT INTO torchling_governance.public_bot_guides(bot,responsibilities,collaboration,example,revision)
        VALUES(result,coalesce(v#>>'{guide,responsibilities}',''),coalesce(v#>>'{guide,collaboration}',''),coalesce(v#>>'{guide,example}',''),1);
     END IF;
     IF cardinality(w.audience)>0 THEN receivers:=w.audience; END IF;
     INSERT INTO torchling_governance.representative_posts(bot,request,brief,skills,recipients)
      VALUES(result,rid,coalesce(v->>'brief',''),coalesce(v->>'skills',''),receivers);
   END IF;
 END IF;
 UPDATE torchling_governance.workspace_requests SET state=decision,decision_reason=CASE WHEN decision='rejected' THEN btrim(why) END,
 result_id=result,decided_by=h.user_id,decided_at=clock_timestamp() WHERE id=rid;
 IF decision='approved' AND w.kind='bot' THEN
   PERFORM torchling_governance.register_public_post(rid);
   IF v#>>'{ledger,writeMode}'='scoped_ledger_write' THEN
    PERFORM set_config('app.org_id',h.org_id,true);
    PERFORM torchling_governance.ledger_configure(h.org_id,result,h.user_id,v->'ledger',0);
   END IF;
 END IF;
 RETURN jsonb_build_object('id',rid,'state',decision,'result',result);
END $$;
REVOKE ALL ON FUNCTION torchling_governance.workspace_submit(text,uuid,text,text,jsonb,text[],text,bigint,uuid),
 torchling_governance.workspace_decide(text,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.workspace_submit(text,uuid,text,text,jsonb,text[],text,bigint,uuid),
 torchling_governance.workspace_decide(text,uuid,text,text) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.ledger_cell(raw text) RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
 WITH v AS (SELECT regexp_replace(raw,E'[\001-\010\013\014\016-\037\177]','','g') s)
 SELECT CASE WHEN s ~ E'^[ \n]*[\t\r]' OR (s ~ '^[[:space:]﻿]*[=+@-]' AND s !~ '^[+-]?[0-9]+([.][0-9]+)?$')
 THEN chr(39)||s ELSE s END FROM v
$$;
CREATE OR REPLACE FUNCTION torchling_governance.ledger_csv(cells jsonb,OUT line text,OUT escaped int)
 LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT string_agg('"'||replace(ledger_cell(coalesce(v,'')),'"','""')||'"',',' ORDER BY n)||E'\r\n',
 count(*) FILTER(WHERE ledger_cell(v) LIKE chr(39)||'%' AND v NOT LIKE chr(39)||'%')::int
 FROM jsonb_array_elements_text(cells) WITH ORDINALITY a(v,n)
$$;

-- Caller owns the disk lock. Each row carries its own audit id; file_id identifies the CSV container.
CREATE OR REPLACE FUNCTION torchling_governance.ledger_apply(o text,b text,actor text,turn text,operation text,x jsonb,human boolean)
 RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE p a_public_bot_ledger_policies; pending_count bigint; disk uuid; budget bigint; dir uuid; folder_name text;
 eid uuid:=gen_random_uuid(); fid uuid; now_at timestamptz:=clock_timestamp(); key_text text:=x->>'idempotencyKey';
 request_hash text:=encode(sha256(convert_to(x::text,'UTF8')),'hex'); previous a_public_bot_ledger_writes;
 target a_public_bot_ledger_writes; nm text:=x->>'fileName'; ext text; stem text; mime text; data bytea;
 k text:=x->>'ledgerKey'; cols jsonb:=x->'columns'; vals jsonb:=x->'row'; st text:=coalesce(x->>'rowStatus','pending');
 related uuid; receipt uuid; fp text; money numeric; next_version int:=1; line text; cells jsonb;
 count_escaped int:=0; result jsonb; locked uuid; digest text; draft_name text;
BEGIN
 IF x IS NULL OR jsonb_typeof(x)<>'object' OR x ?| ARRAY['space','space_id','spaceId','file_space_id','fileSpaceId','path']
 OR key_text IS NULL OR key_text !~ '^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|[a-f0-9]{64})$'
 OR operation IS NULL OR operation NOT IN ('write_draft','archive_receipt','append_ledger','finalize_draft')
 OR (operation='finalize_draft' AND NOT human) THEN RAISE insufficient_privilege; END IF;
 SELECT f.id,f.quota INTO disk,budget FROM file_spaces f JOIN public_bot_resource_spaces r ON r.space=f.native AND r.org=f.org
 WHERE f.org=o AND f.kind='public-bot' AND r.bot=b FOR UPDATE OF f;
 SELECT * INTO p FROM a_public_bot_ledger_policies WHERE org_id=o AND bot_id=b AND resource_file_space_id=disk
 AND write_mode='scoped_ledger_write' FOR UPDATE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO previous FROM a_public_bot_ledger_writes WHERE org_id=o AND bot_id=b AND idempotency_key=key_text;
 IF FOUND THEN
  IF previous.op<>operation OR previous.request_sha256<>request_hash OR (previous.actor_user_id<>actor AND length(key_text)<>64)
  THEN RAISE unique_violation; END IF;
  RETURN previous.result||'{"duplicate":true}'::jsonb;
 END IF;
 IF operation IN ('write_draft','archive_receipt') THEN
  IF operation='archive_receipt' THEN
   IF NOT 'receipts'=ANY(p.allowed_folders) THEN RAISE insufficient_privilege; END IF;
   folder_name:='finalized';
   SELECT u.name,u.mime,u.bytes INTO nm,mime,data FROM own_chat_uploads u
    WHERE u.org=o AND u.bot=b AND u.owner_id=actor AND u.channel='bot' AND u.id=(x->>'uploadId')::uuid;
   IF NOT FOUND OR mime NOT IN ('application/pdf','image/jpeg','image/png','image/webp') THEN RAISE insufficient_privilege; END IF;
   SELECT * INTO previous FROM a_public_bot_ledger_writes WHERE org_id=o AND bot_id=b AND op=operation
    AND content_sha256=encode(sha256(data),'hex');
   IF FOUND THEN
    IF previous.actor_user_id<>actor THEN RETURN '{"duplicate":true,"message":"该单据已登记"}'::jsonb; END IF;
    RETURN previous.result||'{"duplicate":true}'::jsonb;
   END IF;
  ELSE
   folder_name:=x->>'folder';
   IF folder_name IS NULL OR folder_name NOT IN ('drafts','contracts','suppliers') OR NOT folder_name=ANY(p.allowed_folders)
   THEN RAISE insufficient_privilege; END IF;
   CASE lower(substring(nm FROM '[.][^.]+$'))
    WHEN '.md' THEN mime:='text/markdown'; data:=convert_to(x->>'content','UTF8');
    WHEN '.json' THEN mime:='application/json'; data:=convert_to((x->>'content')::jsonb::text,'UTF8');
    WHEN '.csv' THEN
     mime:='text/csv';line:='';
     IF jsonb_typeof(x->'cells') IS DISTINCT FROM 'array' THEN RAISE check_violation; END IF;
     SELECT string_agg(r.line,'' ORDER BY t.n),coalesce(sum(r.escaped),0) INTO line,count_escaped
     FROM jsonb_array_elements(x->'cells') WITH ORDINALITY t(v,n) CROSS JOIN LATERAL ledger_csv(t.v) r;
     data:=convert_to(line,'UTF8');
    ELSE RAISE check_violation;
   END CASE;
   IF x->>'media' IS DISTINCT FROM mime THEN RAISE check_violation; END IF;
  END IF;
  ext:=lower(substring(nm FROM '[.][^.]+$'));
  IF nm IS NULL OR length(nm) NOT BETWEEN 2 AND 120 OR nm<>btrim(nm) OR nm ~ '[/\\[:cntrl:]]|[.][.]|^\.'
   OR ext IS NULL OR NOT ext=ANY(p.allowed_extensions) OR
   (operation='archive_receipt' AND ext NOT IN ('.jpg','.jpeg','.png','.webp','.pdf')) THEN RAISE check_violation; END IF;
  SELECT id INTO STRICT dir FROM space_entries WHERE space_id=disk AND parent_id IS NULL AND name=folder_name AND folder;
  stem:=left(nm,-length(ext));
  WHILE EXISTS(SELECT FROM space_entries WHERE space_id=disk AND parent_id IN
   (SELECT id FROM space_entries WHERE space_id=disk AND folder AND name IN (folder_name,'finalized')) AND lower(name)=lower(nm)) LOOP
   next_version:=next_version+1; nm:=stem||'-v'||next_version||ext;
  END LOOP;
  INSERT INTO space_entries(space_id,parent_id,name,folder,media,content,created_by)
   VALUES(disk,dir,nm,false,mime,data,'bot:'||b) RETURNING id INTO fid;
  k:=NULL;cols:=NULL;st:=NULL;
 ELSE
  IF NOT 'ledgers'=ANY(p.allowed_folders) OR NOT '.csv'=ANY(p.allowed_extensions) THEN RAISE insufficient_privilege; END IF;
  IF operation='finalize_draft' THEN
   related:=(x->>'draftId')::uuid;
   SELECT * INTO target FROM a_public_bot_ledger_writes WHERE org_id=o AND bot_id=b AND entry_id=related AND op='write_draft';
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
   IF EXISTS(SELECT FROM a_public_bot_contract_reviews a WHERE a.org_id=o AND a.bot_id=b AND a.draft_id=related
    AND NOT EXISTS(SELECT FROM work_orders w WHERE w.org=o AND w.id=a.work_id AND w.space_id=a.space_id AND w.state='approved'))
   THEN RAISE insufficient_privilege; END IF;
   SELECT id INTO STRICT locked FROM space_entries WHERE space_id=disk AND folder AND name='finalized';
   UPDATE space_entries SET parent_id=locked,modified=now_at WHERE space_id=disk AND id=target.file_id AND NOT folder
    AND parent_id<>locked AND encode(sha256(content),'hex')=target.content_sha256 RETURNING name INTO draft_name;
   IF NOT FOUND THEN RAISE unique_violation; END IF;
   st:='confirmed'; k:='contracts-'||(x->>'type');
   IF k IS NULL OR k NOT IN ('contracts-purchase','contracts-sale') THEN RAISE check_violation; END IF;
   cols:='["contractNo","counterparty","subject","amount","payment","draftId","sha256"]';
   vals:=jsonb_build_object('contractNo',x->>'contractNo','counterparty',x->>'counterparty','subject',x->>'subject',
    'amount',x->>'amount','payment',x->>'payment','draftId',related,'sha256',target.content_sha256);
  ELSIF st='confirmed' THEN
   IF NOT human THEN RAISE insufficient_privilege; END IF;
   related:=(x->>'confirmsEntryId')::uuid;
   SELECT * INTO target FROM a_public_bot_ledger_writes WHERE org_id=o AND bot_id=b AND entry_id=related AND row_status='pending';
   IF NOT FOUND OR EXISTS(SELECT FROM a_public_bot_ledger_writes WHERE org_id=o AND bot_id=b AND relates_to=related AND row_status='reversal')
   THEN RAISE check_violation; END IF;
   k:=target.ledger_key;cols:=target.columns_json;vals:='{}';
  ELSIF st='reversal' THEN
   related:=(x->>'reversesEntryId')::uuid;
   SELECT * INTO target FROM a_public_bot_ledger_writes WHERE org_id=o AND bot_id=b AND entry_id=related AND ledger_key=k AND row_status='pending';
   IF NOT FOUND OR (NOT human AND target.actor_user_id<>actor)
    OR (NOT human AND EXISTS(SELECT 1 FROM torchling_governance.a_public_bot_ledger_writes
     WHERE org_id=o AND bot_id=b AND relates_to=related AND row_status='confirmed'))
    OR target.amount IS NULL OR target.amount<=0
    OR (vals->>'amount')::numeric IS DISTINCT FROM -target.amount THEN RAISE check_violation; END IF;
  ELSIF st<>'pending' OR x ? 'reversesEntryId' THEN RAISE check_violation;
  END IF;
  IF k IS NULL OR k !~ '^[a-z0-9][a-z0-9_-]{1,48}$' OR jsonb_typeof(cols) IS DISTINCT FROM 'array'
   OR jsonb_typeof(vals) IS DISTINCT FROM 'object' OR jsonb_array_length(cols) NOT BETWEEN 1 AND 64
   OR EXISTS(SELECT FROM jsonb_array_elements_text(cols) t(c) WHERE c IS NULL OR c !~ '^[a-zA-Z一-龥][a-zA-Z0-9_一-龥]{0,63}$'
     OR (NOT vals ? c AND NOT (st='confirmed' AND operation='append_ledger')))
   OR (SELECT count(DISTINCT c) FROM jsonb_array_elements_text(cols) t(c))<>jsonb_array_length(cols)
   OR EXISTS(SELECT FROM jsonb_each(vals) t(c,v) WHERE NOT cols ? c OR jsonb_typeof(v) IN ('object','array'))
   OR (operation<>'finalize_draft' AND k LIKE 'contracts-%') OR (NOT human AND k LIKE 'taobao-%')
  THEN RAISE check_violation; END IF;
  IF k LIKE 'daily-procurement-%' AND st='pending' AND
   (k !~ '^daily-procurement-[0-9]{4}-(0[1-9]|1[0-2])$' OR coalesce(vals->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR right(k,7)<>left(vals->>'date',7) OR coalesce(btrim(vals->>'merchant'),'')='' OR NOT vals ? 'amount')
   THEN RAISE check_violation; END IF;
  IF vals ? 'amount' THEN
   IF coalesce(vals->>'amount','') !~ '^-?[0-9]{1,14}([.][0-9]{1,2})?$' THEN RAISE check_violation; END IF;
   money:=(vals->>'amount')::numeric;
   IF money<0 AND st<>'reversal' THEN RAISE check_violation; END IF;
  END IF;
  IF x ? 'receiptEntryId' THEN
   receipt:=(x->>'receiptEntryId')::uuid;
   IF st<>'pending' OR NOT EXISTS(SELECT FROM a_public_bot_ledger_writes WHERE org_id=o AND bot_id=b AND op='archive_receipt'
     AND entry_id=receipt AND actor_user_id=actor) THEN RAISE insufficient_privilege; END IF;
  END IF;
  IF st='pending' AND money IS NOT NULL AND vals ?& ARRAY['date','merchant'] THEN
   fp:=encode(sha256(convert_to(jsonb_build_array(vals->>'date',money::numeric(18,2),lower(btrim(vals->>'merchant')))::text,'UTF8')),'hex');
   IF NOT coalesce((x->>'confirmSimilar')::boolean,false) AND EXISTS(SELECT FROM a_public_bot_ledger_writes
    WHERE org_id=o AND bot_id=b AND fingerprint=fp AND ledger_key=k)
   THEN RETURN '{"suspectedDuplicate":true,"message":"同日同商户同金额，请先确认是否为另一张单据"}'; END IF;
  END IF;
  folder_name:='ledgers';nm:=k||'.csv';
  SELECT id INTO STRICT dir FROM space_entries WHERE space_id=disk AND parent_id IS NULL AND name=folder_name AND folder;
  SELECT id INTO fid FROM space_entries WHERE space_id=disk AND parent_id=dir AND name=nm AND NOT folder;
  IF fid IS NOT NULL AND NOT EXISTS(SELECT FROM a_public_bot_ledger_writes WHERE org_id=o AND bot_id=b AND ledger_key=k AND columns_json=cols)
  THEN RAISE check_violation; END IF;
  SELECT jsonb_agg(vals->>c ORDER BY n) INTO cells FROM jsonb_array_elements_text(cols) WITH ORDINALITY t(c,n);
  SELECT * INTO line,count_escaped FROM ledger_csv(cells||jsonb_build_array(eid,now_at,actor,turn,b,st,related,receipt,x->>'sourceNote'));
  IF fid IS NULL THEN
   line:=(SELECT r.line FROM ledger_csv(cols||'["_entry_id","_recorded_at","_actor_user_id","_dm_turn_id","_bot_id","_row_status","_relates_to","_receipt_id","_source_note"]'::jsonb) r)||line;
  END IF;
  data:=convert_to(line,'UTF8');
  IF fid IS NULL THEN
   INSERT INTO space_entries(space_id,parent_id,name,folder,media,content,created_by)
   VALUES(disk,dir,nm,false,'text/csv',data,'bot:'||b) RETURNING id INTO fid;
  ELSE
   UPDATE space_entries SET content=content||data,modified=now_at WHERE id=fid AND space_id=disk;
  END IF;
 END IF;
 IF data IS NULL OR octet_length(data) NOT BETWEEN 1 AND p.max_bytes_per_write OR
 (SELECT sum(octet_length(content)) FROM space_entries WHERE space_id=disk)>budget THEN RAISE check_violation; END IF;
 IF st='pending' AND k LIKE 'daily-procurement-%' THEN
  SELECT 1+count(*) INTO pending_count FROM a_public_bot_ledger_writes w
   WHERE w.org_id=o AND w.bot_id=b AND w.ledger_key=k AND w.actor_user_id=actor AND w.row_status='pending'
    AND NOT EXISTS(SELECT FROM a_public_bot_ledger_writes t WHERE t.org_id=o AND t.bot_id=b AND t.relates_to=w.entry_id);
 END IF;
 digest:=encode(sha256(data),'hex');
 result:=jsonb_strip_nulls(jsonb_build_object('entryId',eid,'fileId',fid,'fileName',nm,'folder',folder_name,
 'pendingCount',pending_count,'amount',money,'draftFileId',CASE WHEN operation='finalize_draft' THEN target.file_id END,'draftName',draft_name,'rowStatus',st,'relatesTo',related,'recordedAt',now_at,
 'contentSha256',digest,'bytes',octet_length(data),'sanitizedFormulaCount',count_escaped,'duplicate',false));
 INSERT INTO a_public_bot_ledger_writes(org_id,bot_id,file_space_id,entry_id,file_id,op,actor_user_id,dm_turn_id,
 idempotency_key,request_sha256,content_sha256,bytes,sanitized_formula_count,created_at,ledger_key,columns_json,row_status,
 amount,relates_to,receipt_id,fingerprint,result)
 VALUES(o,b,disk,eid,fid,operation,actor,turn,key_text,request_hash,digest,octet_length(data),count_escaped,now_at,
 k,cols,st,money,related,receipt,fp,result);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.post_ledger_write(o text,b text,op text,x jsonb,sess text DEFAULT NULL,
 turn text DEFAULT NULL,holder text DEFAULT NULL,fence text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor text:=nullif(current_setting('app.user_id',true),''); sp text:=current_setting('app.space_id',true);
 member_role text; manager boolean; p torchling_governance.a_public_bot_ledger_policies; output jsonb;
 v jsonb; digest text; draft uuid; job uuid; contract record; approval torchling_governance.a_public_bot_contract_reviews;
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
  OR o IS DISTINCT FROM current_setting('app.org_id',true) OR actor IS NULL OR sp IS NULL OR op IS NULL
  OR NOT torchling_governance.ledger_active(o,b,actor) THEN RAISE insufficient_privilege; END IF;
 IF sess IS NULL THEN
  IF op NOT IN ('policy','write_draft','append_ledger','archive_receipt') THEN RAISE insufficient_privilege; END IF;
  PERFORM FROM torchling_governance.a_turn_control c JOIN torchling_governance.bot_dm d
   ON c.conversation_id=d.id::text AND d.org=c.org AND d.member_id=c.sender_id AND d.bot=b
   JOIN torchling_governance.bot_dm_turn t ON t.conversation=d.id AND t.seq::text=c.message_id AND t.state='pending'
   JOIN torchling_governance.public_bot_resource_spaces r ON r.org=o AND r.bot=b AND r.space=sp
   WHERE c.org=o AND c.space_id=sp AND c.sender_id=actor AND c.channel='service' AND c.turn_id=turn
    AND turn=c.conversation_id||':'||c.message_id AND c.root_turn=turn AND c.stop_state='active'
    AND c.disposition_id IS NULL AND c.started_at IS NOT NULL AND c.run_ref=holder AND c.access_epoch::text=fence
    FOR SHARE OF c,t;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 ELSE
  member_role:=torchling_governance.org_role(o,sess);
  IF member_role IS NULL THEN RAISE insufficient_privilege; END IF;
  manager:=member_role IN ('admin','owner') OR EXISTS(SELECT FROM torchling_governance.workspace_requests
   WHERE org=o AND kind='bot' AND result_id=b AND state='approved' AND applicant=actor);
  IF NOT manager AND op<>'import' THEN RAISE insufficient_privilege; END IF;
  IF op='configure' THEN
   IF member_role NOT IN ('admin','owner') OR NOT torchling_governance.workspace_bot_approver(sess)
    THEN RAISE insufficient_privilege; END IF;
   RETURN torchling_governance.ledger_configure(o,b,actor,x,(x->>'version')::int);
  END IF;
 END IF;
 SELECT * INTO p FROM torchling_governance.a_public_bot_ledger_policies WHERE org_id=o AND bot_id=b;
 IF op='policy' THEN
  RETURN jsonb_build_object('writeMode',coalesce(p.write_mode,'none'),'version',coalesce(p.version,0),
  'allowedFolders',coalesce(p.allowed_folders,'{}'),'allowedExtensions',coalesce(p.allowed_extensions,'{}'),
  'maxBytesPerWrite',coalesce(p.max_bytes_per_write,2097152));
 END IF;
 IF p.write_mode IS DISTINCT FROM 'scoped_ledger_write' THEN RAISE insufficient_privilege; END IF;
 IF sess IS NULL THEN
  -- A model cannot approve a row. It can only relay an already signed human confirmation.
  IF op='append_ledger' AND x->>'rowStatus'='confirmed' THEN
   SELECT done.result INTO output FROM torchling_governance.a_public_bot_ledger_writes src
    JOIN torchling_governance.a_public_bot_ledger_writes done ON done.org_id=src.org_id AND done.bot_id=src.bot_id
    AND done.relates_to=src.entry_id AND done.row_status='confirmed' AND done.op='append_ledger'
    WHERE src.org_id=o AND src.bot_id=b AND src.actor_user_id=actor AND src.entry_id=(x->>'confirmsEntryId')::uuid
    AND src.ledger_key=x->>'ledgerKey';
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
   RETURN output||'{"duplicate":true}'::jsonb;
  END IF;
  IF op='append_ledger' AND x->>'rowStatus'='reversal' AND x ? 'replacement' THEN
   output:=torchling_governance.ledger_apply(o,b,actor,turn,op,x-'replacement',false);
   v:=torchling_governance.ledger_apply(o,b,actor,turn,op,(x->'replacement')||jsonb_build_object(
     'rowStatus','pending','ledgerKey',x->>'ledgerKey','columns',x->'columns','confirmSimilar',true),false);
   RETURN jsonb_build_object('reversal',output,'replacement',v);
  END IF;
  RETURN torchling_governance.ledger_apply(o,b,actor,turn,op,x,false);
 END IF;
 IF op='import' THEN
  output:='[]';
  IF jsonb_array_length(x->'rows') NOT BETWEEN 1 AND 200 THEN RAISE check_violation; END IF;
  FOR v IN SELECT jsonb_array_elements(x->'rows') LOOP
   digest:=encode(sha256(convert_to((v->>'orderNo')||(v->>'subOrderNo')||(v->>'payTime'),'UTF8')),'hex');
   IF digest IS DISTINCT FROM v->>'key' OR v->>'payTime' !~ '^[0-9]{4}-(0[1-9]|1[0-2])-' THEN RAISE check_violation; END IF;
   output:=output||jsonb_build_array(torchling_governance.ledger_apply(o,b,actor,'import:'||digest,'append_ledger',
    jsonb_build_object('idempotencyKey',digest,'ledgerKey','taobao-'||left(v->>'payTime',7),
    'columns','["orderNo","subOrderNo","payTime","product","merchant","category","paid","refund","amount","status"]'::jsonb,
    'row',v-'key'),true));
  END LOOP;
  RETURN jsonb_build_object('receipts',output);
 ELSIF op='confirm' THEN
  IF jsonb_typeof(x->'entries') IS DISTINCT FROM 'array' OR jsonb_array_length(x->'entries') NOT BETWEEN 1 AND 200
  THEN RAISE check_violation; END IF;
  output:='[]';
  FOR v IN SELECT jsonb_array_elements(x->'entries') LOOP
   output:=output||jsonb_build_array(torchling_governance.ledger_apply(o,b,actor,'confirm:'||(v->>'confirmsEntryId'),'append_ledger',
    jsonb_build_object('rowStatus','confirmed','confirmsEntryId',v->>'confirmsEntryId','idempotencyKey',v->>'idempotencyKey'),true));
  END LOOP;
  RETURN jsonb_build_object('receipts',output);
 ELSIF op='correct' THEN
  output:=torchling_governance.ledger_apply(o,b,actor,'correct:'||(x->>'reversesEntryId'),'append_ledger',
   (x-'replacement')||'{"rowStatus":"reversal"}'::jsonb,true);
  v:=torchling_governance.ledger_apply(o,b,actor,'correct:'||(x->>'reversesEntryId'),'append_ledger',
   (x->'replacement')||jsonb_build_object('rowStatus','pending','ledgerKey',x->>'ledgerKey','columns',x->'columns','confirmSimilar',true),true);
  RETURN jsonb_build_object('reversal',output,'replacement',v);
 ELSIF op='drafts' THEN
  SELECT coalesce(jsonb_agg(w.result ORDER BY w.created_at DESC),'[]') INTO output
   FROM torchling_governance.a_public_bot_ledger_writes w JOIN torchling_governance.space_entries e ON e.id=w.file_id
   JOIN torchling_governance.space_entries d ON d.id=e.parent_id WHERE w.org_id=o AND w.bot_id=b AND w.op='write_draft' AND d.name<>'finalized';
  RETURN jsonb_build_object('drafts',output);
 ELSIF op='finalize_draft' THEN
  RETURN torchling_governance.ledger_apply(o,b,actor,'finalize:'||(x->>'draftId'),op,x,true);
 ELSIF op IN ('draft','review') THEN
  draft:=(x->>'draftId')::uuid;
  PERFORM FROM torchling_governance.file_spaces WHERE id=p.resource_file_space_id FOR UPDATE;
  SELECT w.result,e.content,e.media INTO contract FROM torchling_governance.a_public_bot_ledger_writes w
   JOIN torchling_governance.space_entries e ON e.id=w.file_id JOIN torchling_governance.space_entries d ON d.id=e.parent_id
   WHERE w.entry_id=draft AND w.org_id=o AND w.bot_id=b AND w.op='write_draft' AND d.name<>'finalized';
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO approval FROM torchling_governance.a_public_bot_contract_reviews WHERE org_id=o AND bot_id=b AND draft_id=draft;
  IF op='draft' THEN RETURN contract.result||jsonb_build_object('workId',approval.work_id,'requestId',approval.request_id,
    'content',encode(contract.content,'base64'),'media',contract.media); END IF;
  job:=(x->>'workId')::uuid;
  IF NOT EXISTS(SELECT FROM torchling_governance.work_orders w WHERE w.org=o AND w.id=job
    AND w.space_id=sp AND w.creator_id=actor AND w.confirm_id=(x->>'requestId')::uuid AND w.state='open')
  THEN RAISE insufficient_privilege; END IF;
  INSERT INTO torchling_governance.a_public_bot_contract_reviews VALUES(o,b,draft,job,actor,sp,(x->>'requestId')::uuid);
  RETURN jsonb_build_object('workId',job);
 END IF;
 RAISE insufficient_privilege;
END $$;
CREATE OR REPLACE FUNCTION torchling_governance.ledger_receipt_allowed(o text,b text,sess text,n int)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE actor text:=current_setting('app.user_id',true);
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 OR current_setting('app.org_id',true) IS DISTINCT FROM o OR NOT EXISTS(SELECT FROM public.session
  WHERE id=sess AND "userId"=actor AND "expiresAt">timezone('UTC',clock_timestamp())) THEN RETURN false; END IF;
 RETURN ledger_active(o,b,actor) AND EXISTS(SELECT FROM a_public_bot_ledger_policies p JOIN file_spaces f ON f.id=p.resource_file_space_id
 WHERE p.org_id=o AND p.bot_id=b AND p.write_mode='scoped_ledger_write' AND 'receipts'=ANY(p.allowed_folders)
 AND f.native=current_setting('app.space_id',true) AND n BETWEEN 1 AND p.max_bytes_per_write FOR SHARE OF p);
END $$;
REVOKE ALL ON FUNCTION ledger_receipt_allowed(text,text,text,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ledger_receipt_allowed(text,text,text,int) TO rakazo_app;
REVOKE ALL ON FUNCTION ledger_active(text,text,text),ledger_configure(text,text,text,jsonb,int),ledger_csv(jsonb),ledger_cell(text),
 ledger_apply(text,text,text,text,text,jsonb,boolean),post_ledger_write(text,text,text,jsonb,text,text,text,text) FROM PUBLIC,rakazo_app;
GRANT EXECUTE ON FUNCTION post_ledger_write(text,text,text,jsonb,text,text,text,text) TO rakazo_app;
COMMIT;
