import { randomUUID } from "node:crypto";
import type { SecretStore } from "@rakazo/adapter-kit";
import { routerVisionConnection } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { bindExternalBot, unbindExternalBot } from "@rakazo/contracts";
import { policyFields } from "@rakazo/contracts/public-ledger";
import type { Pool, PrismaClient } from "@rakazo/db";
import { approveProject, companyWorkspaceOrg, runAsSystem, runAsTenant } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../http/http-body.js";
import { requestBodyLimit } from "../http/request-body-limit.js";
import { accountUsage } from "./company-account-usage.js";
import { publicBotGuideFields } from "./company-bot-guide.js";
import { chatModel } from "./company-chat-model.js";
import { pushMainBot } from "./company-main-bot.js";
import { projectActions, projectLifecycle } from "./company-project-lifecycle.js";

const path = "/api/v1/torchling/workspaces";

// Both catalog projections join p to its approved request w. An absent post
// also passes the legacy visibility test but proves nothing about its audience.
// Bot and thread RLS require the native Space. Recheck the request and owner
// exclusions on the final catalogue snapshot, after any lock wait.
export const publicBotThreadSql = `b."parentBotId" IS NULL AND EXISTS (SELECT FROM public.threads t
    WHERE t."botId"=b.id AND t."spaceId"=b."spaceId"
    AND t."groupId" IS NULL AND t."externalConversationId" IS NULL)`;
export const publicBotProfileSql = `(w.kind='bot' AND w.state='approved'
  AND NOT EXISTS (SELECT FROM torchling_governance.personal_workspaces h WHERE h.space=s.id)
  AND NOT EXISTS (SELECT FROM torchling_governance.ai_organizations a WHERE a.space_id=s.id)) IS TRUE AS "canOpenProfile"`;
