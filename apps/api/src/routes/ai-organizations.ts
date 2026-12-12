import type { Actor } from "@rakazo/contracts";
import { BOT_TEMPLATES, ClientError } from "@rakazo/core";
import { runAsTenant, companyPolicyOrg, companyWorkspaceOrg, createPrivateAiTeam, type PrismaClient } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../http/request-body-limit.js";

const field = (max: number) => z.string().trim().min(1).max(max).refine(s=>!s.includes("\0"));
const create = z.strictObject({action:z.literal("create"),requestId:z.uuid(),kind:z.enum(["evolution","coding","custom"]),
  name:field(60),charter:field(4000),members:z.array(z.strictObject({template:field(20),name:field(80).optional()})).min(1).max(16)});
const draft = z.strictObject({action:z.literal("propose"),id:z.uuid(),revision:z.int().positive(),charter:field(4000)});
const commands = z.discriminatedUnion("action",[create,draft]);
type Team={id:string;name:string;space:string;leader:string;charter:string;kind:string;revision:number;members:{id:string;name:string;template:string}[];retrospective?:{workflow:string;node:string;reason:string;failures:number;lastFailure:string;laterCompletions:number}[];pending:{id:string;charter:string}|null};

export function mountAiOrganizations(app:Hono,db:PrismaClient,origin:string,sessionFor:(r:Request)=>Promise<{actor:Actor}|null>) {
  if(!companyWorkspaceOrg())return;
  const path="/api/v1/torchling/ai-organizations";
  app.use(path,requestBodyLimit(32000));
  app.on(["GET","POST"],path,async c=>{
    c.header("Cache-Control","private, no-store");
    const session=await sessionFor(c.req.raw);
    if(!session)return c.json({error:"请先登录"},401);
    const {actor}=session;
    const writing=c.req.method==="POST";
    if(writing && (c.req.header("origin")!==origin || c.req.header("content-type")?.split(";")[0]!=="application/json"))return c.json({error:"请求来源无效"},403);
    const parsed=writing ? commands.safeParse(await c.req.json().catch(()=>null)):null;
    if(parsed && !parsed.success)return c.json({error:"请检查组织名称、纲领和成员"},400);
    const op=parsed?.data;
    try {
      const result=await db.$transaction(async tx=>{
        const org=await companyPolicyOrg(tx,actor);
        const uid=actor.userId;
        if(!org)throw new ClientError("FORBIDDEN","当前账号无法管理私人组织");
        if(op?.action==="create")return {id:await createPrivateAiTeam(tx,org,uid,op)};
        if(op?.action==="propose"){
          const [change]=await tx.$queryRaw<{id:string}[]>`INSERT INTO torchling_governance.ai_org_changes(ai_org,author,base_revision,charter)
            SELECT id,owner_id,revision,${op.charter} FROM torchling_governance.ai_organizations
            WHERE id=${op.id}::uuid AND org=${org} AND owner_id=${uid} AND revision=${op.revision} RETURNING id`;
          if(!change)throw new ClientError("CONFLICT","组织状态已更新，请刷新后重试");
          return change;
        }
        const items=await tx.$queryRaw<Team[]>`SELECT a.id,a.name,a.space_id AS space,a.leader,a.charter,a.kind,a.revision,
          (SELECT coalesce(jsonb_agg(jsonb_build_object(
              'workflow',x.workflow,'node',x.title,'reason',x.issue,'failures',x.failures,
              'lastFailure',x.last_failure,'laterCompletions',x.later_completions
            ) ORDER BY x.last_failure DESC),'[]'::jsonb) FROM (
              SELECT DISTINCT ON (h.last_failure,h.draft_id,h.node)
                coalesce(r.definition->>'name','未命名工作流') AS workflow,
                coalesce(n.elem->>'name','未命名节点') AS title,
                h.failures,h.last_failure,h.draft_id,h.node,
                CASE WHEN w.reason LIKE '交付表格%金额%不符%' THEN '金额校验未通过'
                  WHEN w.reason LIKE '指定的自训技能不可用%' THEN '技能或岗位授权不匹配'
                  ELSE '节点执行未通过' END AS issue,
                (SELECT count(*) FROM torchling_governance.workflow_instances ni
                  JOIN torchling_governance.workflow_node_runs nw ON nw.instance=ni.id
                  WHERE ni.org=a.org AND ni.owner_id=a.owner_id AND ni.space_id=a.space_id
                    AND ni.draft_id=h.draft_id AND nw.node=h.node AND nw.state='completed'
                    AND nw.updated_at>h.last_failure) AS later_completions
              FROM (
                SELECT i.draft_id,f.node,count(DISTINCT i.id) AS failures,max(f.updated_at) AS last_failure,
                  (array_agg(i.id ORDER BY f.updated_at DESC,i.id))[1] AS last_id
                FROM torchling_governance.workflow_instances i
                JOIN torchling_governance.workflow_node_runs f ON f.instance=i.id
                WHERE i.org=a.org AND i.owner_id=a.owner_id AND i.space_id=a.space_id
                  AND f.state='failed' AND f.updated_at>=now()-interval '30 days'
                GROUP BY i.draft_id,f.node ORDER BY last_failure DESC,i.draft_id,f.node LIMIT 5
              ) h
              JOIN torchling_governance.workflow_instances wi ON wi.id=h.last_id
              JOIN torchling_governance.workflow_node_runs w ON w.instance=h.last_id AND w.node=h.node
              JOIN torchling_governance.workflow_releases r ON r.org=wi.org AND r.owner_id=wi.owner_id
                AND r.space_id=wi.space_id AND r.draft_id=wi.draft_id AND r.revision=wi.revision
              LEFT JOIN LATERAL jsonb_array_elements(r.definition->'nodes') n(elem) ON n.elem->>'id'=h.node::text
              ORDER BY h.last_failure DESC,h.draft_id,h.node
            ) x) AS retrospective,
          '[]'::jsonb AS members,
          (SELECT jsonb_build_object('id',d.id,'charter',d.charter) FROM torchling_governance.ai_org_changes d
           WHERE d.ai_org=a.id AND d.author=${uid} AND d.base_revision=a.revision AND d.approved_at IS NULL ORDER BY d.created_at DESC LIMIT 1) AS pending
          FROM torchling_governance.ai_organizations a JOIN public.spaces s ON s.id=a.space_id AND s."deletingAt" IS NULL
          WHERE a.org=${org} AND a.owner_id=${uid} ORDER BY a.is_default DESC,a.created_at`;
        return {items,templates:BOT_TEMPLATES.filter(t=>t.profile && t.id!=="BOT-001").map(t=>({id:t.id,name:t.name,role:t.profile!.role.name,skills:t.profile!.recommendedSkills.map(s=>s.name),workflow:t.profile!.workflow}))};
      });
      if ("items" in result && result.items) {
        for (const team of result.items) {
          team.members = await runAsTenant({ userId: actor.userId, spaceId: team.space }, () =>
            db.$queryRaw<Team["members"]>`SELECT b.id,b.name,m.template_id AS template
              FROM torchling_governance.ai_organizations a JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id
              JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id
              JOIN public.space_members sm ON sm."spaceId"=a.space_id AND sm."userId"=a.owner_id
              JOIN torchling_governance.visible_workspaces(${companyWorkspaceOrg()},${actor.userId}) w
                ON w.id=a.space_id AND w.kind='ai-organization'
              WHERE a.id=${team.id}::uuid AND a.owner_id=${actor.userId} AND a.space_id=${team.space}
                AND b."archivedAt" IS NULL ORDER BY (b.id=a.leader) DESC,b.name`,
          );
        }
      }
      return c.json(result);
    } catch(e) {
      if(e instanceof ClientError)return c.json({error:e.message},e.kind==="FORBIDDEN"?403:e.kind==="CONFLICT"?409:400);
      throw e;
    }
  });
}
