-- Explicit opt-in. Set torchling.demo_org and torchling.demo_owner on this connection.
-- No account, membership, role grant, existing Bot or thread is updated.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $seed$
DECLARE
 company text:=current_setting('torchling.demo_org'); owner_key text:=current_setting('torchling.demo_owner');
 center uuid; platform uuid; team torchling_governance.ai_organizations;
 target text; seed jsonb; inserted int:=0;
BEGIN
 IF company='' OR owner_key='' OR NOT EXISTS(SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
   WHERE m."organizationId"=company AND m."userId"=owner_key AND m.role IN ('owner','admin') AND u."deactivatedAt" IS NULL)
   THEN RAISE EXCEPTION 'Missing active demo owner'; END IF;
 INSERT INTO torchling_governance.org_structure_state(org) VALUES(company) ON CONFLICT DO NOTHING;
 PERFORM FROM torchling_governance.org_structure_state WHERE org=company FOR UPDATE;
 IF NOT EXISTS(SELECT FROM torchling_governance.org_departments d JOIN torchling_governance.org_departments p
     ON p.org=d.org AND p.id=d.parent_id AND p.deleted_at IS NULL WHERE d.org=company AND d.deleted_at IS NULL) THEN
  INSERT INTO torchling_governance.org_departments(org,name,composition) VALUES
    (company,'研发中心','mixed'),(company,'产品与交付部','mixed') ON CONFLICT DO NOTHING;
  SELECT id INTO STRICT center FROM torchling_governance.org_departments WHERE org=company AND name='研发中心' AND parent_id IS NULL AND deleted_at IS NULL;
  INSERT INTO torchling_governance.org_departments(org,name,composition,parent_id) VALUES
    (company,'平台架构组','mixed',center),(company,'智能应用组','mixed',center);
  SELECT id INTO STRICT platform FROM torchling_governance.org_departments WHERE org=company AND parent_id=center AND name='平台架构组' AND deleted_at IS NULL;
  INSERT INTO torchling_governance.org_departments(org,name,composition,parent_id) VALUES(company,'可靠性小组','mixed',platform);
  UPDATE torchling_governance.org_structure_state SET revision=revision+1 WHERE org=company;
 END IF;
 SELECT a.* INTO team FROM torchling_governance.ai_organizations a JOIN public.spaces s ON s.id=a.space_id AND s."organizationId"=a.org
  WHERE a.org=company AND a.owner_id=owner_key AND a.is_default AND a.name='我的进化组织'
  AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR UPDATE OF a;
 IF NOT FOUND THEN RETURN; END IF;
 FOR seed IN SELECT * FROM jsonb_array_elements($templates$[
 {
  "template": "BOT-005",
  "name": "核心研发 Bot",
  "color": "#2563eb",
  "description": "负责软件、网站、应用和自动化工具的技术实现。",
  "instructions": "负责软件、网站、应用和自动化工具的技术实现。\n\n工作目标\n依据需求、架构和工程标准交付可运行、可验证的软件成果。\n\n主要工作能力\n- 分析需求、现有代码和技术架构\n- 提出技术实现方案及影响\n- 完成代码、数据库和接口开发\n- 编写测试并修复缺陷\n- 提交代码、版本、部署说明和技术文档\n\n交付成果\n- 源代码和可运行版本\n- 测试结果及缺陷修复记录\n- 技术说明、变更记录和版本信息\n\n决策与行为边界\n- 不擅自改变产品业务逻辑和正式架构标准\n- 不得执行未经授权的生产操作\n- 未经批准不得正式发布\n- 发现需求或架构问题应提出并记录\n\n质量要求\n符合已批准工程标准；代码可审查、可测试、可维护；交付版本和测试证据完整。\n\n典型工作流\n读取需求与工程标准 → 分析代码库 → 提出实现计划 → 开发与测试 → 代码审查 → 提交交付证据",
  "origin": {
   "templateId": "BOT-005",
   "name": "软件开发助手",
   "revision": 1,
   "defaults": {
    "version": 1,
    "workflow": [
     "读取需求与工程标准",
     "分析代码库",
     "提出实现计划",
     "开发与测试",
     "代码审查",
     "提交交付证据"
    ],
    "memory": "empty",
    "requestedApps": []
   },
   "source": "platform",
   "release": "V0.1",
   "maintainer": "炬灵",
   "role": {
    "id": "ROLE-005",
    "name": "软件开发工程师",
    "version": "V1.0"
   },
   "requiredSkills": [],
   "recommendedSkills": [
    {
     "id": "SK-303",
     "name": "软件开发与工程实现",
     "version": "1.0.0"
    },
    {
     "id": "SK-304",
     "name": "软件测试与质量验证",
     "version": "1.0.0"
    }
   ]
  }
 },
 {
  "template": "BOT-007",
  "name": "测试验证 Bot",
  "color": "#c2410c",
  "description": "负责软件和业务成果的独立验证；可承担 PR 审查与质量检查任务。",
  "instructions": "负责软件和业务成果的独立验证；可承担 PR 审查与质量检查任务。\n\n工作目标\n依据需求和验收标准提供客观、可复现的质量证据。\n\n主要工作能力\n- 制定测试方案和测试用例\n- 验证正常路径、异常场景和边界条件\n- 检查权限、安全和数据一致性\n- 记录缺陷、复现条件和影响\n- 验证修复并开展回归测试\n\n交付成果\n- 测试计划和测试记录\n- PR 审查意见\n- 缺陷报告与复现步骤\n- 回归结果和验证结论\n\n决策与行为边界\n- 不得擅自访问真实生产数据\n- 未执行的测试不得描述为通过\n- 不代替产品负责人进行业务验收\n- 不代替有权负责人批准上线\n\n质量要求\n测试范围与结果可追溯；缺陷可复现；结论与实际执行记录一致。\n\n典型工作流\n读取变更与验收标准 → 识别风险 → 执行审查和测试 → 记录证据与缺陷 → 复测 → 形成质量结论",
  "origin": {
   "templateId": "BOT-007",
   "name": "测试与代码审查助手",
   "revision": 1,
   "defaults": {
    "version": 1,
    "workflow": [
     "读取变更与验收标准",
     "识别风险",
     "执行审查和测试",
     "记录证据与缺陷",
     "复测",
     "形成质量结论"
    ],
    "memory": "empty",
    "requestedApps": []
   },
   "source": "platform",
   "release": "V0.1",
   "maintainer": "炬灵",
   "role": {
    "id": "ROLE-007",
    "name": "测试工程师 / 质量验证员",
    "version": "V1.0"
   },
   "requiredSkills": [],
   "recommendedSkills": [
    {
     "id": "SK-304",
     "name": "软件测试与质量验证",
     "version": "1.0.0"
    },
    {
     "id": "SK-303",
     "name": "软件开发与工程实现",
     "version": "1.0.0"
    }
   ]
  }
 },
 {
  "template": "BOT-E01",
  "name": "进化协调官",
  "color": "#805ad5",
  "description": "从获准的交付、纠错和复核记录中找出可验证的改进机会。",
  "instructions": "从获准的交付、纠错和复核记录中找出可验证的改进机会。\n\n工作目标\n从获准的交付、纠错和复核记录中找出可验证的改进机会。\n\n主要工作能力\n- 从获准的交付、纠错和复核记录中找出可验证的改进机会。\n\n交付成果\n- 改进提案、适用范围与验收假设\n\n决策与行为边界\n- 只观察已授权证据，不批准自己的提案。\n\n质量要求\n核对交付结果、来源和适用范围；说明未验证项。\n\n典型工作流\n接收委托 → 核对输入和范围 → 执行本岗位工作 → 提交证据",
  "origin": {
   "templateId": "BOT-E01",
   "name": "进化官",
   "revision": 1,
   "defaults": {
    "version": 1,
    "workflow": [
     "接收委托",
     "核对输入和范围",
     "执行本岗位工作",
     "提交证据"
    ],
    "memory": "empty",
    "requestedApps": []
   },
   "source": "platform",
   "release": "V0.1",
   "maintainer": "炬灵",
   "role": {
    "id": "ROLE-011",
    "name": "进化官",
    "version": "V1.0"
   },
   "requiredSkills": [],
   "recommendedSkills": [
    {
     "id": "SK-003",
     "name": "资料研究与证据核验",
     "version": "1.0.0"
    }
   ]
  }
 }
]$templates$::jsonb) LOOP
   IF EXISTS(SELECT FROM torchling_governance.ai_org_members m JOIN public.bots b ON b.id=m.bot
      WHERE m.ai_org=team.id AND b."archivedAt" IS NULL AND (m.template_id=seed->>'template' OR b.name=seed->>'name')) THEN CONTINUE; END IF;
   target:=gen_random_uuid()::text;
   INSERT INTO public.bots(id,"spaceId","userId",name,description,instructions,color,"updatedAt","fleetManagement","crossSpaceCommunication","dailyCheckIns")
    VALUES(target,team.space_id,owner_key,seed->>'name',seed->>'description',seed->>'instructions',seed->>'color',clock_timestamp(),false,false,false);
   INSERT INTO public.threads(id,"spaceId","userId","botId") VALUES(gen_random_uuid()::text,team.space_id,owner_key,target);
   INSERT INTO public.agent_imports(id,"spaceId","userId","botId",source,created)
    VALUES(gen_random_uuid()::text,team.space_id,owner_key,target,'template',jsonb_build_object('templateOrigin',seed->'origin'));
   PERFORM torchling_governance.team_admit_template(team.id,owner_key,team.space_id,
     jsonb_build_object('bot',target,'name',seed->>'name','template',seed->>'template','role',seed#>>'{origin,role,id}','version',seed#>>'{origin,revision}'),true);
   inserted:=inserted+1;
 END LOOP;
 IF inserted>0 THEN
   UPDATE torchling_governance.ai_organizations SET member_revision=member_revision+1 WHERE id=team.id;
 END IF;
END $seed$;
COMMIT;
