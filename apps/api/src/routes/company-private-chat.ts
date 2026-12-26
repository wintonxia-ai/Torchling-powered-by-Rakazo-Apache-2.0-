import type { Actor } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import {
  companyWorkspaceOrg,
  projectChatAccessSql,
  serviceNonce,
  serviceTopic,
  serviceTopicSql,
} from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../http/request-body-limit.js";
import type { RouterDeps } from "../router.js";
import { handleSharedFiles } from "./company-bot-files.js";
import { publicBotGuideFields } from "./company-bot-guide.js";
import { companyChatConsent } from "./company-chat-model-consent.js";
import { manageSpecs, mountCompanySpecRead } from "./company-specs.js";
import { chatFiles } from "./governance/chat-files.js";
import { maxUpload } from "./governance/rich-file-preview.js";
import { auditReader } from "./torchling-bot-access/model.js";
import { botFileReaders } from "./torchling-dialogues/bot-file-readers.js";

export { auditReader };

// Only callers listing services or reading their own chat may use this predicate.
export const historyOnlySql = "EXISTS (SELECT FROM torchling_discussion.history(c.org,c.bot))";

const route = "/api/v1/torchling/company-bots/:bot/private-chat";
// The verified mailbox alone never exposes a Bot, even on an empty directory.
export const reviewBotScope = `EXISTS (SELECT FROM torchling_governance.bot_dm dm
 WHERE dm.org=c.org AND dm.bot=c.bot AND torchling_governance.gov_review_scope(c.org,u.id,dm.id))`;
