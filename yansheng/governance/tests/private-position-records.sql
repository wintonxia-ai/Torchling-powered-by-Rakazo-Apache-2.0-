-- Local integration check. All changes, including the sample Bot, are rolled back.
BEGIN;
DO $test$
DECLARE
  h torchling_governance.personal_workspaces%ROWTYPE;
  testbot text := gen_random_uuid()::text;
  initial_count integer;
  first_created timestamptz;
BEGIN
  SELECT * INTO STRICT h FROM torchling_governance.personal_workspaces
    WHERE uid='review-user' AND org='review-org' FOR UPDATE;
  SELECT count(*) INTO initial_count FROM torchling_governance.bot_role_proposals;
  INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt","crossSpaceCommunication")
    VALUES(testbot,h.space,h.uid,'任职记录验收','#0e7490',now(),false);
  UPDATE torchling_governance.personal_workspaces SET main_bot=testbot WHERE space=h.space AND uid=h.uid;
  IF NOT EXISTS (SELECT FROM torchling_governance.private_position_records WHERE bot=testbot AND role_id='ROLE-001' AND active AND created_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Missing default main appointment';
  END IF;
  UPDATE torchling_governance.personal_workspaces SET main_bot=h.main_bot WHERE space=h.space AND uid=h.uid;
  IF EXISTS (SELECT FROM torchling_governance.private_position_records WHERE bot=testbot AND active) THEN
    RAISE EXCEPTION 'Previous main role remained active';
  END IF;
  INSERT INTO torchling_governance.private_bot_positions(bot,owner_id,space_id,roles,revision)
    VALUES(testbot,h.uid,h.space,ARRAY['ROLE-002','ROLE-003'],1);
  SELECT created_at INTO STRICT first_created FROM torchling_governance.private_position_records
    WHERE bot=testbot AND active AND role_id='ROLE-002';
  IF first_created IS NULL OR (SELECT count(*) FROM torchling_governance.private_position_records WHERE bot=testbot AND active) <> 2 THEN
    RAISE EXCEPTION 'Expected two directly effective roles';
  END IF;
  UPDATE torchling_governance.private_bot_positions SET roles=ARRAY['ROLE-003'],revision=2 WHERE bot=testbot;
  IF NOT EXISTS (SELECT FROM torchling_governance.private_position_records WHERE bot=testbot AND role_id='ROLE-002' AND NOT active) THEN
    RAISE EXCEPTION 'Missing cancellation';
  END IF;
  UPDATE torchling_governance.private_bot_positions SET roles=ARRAY['ROLE-002','ROLE-003'],revision=3 WHERE bot=testbot;
  IF NOT EXISTS (SELECT FROM torchling_governance.private_position_records WHERE bot=testbot AND role_id='ROLE-002' AND active AND created_at=first_created)
     OR (SELECT count(*) FROM torchling_governance.bot_role_proposals) <> initial_count THEN
    RAISE EXCEPTION 'Unexpected duplicate appointment or proposal';
  END IF;
END;
$test$;
ROLLBACK;
