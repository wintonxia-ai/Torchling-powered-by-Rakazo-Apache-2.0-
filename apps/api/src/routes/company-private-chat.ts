import { companyChatConsent } from "./company-chat-model-consent.js";
import type { RouterDeps } from "../router.js";
import { companyWorkspaceOrg, type Pool } from "@rakazo/db";
import { ATTACHMENT_MAX_BYTES, type Actor } from "@rakazo/contracts";
import { manageSpecs, mountCompanySpecRead } from "./company-specs.js";
import { handleSharedFiles } from "./company-bot-files.js";
import type { Hono } from "hono";
import { z } from "zod";
import { publicBotGuideFields } from "./company-bot-guide.js";
import { requestBodyLimit } from "../http/request-body-limit.js";
const route = "/api/v1/torchling/company-bots/:bot/private-chat";
const reader = process.env.TORCHLING_AUDIT_READER_EMAIL?.trim().toLowerCase() || null;
const send = z.strictObject({ nonce: z.uuid(), text: z.string().trim().min(1).max(8000) });
const guideInput = publicBotGuideFields.extend({
  revision: z.number().int().nonnegative(),
});
const inspect = z.strictObject({
  conversation: z.uuid(),
  reason: z.string().trim().min(1).max(180),
  before: z
    .string()
    .regex(/^[1-9][0-9]{0,17}$/)
    .optional(),
});
type Tx = Pick<Pool, "query">;
async function messages(tx: Tx, conversation: string | undefined, before?: string) {
  if (!conversation) return [];
  return (
    await tx.query(
      `SELECT seq::text AS id, prompt AS text, answer, state, created_at AS "createdAt"
 FROM (SELECT * FROM torchling_governance.bot_dm_turn WHERE conversation=$1 AND ($2::bigint IS NULL OR seq<$2)
 ORDER BY seq DESC LIMIT 60) t ORDER BY seq`,
      [conversation, before ?? null],
    )
  ).rows;
}
export function mountCompanyPrivateChat(
  app: Hono,
  pool: Pool,
  origin: string,
  sessionFor: (r: Request) => Promise<{ actor: Actor; sessionId: string } | null>,
  deps:Pick<RouterDeps,"prisma"|"secrets"|"env">,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  mountCompanySpecRead(app,pool,org);
  for (const action of ["consent","specs","mine", "directory", "review", "guide", "files", "files/:file"] as const) {
    const path = action === "mine" ? route : route + "/" + action;
    const filesRoute = action === "files" || action === "files/:file";
    app.use(path, requestBodyLimit(action === "files" ? ATTACHMENT_MAX_BYTES : 36000));
    app.on(
      action === "mine" || action === "consent" || action === "files" || action === "specs" ? ["GET", "POST"] : action === "files/:file" ? ["GET","DELETE"] : action === "directory" ? ["GET"] : ["POST"],
      path,
      async (c) => {
        c.header("Cache-Control", "private, no-store");
        c.header("Vary", "Cookie");
        const session = await sessionFor(c.req.raw);
        if (!session) return c.json({ error: "请先登录" }, 401);
        const bot = c.req.param("bot"),
          uid = session.actor.userId,
          post = c.req.method === "POST";
        if (
          (post || c.req.method === "DELETE") &&
          (c.req.header("origin") !== new URL(origin).origin ||
            (post && c.req.header("content-type")?.split(";")[0] !== (filesRoute ? "application/octet-stream" : "application/json")))
        )
          return c.json({ error: "请求来源无效" }, 403);
        const body = post && !filesRoute ? await c.req.json().catch(() => null) : null;
        const before = c.req.query("before");
        if (before && !/^[1-9][0-9]{0,17}$/.test(before)) return c.json({ error: "页码无效" }, 400);
        const tx = await pool.connect();
        try {
          await tx.query("BEGIN");
          const access = await tx.query(
             `SELECT s.id AS space,b.name,b.description,b.color,b."avatarSet",g.responsibilities,g.collaboration,g.example,coalesce(g.revision,0) AS revision,
        (m.role IN ('owner','admin') OR w.applicant=u.id) IS TRUE AS can_edit,
        (u."emailVerified" AND lower(u.email)=$5) IS TRUE AS reviewer,
        p.bot IS NOT NULL AS representative, (p.recipients IS NULL OR u.id=ANY(p.recipients) OR w.applicant=u.id) AS can_send FROM torchling_governance.public_bot_catalog c
      JOIN public.bots b ON b.id=c.bot AND b."spaceId"=c.space JOIN public.spaces s ON s.id=b."spaceId"
      JOIN public.member m ON m."organizationId"=c.org JOIN public."user" u ON u.id=m."userId" JOIN public.session ss ON ss."userId"=u.id
      LEFT JOIN torchling_governance.representative_posts p ON p.bot=b.id
      LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=c.org AND w.result_id=b.id AND w.state='approved'
      LEFT JOIN torchling_governance.public_bot_guides g ON g.bot=b.id
      WHERE c.org=$1 AND b.id=$2 AND u.id=$3 AND ss.id=$4 AND ss."expiresAt">now() AND m.role IN ('owner','admin','member')
      AND b."archivedAt" IS NULL AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL AND u."deactivatedAt" IS NULL FOR SHARE OF b,m,u,s,ss`,
            [org, bot, uid, session.sessionId, reader],
          );
          const granted = access.rows[0];
          const refuse = async () => {
            await tx.query("ROLLBACK");
            return c.json({ error: "无法访问此私聊" }, 403);
          };
          if (!bot || !granted) return await refuse();
          if(action==="consent"){
            if(!granted.can_send)return await refuse();
            const result=await companyChatConsent(tx,deps,org,{userId:uid,spaceId:granted.space,botId:bot},post,body);
            await tx.query("COMMIT");
            return c.json(result.body,result.status);
          }
          if (action==="specs") {
            if(!granted.can_send)return await refuse();
            const response=await manageSpecs(c,tx,org,bot,uid,granted.can_edit,body);
            await tx.query("COMMIT");return response;
          }
          if (filesRoute) {
            if (!granted.can_send) return await refuse();
            const response = await handleSharedFiles(c,tx,bot,uid,granted.can_edit);
            await tx.query("COMMIT");
            return response;
          }
          if (action === "guide") {
            if (!granted.can_edit || !granted.can_send) return await refuse();
            const parsed = guideInput.safeParse(body);
            if (!parsed.success) {
              await tx.query("ROLLBACK");
              return c.json({ error: "岗位介绍格式无效" }, 400);
            }
            const {responsibilities, collaboration, example, revision} = parsed.data;
            const args = [bot, responsibilities, collaboration, example];
            const saved = revision === 0
              ? await tx.query(`INSERT INTO torchling_governance.public_bot_guides(bot,responsibilities,collaboration,example,revision)
                  VALUES($1,$2,$3,$4,1) ON CONFLICT DO NOTHING RETURNING revision`, args)
              : await tx.query(`UPDATE torchling_governance.public_bot_guides SET responsibilities=$2,collaboration=$3,example=$4,revision=revision+1
                  WHERE bot=$1 AND revision=$5 RETURNING revision`, [...args,revision]);
            await tx.query("COMMIT");
            if (!saved.rowCount) return c.json({error:"岗位介绍已更新，请重新打开后编辑"},409);
            return c.json({revision:saved.rows[0].revision});
          }
          if (action !== "mine" && !granted.reviewer) return await refuse();
          if (action === "directory") {
            const rows = (
              await tx.query(
                `SELECT d.id,u.name FROM torchling_governance.bot_dm d JOIN public."user" u ON u.id=d.member_id WHERE d.org=$1 AND d.bot=$2 ORDER BY u.name,d.id`,
                [org, bot],
              )
            ).rows;
            await tx.query("COMMIT");
            return c.json({ conversations: rows });
          }
          if (action === "review") {
            const v = inspect.safeParse(body);
            if (!v.success) {
              await tx.query("ROLLBACK");
              return c.json({ error: "请选择会话并填写查看原因" }, 400);
            }
            const exists = await tx.query(
              "SELECT 1 FROM torchling_governance.bot_dm WHERE id=$1 AND org=$2 AND bot=$3",
              [v.data.conversation, org, bot],
            );
            if (!exists.rowCount) return await refuse();
            const turns = await messages(tx, v.data.conversation, v.data.before);
            await tx.query(
              "INSERT INTO torchling_governance.bot_dm_review_log(reviewer,conversation,reason) VALUES($1,$2,$3)",
              [uid, v.data.conversation, v.data.reason],
            );
            await tx.query("COMMIT");
            return c.json({ turns });
          }
          if (post) {
            if (!granted.can_send) return await refuse();
            const data = send.safeParse(body);
            if (!data.success) {
              await tx.query("ROLLBACK");
              return c.json({ error: "消息无效" }, 400);
            }
            await tx.query(
              "INSERT INTO torchling_governance.bot_dm(org,bot,member_id) VALUES($1,$2,$3) ON CONFLICT(org,bot,member_id) DO NOTHING",
              [org, bot, uid],
            );
            const convo = (
              await tx.query(
                "SELECT id FROM torchling_governance.bot_dm WHERE org=$1 AND bot=$2 AND member_id=$3 FOR UPDATE",
                [org, bot, uid],
              )
            ).rows[0].id;
            await tx.query(
              "INSERT INTO torchling_governance.bot_dm_turn(conversation,nonce,prompt,model_connection) VALUES($1,$2,$3,(SELECT connection FROM torchling_governance.chat_model_choice WHERE org=$4 AND uid=$5 AND bot=$6)) ON CONFLICT(conversation,nonce) DO NOTHING",
              [convo, data.data.nonce, data.data.text,org,uid,bot],
            );
            const t = (
              await tx.query(
                "SELECT seq::text AS id,prompt FROM torchling_governance.bot_dm_turn WHERE conversation=$1 AND nonce=$2",
                [convo, data.data.nonce],
              )
            ).rows[0];
            if (t.prompt !== data.data.text) {
              await tx.query("ROLLBACK");
              return c.json({ error: "消息编号已使用" }, 409);
            }
            await tx.query("COMMIT");
            return c.json({ id: t.id }, 202);
          }
          const d = await tx.query(
            "SELECT id FROM torchling_governance.bot_dm WHERE org=$1 AND bot=$2 AND member_id=$3",
            [org, bot, uid],
          );
          const turns = await messages(tx, d.rows[0]?.id, before);
          await tx.query("COMMIT");
          return c.json({
            turns,
            reviewer: granted.reviewer,
            representative: granted.representative,
            canSend: granted.can_send,
            guide: granted.can_send ? {
              description: granted.description, color: granted.color, avatarSet: granted.avatarSet, responsibilities: granted.responsibilities ?? "",
              collaboration: granted.collaboration ?? "", example: granted.example ?? "",
              revision: granted.revision, canEdit: granted.can_edit,
            } : null,
          });
        } catch (e) {
          await tx.query("ROLLBACK");
          throw e;
        } finally {
          tx.release();
        }
      },
    );
  }
}