const auditFlags = { reviewer: true, canSend: false, readOnly: true } as const;
const send = z.strictObject({
  nonce: z.uuid().refine((value) => value[14] !== "8"),
  regenerate: z
    .string()
    .regex(/^[1-9][0-9]{0,17}$/)
    .optional(),
  reply: z
    .strictObject({ id: z.string().regex(/^[1-9][0-9]{0,17}$/), answer: z.boolean() })
    .optional(),
  text: z
    .string()
    .trim()
    .min(1)
    .max(8000)
    .refine((v) => !v.includes("/w/space/private?")),
});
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
async function messages(
  tx: Tx,
  conversation: string | undefined,
  before?: string,
  cutoff?: string | null,
  joined?: string | null,
  threadId?: string,
) {
  if (!conversation) return [];
  return (
    await tx.query(
      `SELECT seq::text AS id, prompt AS text, answer, state, created_at AS "createdAt",
       reply_to::text AS "replyTo", (SELECT code FROM torchling_discussion.turn_failures f WHERE f.seq=t.seq) AS "failureCode",
       (SELECT left(CASE WHEN t.reply_answer THEN q.answer ELSE q.prompt END,120)
          FROM torchling_governance.bot_dm_turn q WHERE q.conversation=t.conversation AND q.seq=t.reply_to AND ($3::timestamptz IS NULL OR (q.created_at<$3 AND q.created_at>=$4)) AND NOT torchling_governance.workbench_hidden('service',q.conversation::text,q.seq::text)) AS quote
       FROM torchling_governance.bot_dm_turn t
       WHERE conversation=$1 AND ($3::timestamptz IS NULL OR (created_at<$3 AND created_at>=$4)) AND NOT torchling_governance.workbench_hidden('service',conversation::text,seq::text) AND ($2::bigint IS NULL OR seq<$2) AND ($5::text IS NULL OR ${serviceTopicSql}=$5)
       ORDER BY seq DESC LIMIT 60`,
      [conversation, before ?? null, cutoff ?? null, joined ?? null, threadId ?? null],
    )
  ).rows.reverse();
}
export function mountCompanyPrivateChat(
  app: Hono,
  pool: Pool,
  origin: string,
  sessionFor: (r: Request) => Promise<{ actor: Actor; sessionId: string } | null>,
  deps: Pick<RouterDeps, "prisma" | "secrets" | "env">,
  live?: { register: true },
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  mountCompanySpecRead(app, pool, org);
  for (const action of [
    "consent",
    "specs",
    "mine",
    "uploads",
    "directory",
    "directory/:conversation",
    "review",
    "guide",
    "files",
    "files/:file",
    "files/:file/readers",
  ] as const) {
    const path = action === "mine" ? route : `${route}/${action}`;
    const filesRoute = action === "files" || action === "files/:file";
    app.use(path, requestBodyLimit(action === "files" || action === "uploads" ? maxUpload : 36000));
    app.on(
      action === "files/:file/readers" ||
        action === "uploads" ||
        action === "mine" ||
        action === "consent" ||
        action === "files" ||
        action === "specs"
        ? ["GET", "POST"]
        : action === "files/:file"
          ? ["GET", "DELETE"]
          : action === "directory" || action === "directory/:conversation"
            ? ["GET"]
            : ["POST"],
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
            (post &&
              c.req.header("content-type")?.split(";")[0] !==
                (filesRoute || action === "uploads"
                  ? "application/octet-stream"
                  : "application/json")))
        )
          return c.json({ error: "请求来源无效" }, 403);
        const body =
          post && !filesRoute && action !== "uploads"
            ? await c.req.json().catch((error: unknown) => {
                if (error instanceof SyntaxError) return null;
                throw error;
              })
            : null;
        const threadId = action === "mine" ? c.req.query("threadId") : undefined;
        if (
          threadId !== undefined &&
          (c.req.queries("threadId")?.length !== 1 ||
            (threadId !== "home" && !serviceTopic.test(threadId)))
        )
          return c.json({ error: "话题无效" }, 400);
        const before = c.req.query("before");
        if (before && !/^[1-9][0-9]{0,17}$/.test(before)) return c.json({ error: "页码无效" }, 400);
        const publicAccess = `SELECT s.id AS space,b.name,b.description,b.color,b."avatarSet",b."archivedAt" AS archived,g.responsibilities,g.collaboration,g.example,coalesce(g.revision,0) AS revision,
        m.role IN ('owner','admin') AS admin,
        (u."emailVerified" AND lower(u.email)=$5 AND ${action === "directory" || (auditReader() && action === "mine" && !post) ? reviewBotScope : "true"}) IS TRUE AS reviewer
      FROM torchling_governance.public_bot_catalog c
      JOIN public.bots b ON b.id=c.bot AND b."spaceId"=c.space JOIN public.spaces s ON s.id=b."spaceId"
      JOIN public.member m ON m."organizationId"=c.org JOIN public."user" u ON u.id=m."userId" JOIN public.session ss ON ss."userId"=u.id
      LEFT JOIN torchling_governance.public_bot_guides g ON g.bot=b.id
      WHERE c.org=$1 AND b.id=$2 AND u.id=$3 AND ss.id=$4 AND ss."expiresAt">now() AND m.role IN ('owner','admin','member')
      AND s."organizationId"=c.org AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=c.org)
      ${action === "mine" && !post ? "" : 'AND b."archivedAt" IS NULL'} AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL AND u."deactivatedAt" IS NULL FOR SHARE OF b,m,u,s,ss`;
        const projectAccess = `${projectChatAccessSql}
               AND s.id=$4 AND current_setting('app.space_id',true)=$4
               AND current_setting('app.user_id',true)=$3 AND current_setting('app.rls_bypass',true)='off'
               AND EXISTS (SELECT FROM public.session ss
                 WHERE ss.id=$5 AND ss."userId"=$3 AND ss."expiresAt">now()
                   AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=$1) FOR SHARE OF ss)
               FOR SHARE OF b,m,u,s,sm`;
        const publicAudience = `SELECT p.bot IS NOT NULL AS representative, (w.applicant=$3) IS TRUE AS applicant, c.reason,h.reason AS history_reason,h.cutoff::text AS cutoff,h.joined_at::text AS joined,
             (p.recipients IS NULL OR $3=ANY(p.recipients) OR w.applicant=$3) IS TRUE AS can_send
             FROM torchling_governance.public_chat_state c
             LEFT JOIN LATERAL torchling_discussion.history(c.org,c.bot) h ON true
             LEFT JOIN torchling_governance.representative_posts p ON p.bot=c.bot
             LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=c.org
               AND w.result_id=c.bot AND w.state='approved'
             WHERE c.org=$1 AND c.bot=$2 AND c.space=$4 AND EXISTS(SELECT FROM torchling_governance.public_bot_catalog pc JOIN torchling_governance.visible_workspaces($1,$3) v ON v.id=pc.catalog AND v.kind='shared' WHERE pc.org=c.org AND pc.bot=c.bot AND pc.space=c.space)`;
        const tx = await pool.connect();
        let released = false;
        try {
          await tx.query("BEGIN");
          const access = await tx.query(publicAccess, [
            org,
            bot,
            uid,
            session.sessionId,
            auditReader(),
          ]);
          let granted = access.rows[0];
          if (
            !granted &&
            (action === "mine" ||
              action === "consent" ||
              action === "specs" ||
              action === "uploads") &&
            c.req.header("x-rakazo-space-id") === session.actor.spaceId
          ) {
            const project = await tx.query(projectAccess, [
              org,
              bot,
              uid,
              session.actor.spaceId,
              session.sessionId,
            ]);
            if (project.rowCount === 1)
              granted = { ...project.rows[0], admin: false, reviewer: false };
          }
          const refuse = async (auditOnly = false) => {
            await tx.query("ROLLBACK");
            return c.json(
              { error: "无法访问此私聊", ...(auditOnly ? { reviewer: true } : {}) },
              403,
            );
          };
          if (!bot || !granted) return await refuse();
          // configure locks the Bot FOR UPDATE. Take a fresh statement snapshot AFTER
          // obtaining its share lock, so a writer we waited for cannot leave a stale
          // recipient projection. An old DM and a matching nonce confer no permission.
          const reviewFile = filesRoute && c.req.query("conversation") !== undefined;
          const audit =
            action === "directory" ||
            action === "directory/:conversation" ||
            action === "review" ||
            reviewFile;
          if (
            reviewFile &&
            (c.req.method !== "GET" ||
              c.req.queries("conversation")?.length !== 1 ||
              c.req.query("project") !== undefined)
          )
            return await refuse();
          if (audit && granted.reviewer !== true) return await refuse();
          const audience = audit
            ? null
            : granted.project
              ? (
                  await tx.query(
                    `SELECT false AS representative, false AS applicant, true AS can_send
                   FROM (${projectChatAccessSql}) p WHERE p.space=$4`,
                    [org, bot, uid, granted.space],
                  )
                ).rows[0]
              : (await tx.query(publicAudience, [org, bot, uid, granted.space])).rows[0];
          const historyOnly = !audit && (audience?.can_send !== true || !!audience.reason);
          const reason = historyOnly ? (audience?.history_reason ?? audience?.reason) : null;
          if (historyOnly && (post || action !== "mine" || !audience?.history_reason))
            return await refuse(action === "mine" && !post && granted.reviewer === true);
          if (granted.archived && (reason !== "retired" || !audience?.representative))
            return await refuse();
          const cutoff = historyOnly ? audience.cutoff : null;
          const joined = historyOnly ? audience.joined : null;
          const canEdit = !audit && !historyOnly && (granted.admin || audience?.applicant === true);
          let conversation: string | undefined;
          if (reviewFile || action === "directory/:conversation") {
            const selected = z
              .uuid()
              .safeParse(reviewFile ? c.req.query("conversation") : c.req.param("conversation"));
            if (!selected.success) return await refuse();
            conversation = selected.data;
            const { rows } = await tx.query(
              'SELECT d.id,u.name FROM torchling_governance.bot_dm d JOIN public."user" u ON u.id=d.member_id WHERE d.org=$1 AND d.bot=$2 AND d.id=$3 AND torchling_governance.gov_review_scope(d.org,$4,d.id)',
              [org, bot, conversation, uid],
            );
            if (!rows.length) return await refuse();
            if (!reviewFile) {
              await tx.query("COMMIT");
              return c.json({ ...auditFlags, bot, conversation: rows[0] });
            }
          }
          if (action === "consent") {
            // Model discovery uses Prisma. Drop the admission connection first, then
            // lock and recheck the same audience on the grant transaction itself.
            await tx.query("COMMIT");
            tx.release();
            released = true;
            const result = await companyChatConsent(
              {
                project: !!granted.project,
                async recheck(client) {
                  if (granted.project) {
                    const rows = await client.$queryRawUnsafe<{ space: string }[]>(
                      projectAccess,
                      org,
                      bot,
                      uid,
                      session.actor.spaceId,
                      session.sessionId,
                    );
                    return rows.length === 1 && rows[0]?.space === granted.space;
                  }
                  const [locked] = await client.$queryRawUnsafe<{ space: string }[]>(
                    publicAccess,
                    org,
                    bot,
                    uid,
                    session.sessionId,
                    auditReader(),
                  );
                  if (locked?.space !== granted.space) return false;
                  const [current] = await client.$queryRawUnsafe<
                    { can_send: boolean; reason: string | null }[]
                  >(publicAudience, org, bot, uid, granted.space);
                  return current?.can_send === true && !current.reason;
                },
              },
              deps,
              org,
              { userId: uid, spaceId: granted.space, botId: bot },
              post,
              body,
            );
            return c.json(result.body, result.status);
          }
          if (action === "specs") {
            const response = await manageSpecs(c, tx, org, bot, session.sessionId, canEdit, body);
            await tx.query("COMMIT");
            return response;
          }
          if (action === "files/:file/readers") {
            if (!granted.admin || audit || c.req.query("conversation") !== undefined)
              return await refuse();
            const response = await botFileReaders(c, tx, org, bot, uid, body);
            await tx.query("COMMIT");
            return response;
          }
          if (action === "uploads") {
            if (post)
              await tx.query(
                "insert into torchling_governance.bot_dm(org,bot,member_id) values($1,$2,$3) on conflict(org,bot,member_id) do nothing",
                [org, bot, uid],
              );
            const conversationId = (
              await tx.query(
                "select id from torchling_governance.bot_dm where org=$1 and bot=$2 and member_id=$3",
                [org, bot, uid],
              )
            ).rows[0]?.id;
            if (!conversationId && c.req.method === "GET" && c.req.query("file") === undefined) {
              await tx.query("COMMIT");
              return c.json({ files: [] });
            }
            if (!conversationId) return await refuse();
            const response = await chatFiles(
              c,
              tx,
              org,
              granted.space,
              uid,
              bot,
              "bot",
              session.sessionId,
              conversationId,
            );
            await tx.query("COMMIT");
            return response;
          }
          if (filesRoute) {
            const response = await handleSharedFiles(
              c,
              tx,
              bot,
              uid,
              canEdit,
              conversation,
              session.sessionId,
            );
            await tx.query("COMMIT");
            return response;
          }
          if (action === "guide") {
            if (!canEdit) return await refuse();
            const parsed = guideInput.safeParse(body);
            if (!parsed.success) {
              await tx.query("ROLLBACK");
              return c.json({ error: "岗位介绍格式无效" }, 400);
            }
            const { responsibilities, collaboration, example, revision } = parsed.data;
            const args = [bot, responsibilities, collaboration, example];
            const saved =
              revision === 0
                ? await tx.query(
                    `INSERT INTO torchling_governance.public_bot_guides(bot,responsibilities,collaboration,example,revision)
                  VALUES($1,$2,$3,$4,1) ON CONFLICT DO NOTHING RETURNING revision`,
                    args,
                  )
                : await tx.query(
                    `UPDATE torchling_governance.public_bot_guides SET responsibilities=$2,collaboration=$3,example=$4,revision=revision+1
                  WHERE bot=$1 AND revision=$5 RETURNING revision`,
                    [...args, revision],
                  );
            await tx.query("COMMIT");
            if (!saved.rowCount) return c.json({ error: "岗位介绍已更新，请重新打开后编辑" }, 409);
            return c.json({ revision: saved.rows[0].revision });
          }
          if (action === "directory") {
            const rows = (
              await tx.query(
                `SELECT d.id,u.name FROM torchling_governance.bot_dm d JOIN public."user" u ON u.id=d.member_id WHERE d.org=$1 AND d.bot=$2 AND torchling_governance.gov_review_scope(d.org,current_setting('app.user_id',true),d.id) ORDER BY u.name,d.id`,
                [org, bot],
              )
            ).rows;
            await tx.query("COMMIT");
            return c.json({
              ...auditFlags,
              bot,
              botName: granted.name,
              conversations: rows.map((row) => ({ ...row, ...auditFlags })),
            });
          }
          if (action === "review") {
            const v = inspect.safeParse(body);
            if (!v.success) {
              await tx.query("ROLLBACK");
              return c.json({ error: "请选择会话并填写查看原因" }, 400);
            }
            const exists = await tx.query(
              "SELECT 1 FROM torchling_governance.bot_dm WHERE id=$1 AND org=$2 AND bot=$3 AND torchling_governance.gov_review_scope(org,$4,id)",
              [v.data.conversation, org, bot, uid],
            );
            if (!exists.rowCount) return await refuse();
            const turns = await messages(tx, v.data.conversation, v.data.before);
            await tx.query(
              "INSERT INTO torchling_governance.bot_dm_review_log(reviewer,conversation,reason) VALUES($1,$2,$3)",
              [uid, v.data.conversation, v.data.reason],
            );
            await tx.query("COMMIT");
            return c.json({ ...auditFlags, bot, conversation: v.data.conversation, turns });
          }
          if (post) {
            if (historyOnly || !audience?.can_send || reason) return await refuse();
            if (
              body &&
              typeof body === "object" &&
              ("model" in body ||
                "modelOverride" in body ||
                "modelId" in body ||
                "modelConnection" in body)
            ) {
              await tx.query("ROLLBACK");
              return c.json(
                { error: "公共服务与项目空间 Bot 的模型由管理员统一配置，不支持在对话中切换" },
                403,
              );
            }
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
            const nonce = serviceNonce(data.data.nonce, threadId);
            const reply = data.data.reply;
            if (data.data.regenerate) {
              const original = await tx.query(
                `SELECT 1 FROM torchling_governance.bot_dm_turn t
               WHERE conversation=$1 AND seq=$2 AND prompt=$3 AND state='failed' AND ${serviceTopicSql}=$4
               AND NOT torchling_governance.workbench_hidden('service',conversation::text,seq::text)`,
                [convo, data.data.regenerate, data.data.text, threadId ?? "home"],
              );
              if (!original.rowCount || reply) return await refuse();
            }
            if (
              reply &&
              !(
                await tx.query(
                  `SELECT 1 FROM torchling_governance.bot_dm_turn t WHERE conversation=$1 AND seq=$2 AND ${serviceTopicSql}=$4 AND NOT torchling_governance.workbench_hidden('service',conversation::text,seq::text) AND (NOT $3 OR (state='done' AND answer IS NOT NULL))`,
                  [convo, reply.id, reply.answer, threadId ?? "home"],
                )
              ).rowCount
            ) {
              await tx.query("ROLLBACK");
              return c.json({ error: "引用已不可读" }, 404);
            }
            // Public service and shared project Bots always use administrator-configured model routing, never per-user chat_reply_choice overrides.
            await tx.query(
              "INSERT INTO torchling_governance.bot_dm_turn(conversation,nonce,prompt,reply_to,reply_answer,model_connection) VALUES($1,$2,$3,$4,$5,NULL) ON CONFLICT(conversation,nonce) DO NOTHING",
              [convo, nonce, data.data.text, reply?.id ?? null, reply?.answer ?? false],
            );
            const t = (
              await tx.query(
                "SELECT seq::text AS id,prompt,answer,state,created_at AS \"createdAt\" FROM torchling_governance.bot_dm_turn WHERE conversation=$1 AND nonce=$2 AND reply_to IS NOT DISTINCT FROM $3::bigint AND reply_answer=$4 AND NOT torchling_governance.workbench_hidden('service',conversation::text,seq::text)",
                [convo, nonce, reply?.id ?? null, reply?.answer ?? false],
              )
            ).rows[0];
            if (t?.prompt !== data.data.text) {
              await tx.query("ROLLBACK");
              return c.json({ error: "消息编号已使用" }, 409);
            }
            if (live?.register) {
              await tx.query(
                "SELECT set_config('app.org_id',$1,true),set_config('app.space_id',$2,true),set_config('app.user_id',$3,true),set_config('app.rls_bypass','off',true)",
                [org, granted.space, uid],
              );
              await tx.query(
                `INSERT INTO torchling_governance.a_turn_control(org,space_id,channel,conversation_id,message_id,turn_id,sender_id,root_turn)
 SELECT $1,$2,'service',$3,$4,$5,$6,$5 WHERE EXISTS(SELECT FROM torchling_governance.bot_dm_turn WHERE seq=$4::text::bigint AND state='pending') ON CONFLICT DO NOTHING`,
                [org, granted.space, convo, t.id, `${convo}:${t.id}`, uid],
              );
              await tx.query("SELECT pg_notify('a_live',$1)", [convo]);
            }
            await tx.query("COMMIT");
            return c.json(
              {
                id: t.id,
                uid,
                bot,
                conversationId: convo,
                turn: {
                  id: t.id,
                  text: t.prompt,
                  createdAt: t.createdAt,
                  answer: t.answer,
                  state: t.state,
                },
              },
              202,
            );
          }
          const d = await tx.query(
            "SELECT id FROM torchling_governance.bot_dm WHERE org=$1 AND bot=$2 AND member_id=$3",
            [org, bot, uid],
          );
          const term = c.req.query("q")?.trim();
          if (granted.archived && !d.rows.length) return await refuse();
          if (term) {
            if (term.length > 120 || term.includes("\0")) {
              await tx.query("ROLLBACK");
              return c.json({ error: "请缩短关键词" }, 400);
            }
            const found = await tx.query(
              `SELECT seq::text AS "messageId",created_at AS "createdAt",
             substring(body from greatest(1,strpos(lower(body),lower($2))-18) for 180) AS summary
             FROM (SELECT seq,created_at,CASE WHEN strpos(lower(prompt),lower($2))>0 THEN prompt
               WHEN state='done' THEN answer END AS body
               FROM torchling_governance.bot_dm_turn WHERE conversation=$1 AND ($3::timestamptz IS NULL OR (created_at<$3 AND created_at>=$4)) AND NOT torchling_governance.workbench_hidden('service',conversation::text,seq::text)) t
             WHERE strpos(lower(body),lower($2))>0 ORDER BY seq DESC LIMIT 1`,
              [d.rows[0]?.id ?? null, term, cutoff, joined],
            );
            await tx.query("COMMIT");
            return c.json({ uid, items: found.rows });
          }
          // Legacy readers, retired history and audit keep their original projection.
          const selected = historyOnly ? undefined : threadId;
          const turns = await messages(tx, d.rows[0]?.id, before, cutoff, joined, selected);
          const topics =
            selected && d.rows[0] && !before
              ? (
                  await tx.query(
                    `SELECT DISTINCT ON (topic) topic AS id, title, "updatedAt" FROM (
                SELECT ${serviceTopicSql} AS topic, seq, left(prompt,32) AS title, created_at AS "updatedAt"
                FROM torchling_governance.bot_dm_turn t WHERE conversation=$1
                AND substr(t.nonce::text,15,1)='8'
                AND NOT torchling_governance.workbench_hidden('service',conversation::text,seq::text)
              ) visible ORDER BY topic,seq DESC`,
                    [d.rows[0].id],
                  )
                ).rows
              : undefined;
          if (granted.archived && !before && !turns.length) return await refuse();
          const presence = c.req.query("view") === "presence" && !before;
          if (!presence && turns.length && !reason && (granted.project || live?.register)) {
            await tx.query(
              "SELECT set_config('app.org_id',$1,true),set_config('app.space_id',$2,true),set_config('app.user_id',$3,true),set_config('app.rls_bypass','off',true)",
              [org, granted.space, uid],
            );
          }
          // Service DMs have no seen_at column. Record only completed replies actually
          // returned to this member, using the DM sequence as an idempotent receipt.
          if (granted.project && !presence && !reason && turns.length) {
            const seen = turns.filter((t) => t.state === "done").map((t) => t.id);
            if (seen.length)
              await tx.query(
                `INSERT INTO torchling_governance.a_event
 (org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,recipient_ref)
 SELECT $1,$2,'project-dm-read:'||d.id::text,t.seq,gen_random_uuid(),t.seq::text,'project-dm-read',$3,d.id::text,
 encode(sha256(convert_to(d.id::text||':'||t.seq::text,'UTF8')),'hex'),$3
 FROM torchling_governance.bot_dm d JOIN torchling_governance.bot_dm_turn t ON t.conversation=d.id
 WHERE d.org=$1 AND d.member_id=$3 AND d.bot=$4 AND d.id=$5 AND t.seq=ANY($6::bigint[]) AND t.state='done'
 AND NOT torchling_governance.workbench_hidden('service',d.id::text,t.seq::text)
 ON CONFLICT DO NOTHING`,
                [org, granted.space, uid, bot, d.rows[0]?.id, seen],
              );
          }
          if (!presence && live?.register && turns.length && !reason) {
            const controls = await tx.query<{
              id: string;
              requestId: string;
              dispositionId: string;
              state: string;
              expectedRevision: string;
            }>(
              `SELECT DISTINCT ON(c.message_id) c.message_id AS id,e.operation_id AS "requestId",c.disposition_id AS "dispositionId",c.stop_state AS state,e.rev_before::text AS "expectedRevision"
              FROM torchling_governance.a_turn_control c JOIN torchling_governance.a_event e
              ON e.org=c.org AND e.space_id=c.space_id AND e.stream_id=c.root_turn AND e.actor=c.sender_id AND e.kind='recall' AND e.detail_ref=c.disposition_id
              WHERE c.org=$1 AND c.space_id=$2 AND c.conversation_id=$3 AND c.sender_id=$4 AND c.channel='service' AND c.root_turn=c.turn_id
              AND c.message_id=ANY($5::text[]) ORDER BY c.message_id,e.seq`,
              [org, granted.space, d.rows[0]?.id, uid, turns.map((t) => t.id)],
            );
            const map = new Map(controls.rows.map((x) => [x.id, x]));
            for (const t of turns) if (map.has(t.id)) t.disposition = map.get(t.id);
          }
          await tx.query("COMMIT");
          // Account-only message lists have no space-scoped preview feed. Return
          // presence only, after the same audience and hidden-turn checks as history.
          if (presence) {
            return c.json({
              uid,
              bot,
              hasHistory: turns.length > 0,
              readOnlyReason: reason ?? null,
            });
          }
          return c.json({
            turns,
            threadId: selected,
            topics,
            uid,
            bot,
            hasHistory: historyOnly || turns.length > 0,
            conversationId: d.rows[0]?.id,
            reviewer: !historyOnly && granted.reviewer,
            representative: audience.representative,
            canSend: !reason,
            canUpload: !reason,
            readOnly: Boolean(reason),
            ...(reason ? { readOnlyReason: reason } : {}),
            ...(granted.project ? { project: true } : {}),
            guide: granted.project
              ? {
                  description: granted.description ?? "",
                  color: granted.color,
                  avatarSet: granted.avatarSet,
                  responsibilities: granted.description ?? "",
                  collaboration: "",
                  example: "",
                  revision: 0,
                  canManageReaders: false,
                  canEdit: false,
                }
              : historyOnly
                ? null
                : {
                    description: granted.description,
                    color: granted.color,
                    avatarSet: granted.avatarSet,
                    responsibilities: granted.responsibilities ?? "",
                    collaboration: granted.collaboration ?? "",
                    example: granted.example ?? "",
                    revision: granted.revision,
                    canManageReaders: Boolean(granted.admin),
                    canEdit,
                  },
          });
        } catch (e) {
          if (!released) await tx.query("ROLLBACK");
          if (e instanceof Error && "code" in e && e.code === "42501")
            return c.json({ error: "无法访问此私聊" }, 403);
          throw e;
        } finally {
          if (!released) tx.release();
        }
      },
    );
  }
}
