-- A single, real, local work order for the default evolution team of the enterprise owner.
-- All sample content is public, synthetic and independent of any chat. No accounts or roles are created.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $$
DECLARE a record; key uuid; item uuid;
BEGIN
 FOR a IN SELECT t.*,u.name AS owner_name,b.name AS lead_name
 FROM torchling_governance.ai_organizations t
 JOIN public.member m ON m."userId"=t.owner_id AND m."organizationId"=t.org AND m.role='owner'
 JOIN public."user" u ON u.id=t.owner_id AND u."deactivatedAt" IS NULL
 JOIN public.bots b ON b.id=t.leader AND b."spaceId"=t.space_id AND b."archivedAt" IS NULL
 WHERE t.is_default AND t.kind='evolution' AND t.name='我的进化组织' LOOP
  key:=md5('torchling-evolution-onboarding/'||a.id)::uuid;
  item:=md5('torchling-evolution-work/'||a.id)::uuid;
  INSERT INTO torchling_governance.work_orders(id,org,space_id,creator_id,creator_name,confirm_id,
  preview_revision,preview_digest,default_bot_id,command_hash,title,objective,scope,deliverable,criteria,
  lead_bot_id,lead_bot_name,reviewer_id,reviewer_name)
  VALUES(item,a.org,a.space_id,a.owner_id,a.owner_name,key,1,md5(key::text),a.leader,md5(item::text),
    '进化周报 · 验证交付清单','梳理本周改进建议，完成独立复核','本组织内部流程',
    '验证记录与交付清单','验证结论可追溯，明确下一步负责人',a.leader,a.lead_name,a.owner_id,a.owner_name)
  ON CONFLICT DO NOTHING;
  UPDATE torchling_governance.ai_org_workflow_task_states SET title='进化周报 · 验证交付清单',status='running'
    WHERE team=a.id AND task_id='order/'||item AND revision=1 AND status='pending';
 END LOOP;
END $$;
COMMIT;