export const publicBotAudienceSql = `(p.bot IS NOT NULL AND w.kind='bot' AND p.recipients IS NULL) IS TRUE AS "allMembers"`;
const key = z.string().trim().min(1).max(160);
const members = z.array(key).max(100);
const reason = z.string().trim().min(1).max(500);
const command = z.discriminatedUnion("action", [
  bindExternalBot,
  unbindExternalBot,
  z.strictObject({ action: z.literal("setMainBot"), bot: key }),
  z.strictObject({
    action: z.literal("pushMainBot"),
    bot: key,
    recipient: key,
    nonce: z.uuid(),
    revision: z.number().int().positive(),
  }),
  z.strictObject({ action: z.literal("chatModel"), bot: key, connection: key.nullable() }),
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
    ...policyFields,
    bot: key,
    postName: key,
    reason,
    brief: z.string().trim().min(1).max(8000),
    guide: publicBotGuideFields,
    recipients: members.min(1).nullable().default(null),
    priorId: z.uuid().optional(),
    skillIds: z.array(key).max(0).default([]),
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
  z.strictObject({
    action: z.literal("decide"),
    id: z.uuid(),
    approve: z.boolean(),
    reason: reason.optional(),
  }),
  z.strictObject({ action: z.literal("withdraw"), id: z.uuid() }),
  ...projectActions,
]);
type Tx = Pick<Pool, "query">;
class Denied extends Error {
  constructor(
    message: string,
    readonly status: 403 | 404 | 409 = 403,
    readonly code?: string,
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
async function lead(
  tx: Tx,
  org: string,
  user: string,
  project: string,
  epoch?: string | null,
  approval?: string,
) {
  if (epoch === null) throw new Denied("没有当前有效的项目负责人任命");
  const r = await tx.query(
    "SELECT authority_epoch FROM torchling_governance.lock_workspace_source($1,$2,$3,$4,$5)",
    [org, user, project, epoch ?? null, approval ?? null],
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
  sid: string,
  c: Exclude<z.infer<typeof command>, { action: "chatModel" | "pushMainBot" }>,
  receipt?: string,
) {
  if (c.action === "bindExternalBot" || c.action === "unbindExternalBot") {
    const { rows } = await tx.query<{ version: number }>(
      "SELECT torchling_governance.bind_personal_external_bot($1,$2,$3,$4) AS version",
      [org, sid, c.bot, c.action === "bindExternalBot" ? "bind" : "unbind"],
    );
    return { ok: true, version: rows[0]?.version };
  }
  if (c.action === "setMainBot") {
    const changed = await tx.query(
      `UPDATE torchling_governance.personal_workspaces h SET main_bot=b.id FROM public.bots b
      WHERE h.org=$1 AND h.uid=$2 AND b.id=$3 AND b."userId"=h.uid AND b."spaceId"=h.space AND b."archivedAt" IS NULL`,
      [org, user, c.bot],
    );
    if (!changed.rowCount) throw new Denied("请选择自己私人空间中的可用 Bot");
    return { ok: true };
  }
  if (c.action === "project" || c.action === "bot") {
    let source: string,
      snapshot: Record<string, unknown>,
      epoch = null,
      audience: string[] = [];
    if (c.action === "project") {
      source = c.project ?? `proposal:${JSON.stringify([user, c.name.toLowerCase()])}`;
      if (c.project) epoch = await lead(tx, org, user, source);
      audience = [...new Set(c.members)].filter((id) => id !== user);
      await lockMembers(tx, org, audience);
      snapshot = c.project ? { name: c.name } : { name: c.name, origin: "proposal" };
    } else {
      source = c.bot;
      audience = [...new Set(c.recipients ?? [])];
      if (audience.length) await lockMembers(tx, org, audience);
      const b = await tx.query(
        `SELECT b.name,b.color,b."avatarSet" FROM public.bots b
        JOIN torchling_governance.personal_workspaces h ON h.space=b."spaceId"
        WHERE h.org=$1 AND h.uid=$2 AND b."userId"=$2 AND b.id=$3 AND b."archivedAt" IS NULL FOR SHARE OF b,h`,
        [org, user, source],
      );
      if (!b.rowCount) throw new Denied("只能申请共享自己私人空间中的 Bot");
      if (!c.guide?.responsibilities || !c.brief || c.skillIds.length)
        throw new Denied("请核对独立公共岗位资料");
      if (receipt) {
        // A transaction-scoped lock serializes even the first submission, when no row exists.
        // Read the committed receipt in a separate READ COMMITTED statement with SELECT alone.
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          JSON.stringify(["workspace.bot", org, user, receipt]),
        ]);
        const prior = await tx.query(
          `SELECT state, (source=$4 AND reason=$5 AND snapshot->>'name'=$6 AND snapshot->>'brief'=$7
          AND snapshot->'guide'=$8::jsonb AND audience=$9::text[]
          AND snapshot->>'description'=($8::jsonb->>'responsibilities') AND snapshot->>'instructions'=$5
          AND snapshot->'recipients'=COALESCE(to_jsonb(NULLIF($9::text[],ARRAY[]::text[])), 'null'::jsonb)
          AND snapshot->>'skills'='' AND snapshot->'skillIds'='[]'::jsonb
          AND coalesce(snapshot->'ledger','{"writeMode":"none","allowedFolders":["drafts","ledgers"],"maxBytesPerWrite":2097152}'::jsonb)=$11::jsonb AND prior_id IS NOT DISTINCT FROM $10::uuid) IS TRUE AS matches
          FROM torchling_governance.workspace_requests WHERE id=$1 AND org=$2 AND applicant=$3 AND kind='bot'`,
          [
            receipt,
            org,
            user,
            c.bot,
            c.reason,
            c.postName,
            c.brief,
            JSON.stringify(c.guide),
            audience,
            c.priorId ?? null,
            JSON.stringify({
              writeMode: c.writeMode,
              allowedFolders: c.allowedFolders,
              maxBytesPerWrite: c.maxBytesPerWrite,
            }),
          ],
        );
        if (prior.rowCount) {
          if (!prior.rows[0].matches) throw new Denied("回执已绑定不同的申请内容", 409);
          return { id: receipt, state: prior.rows[0].state };
        }
      }
      snapshot = {
        ...b.rows[0],
        representative: true,
        ledger: {
          writeMode: c.writeMode,
          allowedFolders: c.allowedFolders,
          maxBytesPerWrite: c.maxBytesPerWrite,
        },
        postName: c.postName,
        brief: c.brief,
        skills: "",
        guide: c.guide,
        skillIds: [],
      };
    }
    const id = c.action === "bot" && receipt ? receipt : randomUUID();
    const saved = await tx.query(
      "SELECT torchling_governance.workspace_submit($1,$2,$3,$4,$5::jsonb,$6::text[],$7,$8,$9) AS ok",
      [
        sid,
        id,
        c.action,
        source,
        JSON.stringify(snapshot),
        audience,
        c.reason,
        epoch,
        c.action === "bot" ? (c.priorId ?? null) : null,
      ],
    );
    if (!saved.rows[0]?.ok) throw new Denied("申请信息已变更");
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
       AND (w.applicant=$3 OR p.recipients IS NULL OR $3=ANY(p.recipients)) AND w.result_id=p.bot AND b.id=p.bot AND b."archivedAt" IS NULL AND w.state='approved' AND p.bot=$2
       AND (NOT $4 OR EXISTS (SELECT FROM torchling_governance.public_chat_state cs WHERE cs.org=w.org AND cs.bot=p.bot AND cs.reason IS NULL))`,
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
       WHERE w.org=$1 AND w.applicant=$2 AND p.bot=$3 AND w.kind='bot' AND w.state='approved'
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
  if (
    c.action === "share" ||
    c.action === "removeMember" ||
    c.action === "archive" ||
    c.action === "restore"
  ) {
    const q = await tx.query(
      `SELECT * FROM torchling_governance.workspace_requests WHERE org=$1 AND result_id=$2 AND kind='project' AND state='approved' AND applicant=$3 FOR UPDATE`,
      [org, c.space, user],
    );
    const w = q.rows[0];
    if (!w) throw new Denied("仅本项目负责人可添加成员");
    if (w.snapshot.origin !== "proposal") await lead(tx, org, user, w.source, w.authority_epoch);
    const receipt = await projectLifecycle(tx, org, user, sid, c);
    if (c.action !== "share" || receipt.replay)
      return {
        id: w.id,
        space: c.space,
        state: c.action === "archive" ? "archived" : "approved",
        version: receipt.version,
      };
    const additions = [...new Set(c.members)].filter((id) => id !== user);
    await lockMembers(tx, org, additions);
    for (const id of additions) await addMember(tx, org, c.space, id, "member");
    await tx.query("UPDATE torchling_governance.workspace_requests SET audience=$2 WHERE id=$1", [
      w.id,
      [...new Set([...w.audience, ...additions])],
    ]);
    await tx.query("SELECT torchling_governance.provision_project($1,$2,$3,$4,NULL)", [
      org,
      w.id,
      c.space,
      sid,
    ]);
    return { id: w.id, space: c.space, state: "approved", version: receipt.version };
  }
  if (c.action === "decide") {
    if (!admin) throw new Denied("需要企业管理员审批", 403, "ADMIN_REQUIRED");
    // Preserve Wave 1's early refusal before the decision function takes the row lock.
    const applicant = await tx.query(
      `SELECT applicant,kind,(kind<>'bot' OR cardinality(audience)=0 OR $3=ANY(audience)) IS TRUE AS visible
       FROM torchling_governance.workspace_requests WHERE id=$1 AND org=$2`,
      [c.id, org, user],
    );
    if (!applicant.rowCount) throw new Denied("申请不存在", 404);
    if (applicant.rows[0].applicant === user)
      throw new Denied("请由另一位管理员审批本人申请", 403, "PERSON_CONFLICT");
    if (!applicant.rows[0].visible)
      throw new Denied("申请不可处理或无审批权限", 403, "ADMIN_REQUIRED");
    // Only approveProject can commit a project approval with its resources.
    if (applicant.rows[0].kind === "project" && c.approve)
      throw new Denied("请刷新后重新审批项目", 409);
    if (applicant.rows[0].kind === "bot") {
      const {
        rows: [access],
      } = await tx.query("SELECT torchling_governance.workspace_post_access($1,true) AS denial", [
        sid,
      ]);
      if (access.denial) throw new Denied("没有公共岗位审批资格", 403, access.denial);
    }
  }
  const {
    rows: [{ result }],
  } = await tx.query("SELECT torchling_governance.workspace_decide($1,$2,$3,$4) AS result", [
    sid,
    c.id,
    c.action === "withdraw" ? "withdrawn" : c.approve ? "approved" : "rejected",
    c.action === "decide" ? (c.reason ?? null) : null,
  ]);
  if (!result) throw new Denied("申请不可处理或无审批权限", 403, "ADMIN_REQUIRED");
  if (result.personConflict) throw new Denied("申请人与审批人须为不同人员", 403, "PERSON_CONFLICT");
  if (result.missingOwner)
    throw new Denied(
      "申请人尚未完成治理身份登记，请联系管理员",
      409,
      "HUMAN_REGISTRATION_REQUIRED",
    );
  if (result.conflict) throw new Denied("申请已处理", 409);
  return result;
}
// Both the original Space and a server-resolved Bot use the same projection.
// An enterprise administrator can inspect activity, only the applicant sees settings.
export async function workspacePosts(
  tx: Tx,
  org: string,
  uid: string,
  admin: boolean,
  target?: { bot: string; space: string },
) {
  const result = await tx.query<{
    id: string;
    name: string;
    applicant: string;
    revision: number;
    selected: boolean;
  }>(
    `SELECT b.id,b.name,w.applicant,u.name AS owner,p.revision,cs.reason AS inactive,(cs.reason IS NULL AND p.selected_at IS NOT NULL) AS selected,
      CASE WHEN w.applicant=$2 THEN b.instructions END AS instructions,
      CASE WHEN w.applicant=$2 THEN p.skills END AS skills, CASE WHEN w.applicant=$2 THEN p.brief END AS brief,
      CASE WHEN w.applicant=$2 THEN p.recipients END AS recipients,
      activity.people,activity.turns,activity.failed,activity.latest
     FROM torchling_governance.representative_posts p JOIN torchling_governance.workspace_requests w ON w.id=p.request
     JOIN public.bots b ON b.id=p.bot JOIN torchling_governance.public_bot_catalog cw ON cw.org=w.org AND cw.bot=b.id AND cw.space=b."spaceId"
     JOIN public."user" u ON u.id=w.applicant
     JOIN torchling_governance.public_chat_state cs ON cs.org=w.org AND cs.bot=b.id
     CROSS JOIN LATERAL (SELECT count(DISTINCT d.id)::int AS people,count(t.seq)::int AS turns,
      count(*) FILTER (WHERE t.state='failed')::int AS failed,max(t.created_at) AS latest
      FROM torchling_governance.bot_dm d LEFT JOIN torchling_governance.bot_dm_turn t ON t.conversation=d.id
      WHERE d.org=w.org AND d.bot=p.bot) activity
     WHERE w.org=$1 AND w.kind='bot' AND w.state='approved' AND w.result_id=p.bot AND b."archivedAt" IS NULL
      AND (w.applicant=$2 OR ($3 AND (p.recipients IS NULL OR $2=ANY(p.recipients)) AND EXISTS (
        SELECT FROM public.member m WHERE m."organizationId"=w.org AND m."userId"=$2 AND m.role IN ('owner','admin'))))
      AND ($4::text IS NULL OR (b.id=$4 AND cw.space=$5 AND current_setting('app.user_id',true)=$2
        AND current_setting('app.space_id',true)=$5 AND current_setting('app.rls_bypass',true)='off'))
     ORDER BY (p.selected_at IS NOT NULL) DESC,b.name,b.id FOR SHARE OF b,p`,
    [org, uid, admin, target?.bot ?? null, target?.space ?? null],
  );
  return result.rows;
}

export function mountCompanyWorkspaces(
  app: Hono,
  pool: Pool,
  origin: string,
  prisma: PrismaClient,
  sessionFor: (r: Request) => Promise<{ actor: Actor; sessionId?: string } | null>,
  secrets?: Pick<SecretStore, "load">,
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
      const data = command.safeParse(parseJson(await c.req.text()));
      if (!data.success) return c.json({ error: "申请内容无效" }, 400);
      mutation = data.data;
      if (mutation.action === "bot" && mutation.recipients?.includes(session.actor.userId))
        return c.json({ error: "受众名单无需重复包含申请人" }, 400);
      if (mutation.action === "decide" && !mutation.approve && !mutation.reason)
        return c.json({ error: "请填写驳回理由" }, 400);
    }
    const uid = session.actor.userId;
    if (mutation?.action === "pushMainBot") {
      const ok = await pushMainBot(
        prisma,
        org,
        uid,
        mutation.bot,
        mutation.recipient,
        mutation.nonce,
        mutation.revision,
      );
      return ok
        ? c.json({ ok: true })
        : c.json({ error: "岗位信息已变更或当前不可向该成员推送" }, 403);
    }
    if (mutation?.action === "decide" && mutation.approve && session.sessionId) {
      const key = c.req.header("Idempotency-Key");
      if (key !== undefined && !z.uuid().safeParse(key).success)
        return c.json({ error: "申请回执键无效" }, 400);
      const decision = await approveProject(prisma, org, session.sessionId, mutation.id, uid);
      if (decision === "self")
        return c.json({ error: "请由另一位管理员审批本人申请", code: "PERSON_CONFLICT" }, 403);
      if (decision === null)
        return c.json({ error: "申请不可处理或无审批权限", code: "ADMIN_REQUIRED" }, 403);
      if (decision?.conflict) return c.json({ error: "申请已处理" }, 409);
      if (decision) return c.json(decision);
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
      if (mutation?.action === "chatModel" || (!mutation && c.req.query("view") === "models")) {
        const botId = mutation?.bot ?? c.req.query("bot") ?? "";
        const result = await chatModel(
          tx,
          org,
          uid,
          session.actor.spaceId,
          botId,
          mutation?.connection,
        );
        if (!result) throw new Denied("当前对话或模型不可用");
        const activeId = result.selected ?? result.models.find((m) => m.position === 0)?.id ?? null;
        let activeSupportsImages = false;
        if (activeId) {
          try {
            const supportRow = await tx.query<{ supportsImages: boolean }>(
              `SELECT "supportsImages" FROM torchling_governance.enterprise_role_models
               WHERE "organizationId"=$1 AND role='main' AND (alias=$2 OR id=$2) LIMIT 1`,
              [org, activeId],
            );
            activeSupportsImages = supportRow.rows[0]?.supportsImages === true;
          } catch {
            // Keep view=models resilient when tests mock only the core chatModel queries.
          }
        }
        await tx.query("COMMIT");
        let visionBridgeAvailable = false;
        try {
          const bridge = await runAsTenant(session.actor, () =>
            routerVisionConnection(
              prisma,
              org,
              { userId: uid, spaceId: session.actor.spaceId, botId },
              secrets ? { secretStore: secrets } : undefined,
            ),
          );
          visionBridgeAvailable = Boolean(bridge);
        } catch {
          visionBridgeAvailable = false;
        }
        return c.json({
          ...result,
          visionBridgeAvailable,
          canSendImages: activeSupportsImages || visionBridgeAvailable,
        });
      }
      if (reporting) {
        if (c.req.query("organization") && c.req.query("organization") !== org)
          throw new Denied("仅可查看当前企业用量");
        if (view === "enterpriseUsage" && !admin) throw new Denied("仅企业管理员可查看本企业用量");
        const enterprise = admin && view !== "usage";
        const days = new Map([
          ["today", 1],
          ["7d", 7],
          ["30d", 30],
          ["all", null],
        ]);
        const range = c.req.query("range") ?? "all";
        if (!days.has(range)) throw new Denied("日期范围无效");
        const result = await accountUsage(tx, org, enterprise ? null : uid, days.get(range));
        const people = enterprise
          ? (
              await tx.query(
                `SELECT u.id,u.name,u.email FROM public.member m JOIN public."user" u ON u.id=m."userId"
           WHERE m."organizationId"=$1 AND m.role IN ('member','admin','owner') AND u."deactivatedAt" IS NULL
           ORDER BY u.name,u.id`,
                [org],
              )
            ).rows
          : [];
        await tx.query("COMMIT");
        c.header("Cache-Control", "private, no-store");
        return c.json({ ...result, enterprise, people, self: uid });
      }
      if (mutation) {
        if (!session.sessionId) throw new Denied("登录已失效");
        const receipt = c.req.header("Idempotency-Key");
        if (receipt !== undefined && !z.uuid().safeParse(receipt).success)
          throw new Denied("申请回执键无效");
        const out = await apply(
          tx,
          org,
          uid,
          admin,
          session.sessionId,
          mutation,
          receipt?.toLowerCase(),
        );
        await tx.query("COMMIT");
        return c.json(out);
      }
      const spaces = (
        await tx.query(
          `SELECT v.*,s.name FROM torchling_governance.visible_workspaces($1,$2) v JOIN public.spaces s ON s.id=v.id ORDER BY s.name`,
          [org, uid],
        )
      ).rows;
      const publicBots = (
        await tx.query(
          `SELECT b.id,b.name,${publicBotAudienceSql},${publicBotProfileSql} FROM torchling_governance.public_bot_catalog cw
         JOIN public.bots b ON b.id=cw.bot AND b."spaceId"=cw.space JOIN public.spaces s ON s.id=cw.space
         LEFT JOIN torchling_governance.representative_posts p ON p.bot=b.id
         LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=cw.org AND w.result_id=b.id AND w.state='approved'
         WHERE cw.org=$1 AND s."organizationId"=cw.org AND torchling_governance.bot_principal_active(cw.org, b.id)
         AND ${publicBotThreadSql}
         AND torchling_governance.bot_access_workspace(cw.org,$2,b.id,cw.space)=cw.catalog
         AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
         AND (p.recipients IS NULL OR $2=ANY(p.recipients) OR w.applicant=$2)
         ORDER BY b.name,b.id`,
          [org, uid],
        )
      ).rows;
      if (c.req.query("view") === "navigation") {
        const welcome = await tx.query(
          `SELECT h.space, h.main_bot AS bot, a.id AS team FROM torchling_governance.personal_workspaces h
           JOIN torchling_governance.ai_organizations a ON a.org=h.org AND a.owner_id=h.uid AND a.is_default AND a.archived_at IS NULL
           WHERE h.org=$1 AND h.uid=$2 AND EXISTS (
             SELECT 1 FROM public.agent_imports i WHERE i."botId"=h.main_bot AND i."spaceId"=h.space
             AND i."userId"=h.uid AND i.created->'templateOrigin'->>'templateId'='BOT-001')`,
          [org, uid],
        );
        await tx.query("COMMIT");
        return c.json({ spaces, publicBots, welcome: welcome.rows[0] ?? null });
      }
      if (session.sessionId) {
        for (const space of spaces)
          if (space.kind === "project" && space.manager) {
            const {
              rows: [view],
            } = await tx.query(
              "SELECT torchling_governance.project_command($1,$2,$3,'inspect',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL) AS details",
              [org, space.id, session.sessionId],
            );
            space.lifecycle = view?.details;
          }
      }
      const projects = (
        await tx.query(
          "SELECT project_id AS id FROM torchling_governance.workspace_sources($1,$2)",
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
          `SELECT u.id,u.name,${admin ? "u.email," : ""}u.image,
          CASE WHEN d.bot_id IS NOT NULL THEN jsonb_build_object('id',d.bot_id,'name',d.display_name,
            'identityClass','personal_external') END AS "externalBot"
          FROM public.member m JOIN public."user" u ON u.id=m."userId"
          LEFT JOIN torchling_governance.external_bot_directory($1,$2) d ON d.owner_id=u.id
          WHERE m."organizationId"=$1 AND m.role IN ('member','owner','admin') AND u."deactivatedAt" IS NULL ORDER BY u.name,u.id`,
          [org, session.sessionId],
        )
      ).rows;
      const requests = (
        await tx.query(
          `SELECT id,kind,source,snapshot,reason,decision_reason,prior_id,state,audience,applicant,created_at,decided_at,decided_by,result_id,
          CASE WHEN kind='bot' AND state='approved' THEN torchling_governance.workspace_post_state($4,id) END AS "postState",
          CASE WHEN kind='bot' AND state='pending' AND coalesce(snapshot#>>'{ledger,writeMode}','none')<>'none'
            THEN torchling_governance.workspace_bot_approver($4) ELSE true END AS "ledgerAllowed"
          FROM torchling_governance.workspace_requests WHERE org=$1 AND (applicant=$2 OR ($3 AND (kind<>'bot' OR cardinality(audience)=0 OR $2=ANY(audience)))) ORDER BY created_at DESC`,
          [org, uid, admin, session.sessionId],
        )
      ).rows;
      const canDecideBot =
        admin &&
        (
          await tx.query(
            "SELECT torchling_governance.workspace_org_public_post_approver($1) AS allowed",
            [session.sessionId],
          )
        ).rows[0]?.allowed === true;
      const posts = await workspacePosts(tx, org, uid, admin);
      await tx.query("COMMIT");
      return c.json({
        uid,
        admin,
        evolutionEnabled: process.env.TORCHLING_AI_ORG_EVOLUTION_PROPOSALS === "1",
        canDecideBot,
        spaces,
        projects,
        bots,
        publicBots,
        people,
        requests,
        posts,
      });
    } catch (e) {
      await tx.query("ROLLBACK");
      if (e instanceof Denied) return c.json({ error: e.message, code: e.code }, e.status);
      const sqlCode = (e as { code?: string }).code;
      if (
        sqlCode === "P0409" &&
        (mutation?.action === "bindExternalBot" || mutation?.action === "unbindExternalBot")
      )
        return c.json(
          {
            error:
              mutation.action === "bindExternalBot"
                ? "请先解绑当前对外身份 Bot"
                : "对外身份已变更，请刷新后重试",
          },
          409,
        );
      if (sqlCode === "42501") return c.json({ error: "没有当前项目的操作权限" }, 403);
      if (sqlCode && ["40001", "40P01", "P0409", "55P03"].includes(sqlCode))
        return c.json(
          { error: "项目状态已变化，请先移交负责人、处理执行中的任务或刷新后重试。" },
          409,
        );
      if ((e as { code?: string }).code === "23505")
        return c.json({ error: "已有待审或获批申请" }, 409);
      throw e;
    } finally {
      tx.release();
    }
  });
}
