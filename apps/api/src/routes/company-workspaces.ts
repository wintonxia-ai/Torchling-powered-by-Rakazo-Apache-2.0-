import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { companyWorkspaceOrg, runAsSystem, type Pool, type PrismaClient } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { publicBotGuideFields } from "./company-bot-guide.js";
import { chatModel } from "./company-chat-model.js";
import { pushMainBot } from "./company-main-bot.js";
import { accountUsage } from "./company-account-usage.js";
import { requestBodyLimit } from "../http/request-body-limit.js";

const path = "/api/v1/torchling/workspaces";
const key = z.string().trim().min(1).max(160);
const members = z.array(key).max(100);
const reason = z.string().trim().min(1).max(500);
const command = z.discriminatedUnion("action", [
  z.strictObject({action:z.literal("setMainBot"),bot:key}),
  z.strictObject({action:z.literal("pushMainBot"),bot:key,recipient:key,nonce:z.uuid(),revision:z.number().int().positive()}),
  z.strictObject({action:z.literal("chatModel"),bot:key,connection:key.nullable()}),
  z.strictObject({ action: z.literal("selectPost"), bot: key, selected: z.boolean() }),
  z.strictObject({
    action: z.literal("project"),
    project: key.optional(),
    name: key,
    members,
    reason,
  }),
  z.strictObject({
    action: z.literal("bot"),
    bot: key,
    reason,
    brief: z.string().trim().max(8000).default(""),
    guide: publicBotGuideFields.optional(),
    skillIds: z.array(key).max(25).default([]),
  }),
  z.strictObject({
    action: z.literal("configure"),
    bot: key,
    revision: z.number().int().positive(),
    instructions: z.string().max(32000),
    skills: z.string().max(8000),
    brief: z.string().max(8000),
    recipients: members.nullable(),
  }),
  z.strictObject({ action: z.literal("decide"), id: z.uuid(), approve: z.boolean() }),
  z.strictObject({ action: z.literal("share"), space: key, members }),
]);
type Tx = Pick<Pool, "query">;
class Denied extends Error {
  constructor(
    message: string,
    readonly status: 403 | 404 | 409 = 403,
  ) {
    super(message);
  }
}
async function lockMembers(tx: Tx, org: string, ids: string[]) {
  const unique = [...new Set(ids)].sort();
  const r = await tx.query(
    `SELECT m."userId",m.role FROM public.member m JOIN public."user" u ON u.id=m."userId"
    WHERE m."organizationId"=$1 AND m."userId"=ANY($2::text[]) AND m.role IN ('member','owner','admin')
    AND u."deactivatedAt" IS NULL ORDER BY m."userId" FOR SHARE OF m,u`,
    [org, unique],
  );
  if (r.rows.length !== unique.length) throw new Denied("所选人员须为在职组织成员");
  return r.rows;
}
async function lead(tx: Tx, org: string, user: string, project: string, epoch?: string) {
  const r = await tx.query(
    `SELECT s.authority_epoch FROM torchling_governance.project_sources s
    JOIN torchling_governance.principals p ON p.principal_id=s.owner_id
    WHERE s.project_id=$3 AND torchling_governance.workspace_lead($1,$2,$3,$4) FOR SHARE OF s,p`,
    [org, user, project, epoch ?? null],
  );
  if (!r.rowCount) throw new Denied("没有当前有效的项目负责人任命");
  return r.rows[0].authority_epoch;
}
async function addMember(tx: Tx, org: string, space: string, user: string, role: string) {
  await tx.query(
    `INSERT INTO public.space_members(id,"organizationId","spaceId","userId",role,"createdAt")
    VALUES($1,$2,$3,$4,$5,now()) ON CONFLICT("spaceId","userId") DO NOTHING`,
    [randomUUID(), org, space, user, role],
  );
}
async function apply(
  tx: Tx,
  org: string,
  user: string,
  admin: boolean,
  c: Exclude<z.infer<typeof command>,{action:"chatModel"|"pushMainBot"}>,
) {
  if (c.action === "setMainBot") {
    const changed = await tx.query(`UPDATE torchling_governance.personal_workspaces h SET main_bot=b.id FROM public.bots b
      WHERE h.org=$1 AND h.uid=$2 AND b.id=$3 AND b."userId"=h.uid AND b."spaceId"=h.space AND b."archivedAt" IS NULL`,[org,user,c.bot]);
    if (!changed.rowCount) throw new Denied("请选择自己私人空间中的可用 Bot");
    return {ok:true};
  }
  if (c.action === "project" || c.action === "bot") {
    let source: string,
      snapshot: Record<string, unknown>,
      epoch = null,
      audience: string[] = [];
    if (c.action === "project") {
      source = c.project ?? "proposal:" + JSON.stringify([user, c.name.toLowerCase()]);
      if (c.project) epoch = await lead(tx, org, user, source);
      audience = [...new Set(c.members)].filter((id) => id !== user);
      await lockMembers(tx, org, audience);
      snapshot = c.project ? { name: c.name } : { name: c.name, origin: "proposal" };
    } else {
      source = c.bot;
      const b = await tx.query(
        `SELECT b.name,b.description,b.instructions,b.color,b."avatarSet" FROM public.bots b
        JOIN torchling_governance.personal_workspaces h ON h.space=b."spaceId"
        WHERE h.org=$1 AND h.uid=$2 AND b."userId"=$2 AND b.id=$3 AND b."archivedAt" IS NULL FOR SHARE OF b,h`,
        [org, user, source],
      );
      if (!b.rowCount) throw new Denied("只能申请共享自己私人空间中的 Bot");
      const ids = [...new Set(c.skillIds)];
      const chosen = await tx.query(
        `SELECT sk.name,sk.goal,sk.playbook FROM public.taught_skills sk
         JOIN public.bots b ON b.id=sk."botId" AND sk."spaceId"=b."spaceId"
         WHERE b.id=$1 AND sk."userId"=$2 AND sk.status='saved' AND sk.id=ANY($3::text[])
         ORDER BY sk.name,sk.id FOR SHARE OF sk`,
        [source, user, ids],
      );
      if (chosen.rows.length !== ids.length) throw new Denied("所选技能已变更，请重新选择");
      const skills = chosen.rows
        .map(({ name, goal, playbook: p }) =>
          [
            name,
            goal,
            p.whenToUse,
            ...(Array.isArray(p.inputs) ? p.inputs : []),
            ...(Array.isArray(p.steps) ? p.steps : []),
            p.howToCheck,
            p.whatToReturn,
            p.approvalBoundaries,
            p.failureHandling,
          ]
            .filter((v) => typeof v === "string" && v.trim())
            .join("\n"),
        )
        .join("\n\n");
      if (skills.length > 8000) throw new Denied("所选技能步骤超过 8000 字，请减少所选技能", 409);
      snapshot = { ...b.rows[0], representative: true, brief: c.brief, skills, guide: c.guide };
    }
    const id = randomUUID();
    await tx.query(
      `INSERT INTO torchling_governance.workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,authority_epoch)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, org, user, c.action, source, snapshot, audience, c.reason, epoch],
    );
    return { id, state: "pending" };
  }
  if (c.action === "selectPost") {
    if (!admin) throw new Denied("仅企业管理员可选拔岗位");
    const result = await tx.query(
      `UPDATE torchling_governance.representative_posts p
       SET selected_by=CASE WHEN $4 THEN coalesce(p.selected_by,$3) ELSE NULL END,
           selected_at=CASE WHEN $4 THEN coalesce(p.selected_at,now()) ELSE NULL END
       FROM torchling_governance.workspace_requests w,torchling_governance.public_bot_catalog cw,public.bots b
       WHERE p.request=w.id AND w.org=$1 AND cw.org=w.org AND b.id=cw.bot AND b."spaceId"=cw.space
       AND w.result_id=p.bot AND b.id=p.bot AND b."archivedAt" IS NULL AND w.state='approved' AND p.bot=$2`,
      [org, c.bot, user, c.selected],
    );
    if (!result.rowCount) throw new Denied("公共岗位已不可用", 404);
    return { id: c.bot, selected: c.selected };
  }
  if (c.action === "configure") {
    const post = await tx.query(
      `SELECT p.revision FROM torchling_governance.representative_posts p
       JOIN torchling_governance.workspace_requests w ON w.id=p.request
       JOIN torchling_governance.public_bot_catalog cw ON cw.org=w.org AND cw.bot=p.bot
       JOIN public.bots b ON b.id=p.bot AND b."spaceId"=cw.space
       WHERE w.org=$1 AND w.applicant=$2 AND p.bot=$3 AND w.state='approved'
         AND w.result_id=p.bot AND b."archivedAt" IS NULL FOR UPDATE OF b,p`,
      [org, user, c.bot],
    );
    if (!post.rowCount) throw new Denied("仅岗位负责人可调整此公共 Bot");
    if (post.rows[0].revision !== c.revision) throw new Denied("配置已更新，请刷新后再修改", 409);
    if (c.recipients) await lockMembers(tx, org, c.recipients);
    await tx.query('UPDATE public.bots SET instructions=$2,"updatedAt"=now() WHERE id=$1', [
      c.bot,
      c.instructions,
    ]);
    await tx.query(
      "UPDATE torchling_governance.representative_posts SET skills=$2,brief=$3,recipients=$4,revision=revision+1 WHERE bot=$1",
      [c.bot, c.skills, c.brief, c.recipients && [...new Set(c.recipients)]],
    );
    return { id: c.bot, state: "updated" };
  }
  if (c.action === "share") {
    const q = await tx.query(
      `SELECT * FROM torchling_governance.workspace_requests WHERE org=$1 AND result_id=$2 AND kind='project' AND state='approved' AND applicant=$3 FOR UPDATE`,
      [org, c.space, user],
    );
    const w = q.rows[0];
    if (!w) throw new Denied("仅本项目负责人可添加成员");
    if (w.snapshot.origin !== "proposal") await lead(tx, org, user, w.source, w.authority_epoch);
    const additions = [...new Set(c.members)].filter((id) => id !== user);
    await lockMembers(tx, org, additions);
    for (const id of additions) await addMember(tx, org, c.space, id, "member");
    await tx.query("UPDATE torchling_governance.workspace_requests SET audience=$2 WHERE id=$1", [
      w.id,
      [...new Set([...w.audience, ...additions])],
    ]);
    return { id: w.id, space: c.space, state: "approved" };
  }
  if (!admin) throw new Denied("需要企业管理员审批");
  const q = await tx.query(
    "SELECT * FROM torchling_governance.workspace_requests WHERE id=$1 AND org=$2 FOR UPDATE",
    [c.id, org],
  );
  const w = q.rows[0];
  if (!w) throw new Denied("申请不存在", 404);
  const state = c.approve ? "approved" : "rejected";
  if (w.state === state) return { id: w.id, state, result: w.result_id };
  if (w.state !== "pending") throw new Denied("申请已处理", 409);
  let result: null | string = null;
  if (c.approve) {
    await lockMembers(tx, org, [w.applicant, ...w.audience]);
    result = randomUUID();
    if (w.kind === "project") {
      if (w.snapshot.origin !== "proposal")
        await lead(tx, org, w.applicant, w.source, w.authority_epoch);
      await tx.query(
        'INSERT INTO public.spaces(id,"organizationId",name,"createdByUserId") VALUES($1,$2,$3,$4)',
        [result, org, w.snapshot.name, w.applicant],
      );
      await addMember(tx, org, result, w.applicant, "owner");
      for (const id of w.audience) await addMember(tx, org, result, id, "member");
    } else {
      const b = await tx.query(
        `SELECT c.shared FROM torchling_governance.company_workspaces c
        JOIN torchling_governance.personal_workspaces h ON h.org=c.org JOIN public.bots b ON b."spaceId"=h.space AND b."userId"=h.uid
        WHERE c.org=$1 AND h.uid=$2 AND b.id=$3 AND b."archivedAt" IS NULL FOR SHARE OF c,h,b`,
        [org, w.applicant, w.source],
      );
      if (!b.rowCount) throw new Denied("私人 Bot 已不可用", 409);
      const allocated = await tx.query("SELECT torchling_governance.reserve_public_bot_space($1,$2) AS space", [org, result]);
      const s = allocated.rows[0].space;
      const v = w.snapshot;
      await tx.query(
        `INSERT INTO public.bots(id,"spaceId","userId",name,description,instructions,color,"avatarSet","updatedAt","crossSpaceCommunication","dailyCheckIns","fleetManagement") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),false,false,false)`,
        [result, s, w.applicant, v.name, v.description, v.instructions, v.color, v.avatarSet],
      );
      await tx.query(
        'INSERT INTO public.threads(id,"spaceId","userId","botId") VALUES($1,$2,$3,$4)',
        [randomUUID(), s, w.applicant, result],
      );
      if (v.guide && (v.guide.responsibilities || v.guide.collaboration || v.guide.example))
        await tx.query(
          "INSERT INTO torchling_governance.public_bot_guides(bot,responsibilities,collaboration,example,revision) VALUES($1,$2,$3,$4,1)",
          [result, v.guide.responsibilities, v.guide.collaboration, v.guide.example],
        );
      if (v.representative)
        await tx.query(
          "INSERT INTO torchling_governance.representative_posts(bot,request,brief,skills) VALUES($1,$2,$3,$4)",
          [result, w.id, v.brief ?? "", v.skills ?? ""],
        );
    }
  }
  await tx.query(
    "UPDATE torchling_governance.workspace_requests SET state=$2,result_id=$3,decided_by=$4,decided_at=clock_timestamp() WHERE id=$1",
    [w.id, state, result, user],
  );
  return { id: w.id, state, result };
}
export function mountCompanyWorkspaces(
  app: Hono,
  pool: Pool,
  origin: string,
  prisma: PrismaClient,
  sessionFor: (r: Request) => Promise<{ actor: Actor } | null>,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  app.use(path, requestBodyLimit(256000));
  app.on(["GET", "POST"], path, async (c) => {
    c.header("Cache-Control", "no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "需要登录" }, 401);
    let mutation: z.infer<typeof command> | undefined;
    if (c.req.method === "POST") {
      if (
        c.req.header("origin") !== new URL(origin).origin ||
        c.req.header("content-type")?.split(";")[0] !== "application/json"
      )
        return c.json({ error: "请求来源无效" }, 403);
      const data = command.safeParse(await c.req.json().catch(() => null));
      if (!data.success) return c.json({ error: "申请内容无效" }, 400);
      mutation = data.data;
    }
    const uid = session.actor.userId;
    if (mutation?.action === "pushMainBot") {
      const ok=await pushMainBot(prisma,org,uid,mutation.bot,mutation.recipient,mutation.nonce,mutation.revision);
      return ok ? c.json({ok:true}) : c.json({error:"岗位信息已变更或当前不可向该成员推送"},403);
    }
    const view = !mutation ? c.req.query("view") : undefined;
    const reporting = view === "enterpriseUsage" || view === "usage" || view === "usageReport";
    // Spend spans spaces. Only the report branch may use this connection and it
    // returns before any workspace operations. Recheck membership under lock.
    const tx = reporting
      ? await runAsSystem("aggregate usage for a verified company member", () => pool.connect())
      : await pool.connect();
    try {
      await tx.query("BEGIN");
      const who = (await lockMembers(tx, org, [uid]))[0];
      const admin = ["owner", "admin"].includes(who.role);
      if (mutation?.action==="chatModel" || (!mutation && c.req.query("view")==="models")) {
        const result=await chatModel(tx,org,uid,session.actor.spaceId,mutation?.bot??c.req.query("bot")??"",mutation?.connection);
        if (!result) throw new Denied("当前对话或模型不可用");
        const modelAdminSpace = admin
          ? (await tx.query<{id:string}>("SELECT id FROM torchling_governance.visible_workspaces($1,$2) WHERE kind='private'",[org,uid])).rows[0]?.id
          : null;
        await tx.query("COMMIT");
        return c.json({ ...result, modelAdminSpace: modelAdminSpace ?? null });
      }
      if (reporting) {
        if (c.req.query("organization") && c.req.query("organization") !== org)
          throw new Denied("仅可查看当前企业用量");
        if (view === "enterpriseUsage" && !admin) throw new Denied("仅企业管理员可查看本企业用量");
        const enterprise = admin && view !== "usage";
        const days = new Map([["today",1],["7d",7],["30d",30],["all",null]]);
        const range = c.req.query("range") ?? "all";
        if (!days.has(range)) throw new Denied("日期范围无效");
        const result = await accountUsage(tx, org, enterprise ? null : uid, days.get(range));
        const people = enterprise ? (await tx.query(
          `SELECT u.id,u.name,u.email FROM public.member m JOIN public."user" u ON u.id=m."userId"
           WHERE m."organizationId"=$1 AND m.role IN ('member','admin','owner') AND u."deactivatedAt" IS NULL
           ORDER BY u.name,u.id`, [org])).rows : [];
        await tx.query("COMMIT");
        return c.json({ ...result, enterprise, people, self: uid });
      }
      if (mutation) {
        const out = await apply(tx, org, uid, admin, mutation);
        await tx.query("COMMIT");
        return c.json(out);
      }
      const spaces = (
        await tx.query(
          `SELECT v.*,s.name FROM torchling_governance.visible_workspaces($1,$2) v JOIN public.spaces s ON s.id=v.id ORDER BY s.name`,
          [org, uid],
        )
      ).rows;
      const publicBots = (await tx.query(
        `SELECT b.id,b.name FROM torchling_governance.public_bot_catalog cw
         JOIN public.bots b ON b.id=cw.bot AND b."spaceId"=cw.space JOIN public.spaces s ON s.id=cw.space
         LEFT JOIN torchling_governance.representative_posts p ON p.bot=b.id
         LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=cw.org AND w.result_id=b.id AND w.state='approved'
         WHERE cw.org=$1 AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
         AND (p.recipients IS NULL OR $2=ANY(p.recipients) OR w.applicant=$2)
         ORDER BY b.name,b.id`,[org,uid])).rows;
      if(c.req.query("view")==="navigation"){
        const welcome = await tx.query(
          `SELECT h.space, h.main_bot AS bot, a.id AS team FROM torchling_governance.personal_workspaces h
           JOIN torchling_governance.ai_organizations a ON a.org=h.org AND a.owner_id=h.uid AND a.is_default
           WHERE h.org=$1 AND h.uid=$2 AND EXISTS (
             SELECT 1 FROM public.agent_imports i WHERE i."botId"=h.main_bot AND i."spaceId"=h.space
             AND i."userId"=h.uid AND i.created->'templateOrigin'->>'templateId'='BOT-001')`,
          [org, uid],
        );
        await tx.query("COMMIT");return c.json({spaces,publicBots,welcome:welcome.rows[0] ?? null});
      }
      const projects = (
        await tx.query(
          "SELECT project_id AS id FROM torchling_governance.project_sources WHERE torchling_governance.workspace_lead($1,$2,project_id)",
          [org, uid],
        )
      ).rows;
      const bots = (
        await tx.query(
          `SELECT b.id,b.name,b.id=h.main_bot AS "isMain",coalesce((SELECT jsonb_agg(jsonb_build_object('id',k.id,'name',k.name) ORDER BY k.name,k.id) FROM public.taught_skills k WHERE k."spaceId"=h.space AND k."botId"=b.id AND k."userId"=h.uid AND k.status='saved'),'[]'::jsonb) AS skills FROM public.bots b JOIN torchling_governance.personal_workspaces h ON h.space=b."spaceId" WHERE h.org=$1 AND h.uid=$2 AND b."userId"=$2 AND b."archivedAt" IS NULL ORDER BY b.name`,
          [org, uid],
        )
      ).rows;
      const people = (
        await tx.query(
          `SELECT u.id,u.name,u.email,u.image FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=$1 AND m.role IN ('member','owner','admin') AND u."deactivatedAt" IS NULL ORDER BY u.name,u.id`,
          [org],
        )
      ).rows;
      const requests = (
        await tx.query(
          `SELECT id,kind,source,snapshot,reason,state,audience,applicant,created_at,decided_at,decided_by,result_id FROM torchling_governance.workspace_requests WHERE org=$1 AND (applicant=$2 OR $3) ORDER BY created_at DESC`,
          [org, uid, admin],
        )
      ).rows;
      const posts = (
        await tx.query(
          `SELECT b.id,b.name,w.applicant,u.name AS owner,p.revision,p.selected_at IS NOT NULL AS selected,
          CASE WHEN w.applicant=$2 THEN b.instructions END AS instructions,
          CASE WHEN w.applicant=$2 THEN p.skills END AS skills, CASE WHEN w.applicant=$2 THEN p.brief END AS brief,
          CASE WHEN w.applicant=$2 THEN p.recipients END AS recipients,
          activity.people,activity.turns,activity.failed,activity.latest
         FROM torchling_governance.representative_posts p JOIN torchling_governance.workspace_requests w ON w.id=p.request
         JOIN public.bots b ON b.id=p.bot JOIN torchling_governance.public_bot_catalog cw ON cw.org=w.org AND cw.bot=b.id AND cw.space=b."spaceId"
         JOIN public."user" u ON u.id=w.applicant
         CROSS JOIN LATERAL (SELECT count(DISTINCT d.id)::int AS people,count(t.seq)::int AS turns,
          count(*) FILTER (WHERE t.state='failed')::int AS failed,max(t.created_at) AS latest
          FROM torchling_governance.bot_dm d LEFT JOIN torchling_governance.bot_dm_turn t ON t.conversation=d.id
          WHERE d.org=w.org AND d.bot=p.bot) activity
         WHERE w.org=$1 AND w.state='approved' AND w.result_id=p.bot AND b."archivedAt" IS NULL
          AND (w.applicant=$2 OR $3) ORDER BY (p.selected_at IS NOT NULL) DESC,b.name,b.id`,
          [org, uid, admin],
        )
      ).rows;
      await tx.query("COMMIT");
      return c.json({ uid, admin, spaces, projects, bots, publicBots, people, requests, posts });
    } catch (e) {
      await tx.query("ROLLBACK");
      if (e instanceof Denied) return c.json({ error: e.message }, e.status);
      if ((e as { code?: string }).code === "23505")
        return c.json({ error: "已有待审或获批申请" }, 409);
      throw e;
    } finally {
      tx.release();
    }
  });
}
