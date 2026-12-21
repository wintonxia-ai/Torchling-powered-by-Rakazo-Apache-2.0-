-- Only the dedicated integration fixture executes this file after its OID
-- and template0 provenance have been checked. No production snapshot.
BEGIN;
DO $$
BEGIN
  IF current_database() !~ '^torchling_window_[a-f0-9]{20}$'
     OR current_setting('wave1.fixture_oid')::oid IS DISTINCT FROM
       (SELECT oid FROM pg_database WHERE datname=current_database() AND oid>16384)
     OR session_user <> 'tlowner' OR current_user <> session_user THEN
    RAISE EXCEPTION 'fixture only';
  END IF;
END
$$;
CREATE SCHEMA torchling_governance;
CREATE SCHEMA graphile_worker;
CREATE TABLE public.organization(id text PRIMARY KEY);
CREATE TABLE public."user"(id text PRIMARY KEY,email text NOT NULL,"deactivatedAt" timestamptz);
CREATE TABLE public.member(id text PRIMARY KEY,"userId" text,"organizationId" text,role text);
CREATE TABLE public.bots(id text PRIMARY KEY,"spaceId" text,"archivedAt" timestamptz);
CREATE TABLE public.spaces(id text PRIMARY KEY,"organizationId" text,"pausedAt" timestamptz,"deletingAt" timestamptz);
CREATE TABLE public.runs(id text,"threadId" text);
CREATE TABLE graphile_worker._private_tasks(id int,identifier text);
CREATE TABLE graphile_worker._private_jobs(task_id int,key text,payload json);
SET LOCAL search_path=torchling_governance,public;
CREATE TABLE company_workspaces(org text PRIMARY KEY);
CREATE TABLE router_versions(org text NOT NULL,version text NOT NULL,source text NOT NULL,digest text NOT NULL,PRIMARY KEY(org,version));
CREATE TABLE skill_center_guides(org text,digest text,title text,content text,PRIMARY KEY(org,digest));
CREATE TABLE bot_dm(id uuid PRIMARY KEY,org text,bot text,member_id text);
CREATE TABLE bot_dm_turn(seq bigint PRIMARY KEY,conversation uuid,nonce uuid,prompt text,created_at timestamptz,answer text,model_connection text,state text DEFAULT 'pending');
CREATE TABLE fixture_catalog(org text,space text,bot text,catalog text);
CREATE VIEW public_bot_catalog AS SELECT org,space,bot,catalog FROM fixture_catalog;
CREATE TABLE engineering_requests(turn_seq bigint);
CREATE TABLE task_delegations(engineering_turn bigint);
CREATE TABLE router_plans(run_key text,conversation text,message_ref text);
INSERT INTO public.organization VALUES('tl3-local');
INSERT INTO company_workspaces VALUES('tl3-local');
INSERT INTO public."user" SELECT 'm'||i,'tester'||i||'@example.invalid',NULL FROM generate_series(1,13) i;
INSERT INTO public.member SELECT 'membership-'||id,id,'tl3-local','member' FROM public."user";
INSERT INTO public.spaces VALUES('fixture-space','tl3-local');
INSERT INTO public.bots VALUES('fixture-bot','fixture-space');
INSERT INTO fixture_catalog VALUES('tl3-local','fixture-space','fixture-bot','local-shared');
INSERT INTO bot_dm
  SELECT ('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'tl3-local','fixture-bot','m'||i FROM generate_series(1,6) i;
INSERT INTO bot_dm_turn(seq,conversation,nonce,prompt,created_at)
 SELECT i,('00000000-0000-4000-8000-'||lpad((i%6+1)::text,12,'0'))::uuid,('00000000-0000-4000-8000-'||lpad((i+100)::text,12,'0'))::uuid,
 'offline fixture '||i, timestamptz '2026-12-14 00:00:00+00'+i*interval '1 second'
 FROM generate_series(1,14) i WHERE i NOT IN (5,6);
INSERT INTO graphile_worker._private_tasks VALUES(1,'bot_dm');
COMMIT;
