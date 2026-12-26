-- Apply after the column expansion, before enabling topic creation. Use the
-- governance function owner and the owner of public.threads for its policies.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL search_path = pg_catalog, pg_temp;

-- Patch only the verified clauses of the installed functions. Keep deployment
-- specific RBAC, owner, grants, SECURITY DEFINER and search_path intact.
-- Abort the entire patch if the definitions have drifted.
DO $upgrade$
DECLARE
  item record;
  proc regprocedure;
  definition text;
  occurrences integer;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    -- The login trigger must infer the partial unique index after contraction.
    ('bind_main_bot()', 1,
     $old$ON CONFLICT("botId") DO NOTHING$old$,
     $new$ON CONFLICT ("botId") WHERE "botId" IS NOT NULL AND "isHome" = true DO NOTHING$new$),
    ('workbench_lens(text,text,text,text)', 1,
     $old$w.assignment IS NULL AND t."botId"=w.bot$old$,
     $new$w.assignment IS NULL AND t."isHome" = true AND t."botId"=w.bot$new$),
    ('workbench_targets(text,text)', 1,
     $old$(SELECT count(*)::int FROM public.messages x WHERE x."threadId"=t.id AND x.role='bot'
      AND NOT torchling_governance.workbench_hidden('thread',t.id,x.id)
      AND x.seq>coalesce(tr."lastReadSeq",-1)) AS count$old$,
     $new$(count(*) FILTER (WHERE m.role='bot' AND m.seq>coalesce(tr."lastReadSeq",-1))
      OVER ())::int AS count$new$),
    ('workbench_targets(text,text)', 1,
     $old$WHERE i.aid IS NULL AND t."userId"=u$old$,
     $new$WHERE i.aid IS NULL AND t."archivedAt" IS NULL AND t."userId"=u$new$),
    ('workbench_targets(text,text)', 1,
     $old$ORDER BY m.seq DESC LIMIT 1$old$,
     $new$ORDER BY m."createdAt" DESC, m.seq DESC, m.id DESC LIMIT 1$new$),
    ('workbench_change_topic(text,text,text,text,text,text,text,text[],boolean,integer,boolean)', 1,
     $old$WHERE l.thread_id=conv AND l.owned AND ids[1]=anchor$old$,
     $new$JOIN public.threads t ON t.id=conv AND t."botId"=target AND t."spaceId"=l.resource
      AND t."userId"=actor AND t."groupId" IS NULL AND t."helperBotId" IS NULL
      AND t."externalConversationId" IS NULL AND t."archivedAt" IS NULL
    WHERE l.owned AND ids[1]=anchor$new$),
    ('composer_command(text,text,text,jsonb)', 1,
     $old$AND t."helperBotId" IS NULL ORDER BY t."createdAt" DESC LIMIT 1$old$,
     $new$AND t."helperBotId" IS NULL
   AND CASE WHEN NULLIF(cmd->>'threadId', '') IS NOT NULL THEN t.id=cmd->>'threadId' ELSE t."isHome" = true END$new$),
    -- 37 supersedes both member-links and the original studio definition.
    ('team_members(text,uuid,text,jsonb)', 1,
     $old$b.id=t."botId" AND b."archivedAt" IS NULL$old$,
     $new$b.id=t."botId" AND t."isHome" = true AND b."archivedAt" IS NULL$new$),
    ('team_members(text,uuid,text,jsonb)', 1,
     $old$public.threads t WHERE t."botId"=b.id$old$,
     $new$public.threads t WHERE t."isHome" = true AND t."botId"=b.id$new$),
    ('org_studio(text,text,jsonb)', 1,
     $old$public.threads t ON t."botId"=b.id$old$,
     $new$public.threads t ON t."isHome" = true AND t."botId"=b.id$new$),
    ('org_studio(text,text,jsonb)', 2,
     $old$public.threads t WHERE t."botId"=b.id$old$,
     $new$public.threads t WHERE t."isHome" = true AND t."botId"=b.id$new$),
    ('provision_project(text,uuid,text,text,text)', 1,
     $old$public.threads t ON t."botId"=b.id$old$,
     $new$public.threads t ON t."isHome" = true AND t."botId"=b.id$new$)
  ) AS patches(signature, expected, original, replacement)
  LOOP
    proc := ('torchling_governance.' || item.signature)::regprocedure;
    definition := replace(pg_get_functiondef(proc), E'\r\n', E'\n');
    -- Also upgrade databases that installed the first version of this guard.
    IF item.signature='composer_command(text,text,text,jsonb)' THEN
      definition := replace(definition, $prior$AND t."helperBotId" IS NULL
   AND CASE WHEN cmd ? 'threadId' THEN t.id=cmd->>'threadId' ELSE t."isHome" = true END$prior$, item.original);
    END IF;
    occurrences := (length(definition)-length(replace(definition,item.original,'')))/length(item.original);
    IF occurrences=0 AND
       (length(definition)-length(replace(definition,item.replacement,'')))/length(item.replacement)=item.expected
      THEN CONTINUE;
    END IF;
    IF occurrences<>item.expected OR strpos(definition,item.replacement)>0 THEN
      RAISE EXCEPTION 'Unexpected definition of %, expected % matching clause(s)', proc,item.expected;
    END IF;
    EXECUTE replace(definition,item.original,item.replacement);
  END LOOP;
END $upgrade$;

-- Stage A is optional. Keep ordinary in-Space access for rakazo_app while
-- limiting the cross-Space leader exception and the evolution role to Home.
DO $evolution$
DECLARE
  p record;
  guard text;
BEGIN
  FOR p IN SELECT polname, pg_get_expr(polqual,polrelid) AS expr
    FROM pg_policy WHERE polrelid='public.threads'::regclass
     AND polname IN ('evolution_allow_read','evolution_limit_read')
  LOOP
    IF strpos(p.expr,'"isHome"')>0 THEN CONTINUE; END IF;
    guard := CASE WHEN p.polname='evolution_limit_read' THEN '"isHome" = true'
      ELSE '("isHome" = true OR "spaceId"=nullif(current_setting(''app.space_id'',true),''''))' END;
    EXECUTE format('ALTER POLICY %I ON public.threads USING ((%s) AND %s)',p.polname,p.expr,guard);
  END LOOP;
END $evolution$;
COMMIT;
