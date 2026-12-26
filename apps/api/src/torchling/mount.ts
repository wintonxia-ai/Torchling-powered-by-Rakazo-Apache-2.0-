import { AsyncLocalStorage } from "node:async_hooks";
import type { KeyObject } from "node:crypto";
import { createHmac, createPublicKey } from "node:crypto";
import { decisionContinuationPrompt, wakeRun } from "@rakazo/adapters";
import type { FilePointerTokenClaims, FilePointerTokenVerifier } from "@rakazo/adapters/dual-mode";
import { PrismaDualModeBindingStore } from "@rakazo/adapters/dual-mode";
import { externalSigner } from "@rakazo/adapters/external-ai-org";
import type { Pool, PrismaClient } from "@rakazo/db";
import {
  appendEventInTransaction,
  companyWorkspaceOrg,
  contentEncryptionOf,
  createDb,
  createPool,
  createThreadMessageInTransaction,
  currentDbContext,
  runAsTenant,
} from "@rakazo/db";
import { chatDraftService } from "@rakazo/db/torchling-bot-drafts";
import { getLogger } from "@rakazo/logging";
import type { Handler, MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { matchedRoutes } from "hono/route";
import { z } from "zod";
import type { requestSessions } from "../auth/request-session.js";
import { mountBotAccess } from "../bot-access/public-api-routes.js";
import type { RouterDeps } from "../router.js";
import { memberLifecycle } from "../routes/company-member-lifecycle.js";
import {
  auditReader,
  historyOnlySql,
  mountCompanyPrivateChat,
  reviewBotScope,
} from "../routes/company-private-chat.js";
import {
  mountCompanyWorkspaces,
  publicBotAudienceSql,
  publicBotProfileSql,
  publicBotThreadSql,
  workspacePosts,
} from "../routes/company-workspaces.js";
import {
  createPublicKeyResolverFromVerifyRings,
  mountDualModeRoutes,
} from "../routes/dual-mode/mount.js";
import { mountEngineeringCallback } from "../routes/engineering/engineering-callback.js";
import { mountEngineeringCapabilities } from "../routes/engineering/engineering-capabilities.js";
import { mountEngineeringFiles } from "../routes/engineering/engineering-files.js";
import { mountExecutionRouter } from "../routes/engineering/execution-router.js";
import { mountExternalAdmin } from "../routes/external-ai-org/admin.js";
import { mountGateway } from "../routes/external-ai-org/mount.js";
import { mountComposer } from "../routes/governance/composer-and-grok-permissions.js";
import { mountBotDebug } from "../routes/operations/bot-debug.js";
import { mountBusinessSync } from "../routes/operations/business-sync.js";
import { mountWorkflowDrafts } from "../routes/operations/workflow-drafts.js";
import { mountWorkflowRuns } from "../routes/operations/workflow-runs.js";
import { mountAiOrganizations } from "../routes/organization/ai-organizations.js";
import { mountDirectoryCredentials } from "../routes/organization/directory-credentials.js";
import { mountEnterpriseStandards } from "../routes/organization/enterprise-standards.js";
import { mountHoldRoute } from "../routes/organization/isolated-governance.js";
import { mountPersonalPositions } from "../routes/organization/personal-positions.js";
import { mountPrivatePositions } from "../routes/organization/private-positions.js";
import { mountPublicAppointments } from "../routes/organization/public-appointments.js";
import { mountPublicLedgers } from "../routes/organization/public-ledgers.js";
import { mountBotSkillBindings } from "../routes/skills/bot-skill-bindings.js";
import { mountPersonalSkillTraining } from "../routes/skills/personal-skill-training.js";
import { mountSkillCenter } from "../routes/skills/skill-center.js";
import { mountSkillRoles } from "../routes/skills/skill-role-configuration.js";
import { evolutionBase, mountEvolutionProposals } from "../routes/stage-a/evolution/index.js";
import { mountTorchlingBotAccess } from "../routes/torchling-bot-access/index.js";
import { projectBotSql } from "../routes/torchling-bot-access/sql.js";
import { mountTorchlingConnected } from "../routes/torchling-connected/index.js";
import type { CustomerGateway } from "../routes/torchling-customer/index.js";
import { mountTorchlingCustomer } from "../routes/torchling-customer/index.js";
import { mountTorchlingDevices } from "../routes/torchling-devices/index.js";
import { mountTorchlingLocalOrca } from "../routes/torchling-devices/local-orca.js";
import { mountDialogues } from "../routes/torchling-dialogues/index.js";
import { mountFileSpaces } from "../routes/torchling-file-spaces/index.js";
import { mountTorchlingGroups } from "../routes/torchling-groups/index.js";
import { mountTorchlingOrg } from "../routes/torchling-org/index.js";
import { mountTorchlingProactive } from "../routes/torchling-proactive/index.js";
import { mountTorchlingProject } from "../routes/torchling-project/index.js";
import {
  createVisualStudioUpstream,
  mountVisualStudio,
} from "../routes/torchling-visual-studio/index.js";
import { activateWave5 } from "../routes/torchling-work/access.js";
import { mountTorchlingWorkExecution } from "../routes/torchling-work/execution.js";
import { mountDefaultGoals, mountTorchlingWork } from "../routes/torchling-work/index.js";
import { WorkError } from "../routes/torchling-work/model.js";
import {
  mountTorchlingWorkBinding,
  torchlingWorkCompletion,
} from "../routes/torchling-work-binding/index.js";
import { botWorkDeliveryEnabled } from "../routes/torchling-work-binding/switch.js";
import type { WorkbenchRuntime } from "../routes/torchling-workbench/index.js";
import { mountWorkbench } from "../routes/torchling-workbench/index.js";
import { mountProjectAuthority } from "../webhooks/project-authority.js";
import { mountAiMeetings } from "./ai-meetings.js";
import { mountTorchlingDirectoryGrants } from "./directory-grants/index.js";
import { localOrcaHostEnabled } from "./execution/local-orca-policy.js";
import { mountGovernanceEvidence } from "./governance-evidence.js";
import { mountLiveMeetings } from "./live-meetings/routes.js";
import type { MeetingEnv } from "./live-meetings/wiring.js";
import { composeLiveMeetings } from "./live-meetings/wiring.js";
import { createLiveMeetingRuntime } from "./live-meetings-runtime/index.js";
import {
  LocalBrowserRelayRegistry,
  mountLocalBrowserRoutes,
  resolveAllowedExtensionOrigin,
} from "./local-browser/index.js";
import { registerWavePool } from "./wave5/pool-role.js";
import { mountWave5P1 } from "./wave5/routes-p1.js";
import { mountWave5P2 } from "./wave5/routes-p2.js";
import type { DecisionDelivery } from "./wave5/work-decisions.js";
import { mountWorkDecisions } from "./wave5/work-decisions-routes.js";

type Sessions = Pick<ReturnType<typeof requestSessions>, "requestSession" | "readSession">;
type Session = NonNullable<Awaited<ReturnType<Sessions["requestSession"]>>>;
export type TorchlingRuntimeFlags = Readonly<{
  org: string | undefined;
  v3Modules: boolean;
  workBinding: boolean;
  botWorkDelivery: boolean;
  orcaLocalHost: boolean;
  remoteGatewayHost: false;
  connectedContentRead: false;
  connectedContentWrite: false;
  customerPortal: boolean;
}>;

// Only the composition root can opt in to the customer test surface. A request,
// a gateway alone or an environment variable cannot enable it.
export function resolveTorchlingRuntimeFlags(
  isolatedDrafts: boolean,
  flags?: Pick<TorchlingRuntimeFlags, "customerPortal">,
): TorchlingRuntimeFlags {
  const org = companyWorkspaceOrg();
  const production =
    process.env.NODE_ENV === "production" && process.env.TORCHLING_PRODUCTION_GOVERNANCE === "1";
  const v3Modules =
    !!org && (isolatedDrafts || production || process.env.NODE_ENV === "development");
  const workBinding =
    isolatedDrafts && v3Modules && process.env.TORCHLING_ISOLATED_WORK_BINDING === "1";
  return {
    org,
    v3Modules,
    workBinding,
    botWorkDelivery: workBinding && botWorkDeliveryEnabled(),
    orcaLocalHost: isolatedDrafts && v3Modules && localOrcaHostEnabled(),
    remoteGatewayHost: false,
    connectedContentRead: false,
    connectedContentWrite: false,
    customerPortal: v3Modules && process.env.NODE_ENV === "test" && flags?.customerPortal === true,
  };
}

import { mountLive } from "./stage-a-composition/live.js";
import { takeLive } from "./stage-a-composition/registry.js";
import { mountDocumentRuntime } from "./stage-a-composition/upgrade.js";
import { mountViews } from "./stage-a-composition/views.js";

type Platform = {
  liveMeetingEnv?: MeetingEnv;
  workbench?: WorkbenchRuntime;
  localBrowser?: LocalBrowserRelayRegistry;
  pool: Pool | undefined;
  isolatedDrafts: boolean;
  flags?: Pick<TorchlingRuntimeFlags, "customerPortal">;
  customerGateway?: CustomerGateway;
  sessions: Sessions;
  routerDeps: Pick<RouterDeps, "prisma" | "auth" | "events" | "secrets" | "env"> &
    Partial<
      Pick<
        RouterDeps,
        | "artifacts"
        | "jobs"
        | "userDevices"
        | "sandbox"
        | "pushTokens"
        | "meetings"
        | "meetingCalendar"
      >
    >;
  extensions?: readonly ((
    app: Hono,
    context: { org: string; pool: Pool; sessions: Sessions },
  ) => void)[];
};

export function decisionDelivery(
  prisma: PrismaClient,
  jobs?: RouterDeps["jobs"],
): DecisionDelivery {
  return async ({ decision: d, creator, lead, resume }) => {
    const { spaceId, decisionId } = d;
    const threadId = d.source.threadId;
    const selectedOption = d.selectedOptionIndex === null ? null : d.options[d.selectedOptionIndex];
    const payload = {
      decisionId,
      workItemId: d.workItemId,
      taskNo: d.taskNo,
      question: d.question,
      selectedOptionIndex: d.selectedOptionIndex,
      selectedOption,
      customReply: d.customReply,
      answeredBy: d.answeredBy,
      answeredAt: d.answeredAt,
    };
    const trigger = "follow_up";
    const clientNonce = `decision-resume:${decisionId}`;
    const receiptNonce = `decision-receipt:${decisionId}`;
    const receipt = await prisma.$transaction(async (tx) => {
      // Serialize concurrent replays on the conversation before looking up either nonce.
      const [source] = await tx.$queryRaw<{ id: string }[]>`SELECT t.id FROM public.threads t
 JOIN public.bots b ON b.id=${lead} AND b."spaceId"=t."spaceId" AND b."archivedAt" IS NULL
 JOIN public.member m ON m."userId"=${creator} AND m."organizationId"=${d.orgId}
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE t.id=${threadId} AND t."spaceId"=${spaceId} AND t."botId"=${d.source.botId}
 AND t."groupId" IS NULL AND t."externalConversationId" IS NULL FOR UPDATE OF t`;
      if (!source) throw new WorkError(403);
      let message = await tx.message.findUnique({
        where: { threadId_clientNonce: { threadId, clientNonce: receiptNonce } },
        select: { id: true },
      });
      if (!message) {
        const blocks = [
          { kind: "text" as const, text: `已拍板：${selectedOption?.label ?? "自定义指示"}` },
        ];
        message = await createThreadMessageInTransaction(tx, {
          threadId,
          role: "system",
          blocks,
          clientNonce: receiptNonce,
        });
        await appendEventInTransaction(tx, {
          spaceId,
          threadId,
          botId: d.source.botId,
          type: "thread.message.created",
          payload: { messageId: message.id, role: "system", blocks, decision: payload },
        });
      }
      let runId: string | null = null;
      if (resume) {
        const existing = await tx.run.findUnique({
          where: { spaceId_clientNonce: { spaceId, clientNonce } },
          select: { id: true, threadId: true, sourceMessageId: true },
        });
        if (existing && (existing.threadId !== threadId || existing.sourceMessageId !== message.id))
          throw new WorkError(409);
        if (existing) runId = existing.id;
        else {
          const owner = { spaceId, userId: creator, threadId, botId: lead };
          const prompt = decisionContinuationPrompt(trigger, clientNonce, payload);
          if (!prompt) throw new WorkError(409);
          const task = await tx.task.create({ data: { ...owner, prompt, status: "queued" } });
          const run = await tx.run.create({
            data: {
              ...owner,
              taskId: task.id,
              status: "queued",
              trigger,
              clientNonce,
              sourceMessageId: message.id,
            },
            select: { id: true },
          });
          runId = run.id;
        }
      }
      return { runId, receiptMessageId: message.id };
    });
    if (receipt.runId && jobs) await wakeRun(jobs, receipt.runId);
    return receipt;
  };
}

export function torchlingRunHooks(pool: Pool | undefined, prisma: PrismaClient) {
  return {
    onNativeRunCompleted:
      pool && process.env.TORCHLING_ISOLATED_WORK_BINDING === "1"
        ? torchlingWorkCompletion(pool, prisma)
        : undefined,
    projectDraftTool: pool ? chatDraftService(pool) : undefined,
  };
}

const prefix = "/api/v1/torchling/";
// Match Hono's selected method and template, never a prefix or an ALL body limit.
const draftEndpoints = new Set([
  `POST ${prefix}project-drafts`,
  `POST ${prefix}project-draft-dispatches`,
  `POST ${prefix}project-drafts/:id/download-link`,
  `GET ${prefix}project-drafts/downloads/:token`,
]);
type Resource = {
  bot: string;
  space: string;
  readOnlyReason?: string;
  allMembers: boolean;
  canOpenProfile: boolean;
  applicant: string | null;
  revision: number | null;
  selected: boolean;
};

// Start on the human's selected Space. A session pin, when present, must agree
// with the enterprise of that Space. Only the server's catalog can supply a
// resource Space. The LEFT JOIN keeps an empty catalog distinct from no session.
async function resources(
  pool: Pool,
  org: string,
  session: Session,
  bot: string | null,
  purpose: "history" | "audience" | "chat" | "posts" | "review",
  names?: ReadonlyMap<string, string>,
) {
  const { userId, spaceId } = session.actor;
  const tenant = currentDbContext();
  if (
    !session.sessionId ||
    !userId ||
    !spaceId ||
    tenant?.kind !== "tenant" ||
    tenant.spaceId !== spaceId ||
    tenant.userId !== userId
  )
    return null;
  const reviewer =
    purpose === "chat" || purpose === "history" || purpose === "review" ? auditReader() : null;
  const reviewScope = reviewer ? reviewBotScope : "false";
  const allowHistory = purpose === "history" || (purpose === "audience" && bot === null);
  // Only a catalogue listing or an own-history request can include inactive conversations. A targeted
  // configuration request still has to pass the active principal check.
  const audienceFilter =
    purpose !== "audience"
      ? ""
      : bot === null
        ? `AND (torchling_governance.bot_principal_active(c.org,c.bot) OR ${historyOnlySql})`
        : "AND torchling_governance.bot_principal_active(c.org,c.bot)";
  const { rows } = await pool.query<Resource | { bot: null; space: null }>(
    `SELECT allowed.bot,allowed.space,allowed."allMembers",allowed."canOpenProfile",allowed.applicant,allowed.revision,allowed.selected,allowed."readOnlyReason"
     FROM public.session ss
     JOIN public."user" u ON u.id=ss."userId" AND u."deactivatedAt" IS NULL
     JOIN public.member m ON m."userId"=u.id AND m."organizationId"=$1
     JOIN public.spaces home ON home.id=$3 AND home."organizationId"=m."organizationId"
     JOIN torchling_governance.visible_workspaces($1,$2) v ON v.id=home.id
     LEFT JOIN LATERAL (
       SELECT c.bot,c.space,${allowHistory ? "(SELECT reason FROM torchling_discussion.history(c.org,c.bot))" : "NULL::text"} AS "readOnlyReason",${publicBotAudienceSql},${publicBotProfileSql},w.applicant,p.revision,
         (p.selected_at IS NOT NULL AND EXISTS (SELECT FROM torchling_governance.public_chat_state cs
           WHERE cs.org=c.org AND cs.bot=c.bot AND cs.reason IS NULL)) AS selected
       FROM torchling_governance.public_bot_catalog c
       JOIN public.spaces s ON s.id=c.space AND s."organizationId"=c.org
       LEFT JOIN torchling_governance.representative_posts p ON p.bot=c.bot
       LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=c.org
         AND w.result_id=c.bot AND w.state='approved'
       WHERE c.org=$1 AND ($5::text IS NULL OR c.bot=$5)
         ${audienceFilter}
         AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
         AND EXISTS (SELECT 1 FROM torchling_governance.visible_workspaces($1,$2) shared
                     WHERE shared.id=c.catalog AND shared.kind='shared')
         AND CASE WHEN $9::boolean THEN u."emailVerified" AND lower(u.email)=$6 AND ${reviewScope}
             WHEN $8::boolean THEN
               w.kind='bot' AND (w.applicant=$2 OR m.role IN ('owner','admin'))
             ELSE p.recipients IS NULL OR $2=ANY(p.recipients) OR w.applicant=$2
               OR ${allowHistory ? historyOnlySql : "false"}
               OR (u."emailVerified" AND lower(u.email)=$6 AND ${reviewScope}) END
     ) allowed ON true
     WHERE ss.id=$4 AND ss."userId"=$2 AND ss."expiresAt">now()
       AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=$1)
       AND m.role IN ('owner','admin','member') AND (v.kind<>'shared' OR v.manager OR $10::boolean)
       AND home."deletingAt" IS NULL AND home."pausedAt" IS NULL
       AND current_setting('app.user_id',true)=$2 AND current_setting('app.space_id',true)=$3
       AND current_setting('app.rls_bypass',true)='off'
     ORDER BY ($7::jsonb)->>allowed.bot, allowed.bot`,
    [
      org,
      userId,
      spaceId,
      session.sessionId,
      bot,
      reviewer,
      names ? JSON.stringify(Object.fromEntries(names)) : null,
      purpose === "posts",
      purpose === "review",
      // Shared members can read the directory, never a targeted Bot or audit scope.
      bot === null && (purpose === "audience" || purpose === "posts"),
    ],
  );
  if (!rows.length) return null;
  return rows.filter((row): row is Resource => !!row.bot && !!row.space);
}

const workspaceResult = z.looseObject({
  publicBots: z.array(z.unknown()),
  admin: z.boolean().optional(),
  posts: z
    .array(
      z.looseObject({
        id: z.string(),
        name: z.string(),
        applicant: z.string(),
        revision: z.number(),
        selected: z.boolean(),
      }),
    )
    .optional(),
});

// Post management is independent of chat membership. Only visit the approved
// applicant's or administrator's catalog entries and never expose those grants
// through navigation. Keep the original Space's rows under the same final check.
async function managedPosts(
  pool: Pool,
  org: string,
  session: Session,
  body: z.infer<typeof workspaceResult>,
) {
  const { userId, spaceId } = session.actor;
  const catalog = await resources(pool, org, session, null, "posts");
  if (!catalog) return null;
  const local = new Map(body.posts?.map((post) => [post.id, post]));
  const posts = new Map<string, Awaited<ReturnType<typeof workspacePosts>>[number]>();
  const spaces = new Map<string, string>();
  for (const resource of catalog) {
    const { bot, space } = resource;
    const post =
      space === spaceId
        ? local.get(bot)
        : (
            await runAsTenant({ userId, spaceId: space }, () =>
              workspacePosts(pool, org, userId, body.admin === true, resource),
            )
          )[0];
    if (post?.id === bot) {
      posts.set(bot, post);
      spaces.set(bot, space);
    }
  }
  if (!posts.size) return [];
  const names = new Map([...posts].map(([id, p]) => [id, p.name]));
  const fresh = await resources(pool, org, session, null, "posts", names);
  if (!fresh) return null;
  // A configure may have committed while waiting on the Bot lock.
  return fresh
    .flatMap(({ bot, space, revision, applicant, selected }) => {
      const post = posts.get(bot);
      return post &&
        spaces.get(bot) === space &&
        post.revision === revision &&
        post.applicant === applicant &&
        post.selected === selected
        ? [post]
        : [];
    })
    .sort((a, b) => Number(b.selected) - Number(a.selected));
}

// A catalog can span many dedicated Spaces. Never run the rest of /workspaces
// on a Bot's connection. The final check uses the same live audience as chat.
async function publicBots(pool: Pool, org: string, session: Session, catalog: Resource[]) {
  const { userId } = session.actor;
  const names = new Map<string, string>();
  const spaces = new Map<string, string>();
  for (const { bot, space } of catalog) {
    const { rows } = await runAsTenant({ userId, spaceId: space }, () =>
      pool.query<{ id: string; name: string }>(
        `SELECT b.id,b.name FROM public.bots b
         JOIN torchling_governance.public_bot_catalog c ON c.bot=b.id AND c.space=b."spaceId"
         WHERE c.org=$1 AND b.id=$3 AND c.space=$4
           AND ${publicBotThreadSql}
           AND current_setting('app.user_id',true)=$2 AND current_setting('app.space_id',true)=$4
           AND current_setting('app.rls_bypass',true)='off'
           AND ((b."archivedAt" IS NULL AND torchling_governance.bot_access_workspace($1,$2,b.id,c.space)=c.catalog) OR ${historyOnlySql})
         FOR SHARE OF b`,
        [org, userId, bot, space],
      ),
    );
    if (rows[0]?.id === bot) {
      names.set(bot, rows[0].name);
      spaces.set(bot, space);
    }
  }
  if (!names.size) return [];
  // A concurrent configure may have committed while FOR SHARE waited. Use
  // a new statement snapshot for the final audience and database collation.
  const fresh = await resources(pool, org, session, null, "audience", names);
  if (!fresh) return null;
  // A home-scope LEFT JOIN cannot see representative_posts stored under the
  // resource Space's Bot RLS. Recheck only missing flags under that exact Space,
  // after the lock wait, without returning recipients to the app.
  for (const item of fresh) {
    const { bot, space } = item;
    if (spaces.get(bot) !== space || item.readOnlyReason || item.canOpenProfile !== false) continue;
    const { rows } = await runAsTenant({ userId, spaceId: space }, () =>
      pool.query<Pick<Resource, "allMembers" | "canOpenProfile">>(
        `SELECT ${publicBotAudienceSql},${publicBotProfileSql}
       FROM torchling_governance.public_bot_catalog c
       JOIN public.bots b ON b.id=c.bot AND b."spaceId"=c.space
       JOIN public.spaces s ON s.id=c.space AND s."organizationId"=c.org
       LEFT JOIN torchling_governance.representative_posts p ON p.bot=c.bot
       LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=c.org AND w.result_id=c.bot AND w.state='approved'
       WHERE c.org=$1 AND c.bot=$3 AND c.space=$4 AND ${publicBotThreadSql}
         AND current_setting('app.user_id',true)=$2 AND current_setting('app.space_id',true)=$4
         AND current_setting('app.rls_bypass',true)='off'
         AND torchling_governance.bot_access_workspace($1,$2,b.id,c.space)=c.catalog`,
        [org, userId, bot, space],
      ),
    );
    if (!rows[0]) spaces.delete(bot);
    else Object.assign(item, rows[0]);
  }
  return fresh.flatMap(({ bot, space, allMembers, canOpenProfile, readOnlyReason }) =>
    spaces.get(bot) === space
      ? [
          {
            id: bot,
            name: names.get(bot)!,
            allMembers: !readOnlyReason && allMembers === true,
            canOpenProfile: !readOnlyReason && canOpenProfile,
            ...(readOnlyReason ? { readOnlyReason, hasHistory: true } : {}),
          },
        ]
      : [],
  );
}

const workspaceTarget = z.object({
  action: z.enum(["configure", "chatModel", "selectPost"]),
  bot: z.string().trim().min(1).max(160),
});

// Wrap the endpoint after its existing body limit. Hono caches the body for
// the original validator. Keep the original handler in charge of every write.
function companyEndpoint(
  pool: Pool,
  org: string,
  origin: string,
  sessionFor: () => Session | undefined,
  handler: Handler,
  path: string,
  visualMode: string | undefined,
): Handler {
  const chat = path !== `${prefix}workspaces`;
  return async (c, next) => {
    const session = sessionFor();
    const deny = () => {
      c.header("Cache-Control", chat ? "private, no-store" : "no-store");
      if (chat) c.header("Vary", "Cookie");
      return c.json({ error: chat ? "无法访问此私聊" : "没有此企业空间的使用权限" }, 403);
    };
    if (!session) return deny();
    // Let the original endpoint reject malformed writes before any resource lookup.
    const post = c.req.method === "POST";
    const media =
      path.endsWith("/files") || path.endsWith("/uploads")
        ? "application/octet-stream"
        : "application/json";
    if (
      (post || c.req.method === "DELETE") &&
      (c.req.header("origin") !== new URL(origin).origin ||
        (post && c.req.header("content-type")?.split(";")[0] !== media))
    )
      return handler(c, next);
    if (chat) {
      const bot = c.req.param("bot");
      if (!bot) return deny();
      const matches = await resources(
        pool,
        org,
        session,
        bot,
        c.req.method === "GET" && path.endsWith("/private-chat") ? "history" : "chat",
      );
      if (
        matches?.length === 0 &&
        c.req.header("x-rakazo-space-id") === session.actor.spaceId &&
        (path.endsWith("/private-chat") ||
          path.endsWith("/private-chat/consent") ||
          path.endsWith("/private-chat/specs") ||
          path.endsWith("/private-chat/uploads"))
      ) {
        // Stay in the verified project tenant. Never switch to a caller-supplied Bot space.
        const project = await pool.query(projectBotSql, [
          org,
          session.actor.spaceId,
          session.actor.userId,
          bot,
        ]);
        if (project.rowCount === 1 && project.rows[0].projectId === session.actor.spaceId)
          return handler(c, next);
        return deny();
      }
      const resource = matches?.[0];
      if (!resource || matches?.length !== 1 || resource.bot !== bot) return deny();
      // The chat handler still locks b,m,u,s,ss and rechecks the audience
      // after the lock. A catalog lookup never grants access to stored turns.
      return runAsTenant({ userId: session.actor.userId, spaceId: resource.space }, () =>
        handler(c, next),
      );
    }
    const view = c.req.query("view");
    if (post || view === "models") {
      let bot = c.req.query("bot");
      let requiresPublicBot = false;
      if (post) {
        const input = await c.req.json<unknown>().catch((error: unknown) => {
          if (error instanceof SyntaxError) return null;
          throw error;
        });
        const target = workspaceTarget.safeParse(input);
        if (!target.success) return handler(c, next);
        bot = target.data.bot;
        requiresPublicBot = target.data.action !== "chatModel";
      }
      if (!bot) return handler(c, next);
      const matches = await resources(pool, org, session, bot, "audience");
      if (!matches || matches.length > 1) return deny();
      const resource = matches[0];
      // Models may also target a personal Bot in the actor's own Space.
      if (!resource) return requiresPublicBot ? deny() : handler(c, next);
      if (resource.bot !== bot) return deny();
      return runAsTenant({ userId: session.actor.userId, spaceId: resource.space }, () =>
        handler(c, next),
      );
    }
    if (["enterpriseUsage", "usage", "usageReport"].includes(view ?? "")) return handler(c, next);
    const catalog = await resources(pool, org, session, null, "audience");
    if (!catalog) return deny();
    const response = await handler(c, next);
    if (!(response instanceof Response) || !response.ok) return response;
    const body = workspaceResult.parse(await response.json());
    if (visualMode) body.visualStudioOrg = org;
    if (visualMode === "hybrid") body.visualStudioHybrid = true;
    const bots = await publicBots(pool, org, session, catalog);
    if (!bots) return deny();
    if (auditReader() && (await resources(pool, org, session, null, "review"))?.length)
      body.canReviewBots = true;
    if (view !== "navigation" && body.posts) {
      const posts = await managedPosts(pool, org, session, body);
      if (!posts) return deny();
      return c.json({ ...body, publicBots: bots, posts });
    }
    return c.json({ ...body, publicBots: bots });
  };
}

function createDualModeFilePointerVerifier(
  env: NodeJS.ProcessEnv = process.env,
): FilePointerTokenVerifier {
  const keys = new Map<string, KeyObject>();
  try {
    const active = externalSigner(env);
    if (active) {
      keys.set(active.kid, createPublicKey(active.key));
    }
  } catch {
    // Fail-closed: invalid or unconfigured signing key leaves verifier key map empty.
  }
  const rawRing = env.EXTERNAL_AI_SIGNING_RING;
  if (rawRing) {
    try {
      const parsed: unknown = JSON.parse(rawRing);
      const entries =
        parsed && typeof parsed === "object" && Array.isArray((parsed as { keys?: unknown }).keys)
          ? ((parsed as { keys: unknown[] }).keys ?? [])
          : [];
      for (const item of entries) {
        if (!item || typeof item !== "object") continue;
        const { kid, publicKey } = item as { kid?: unknown; publicKey?: unknown };
        if (
          typeof kid === "string" &&
          kid.length > 0 &&
          typeof publicKey === "string" &&
          publicKey.startsWith("-----BEGIN PUBLIC KEY-----") &&
          !keys.has(kid)
        ) {
          const keyObj = createPublicKey(publicKey);
          if (keyObj.asymmetricKeyType === "ed25519") {
            keys.set(kid, keyObj);
          }
        }
      }
    } catch {
      // Fail-closed: ignore malformed ring entries.
    }
  }
  return {
    alg: "EdDSA",
    publicKeyForKid: (kid) => keys.get(kid),
  };
}

async function resolveDualModeAclEpoch(
  pool: Pool,
  defaultOrg: string,
  identity: { readonly orgId?: string; readonly spaceId: string; readonly userId: string },
): Promise<number> {
  const effectiveOrg = identity.orgId || defaultOrg;
  if (!effectiveOrg) return 1;
  const sql = `SELECT COALESCE(MAX(fence_seq), 1)::text AS epoch
       FROM torchling_governance.a_doc_revocation_fences
       WHERE org = $1
         AND ((scope_kind = 'user_all' AND scope_key = $2)
           OR (scope_kind = 'space' AND scope_key = $3))`;
  const params = [effectiveOrg, identity.userId, identity.spaceId];
  if (typeof pool.connect === "function") {
    const client = await pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;
      await client.query(
        "SELECT set_config('app.org_id', $1, true), set_config('app.rls_bypass', 'off', true)",
        [effectiveOrg],
      );
      const { rows } = await client.query<{ epoch: string }>(sql, params);
      await client.query("COMMIT");
      inTx = false;
      const parsed = Number(rows[0]?.epoch ?? "1");
      return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
    } catch (error) {
      if (inTx) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Ignore rollback failure on a broken connection.
        }
      }
      if ((error as { code?: unknown } | null)?.code === "42P01") return 1;
      throw error;
    } finally {
      client.release();
    }
  }
  try {
    const { rows } = await pool.query<{ epoch: string }>(sql, params);
    const parsed = Number(rows[0]?.epoch ?? "1");
    return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "42P01") return 1;
    throw error;
  }
}

export function mountTorchlingPlatform(
  app: Hono,
  {
    pool,
    isolatedDrafts,
    flags,
    customerGateway,
    sessions,
    routerDeps,
    workbench,
    localBrowser,
    liveMeetingEnv,
    extensions = [],
  }: Platform,
  botAccess?: {
    deps: Parameters<typeof mountBotAccess>[1];
    oauth: Parameters<typeof mountBotAccess>[2];
  },
) {
  const runtime = resolveTorchlingRuntimeFlags(isolatedDrafts, flags);
  const { org, v3Modules } = runtime;
  const enabled = !!pool && (isolatedDrafts || !!org);
  const draftPool = isolatedDrafts && botAccess ? pool : undefined;
  const { requestSession, readSession } = sessions;
  function directoryRead(request: Request) {
    if (request.method !== "GET") return false;
    const url = new URL(request.url);
    return (
      !url.search &&
      (url.pathname === `${prefix}stage-a/approvers` || url.pathname === `${prefix}workspaces`)
    );
  }
  const resolveSession = (request: Request) =>
    directoryRead(request)
      ? requestSession(request, false, undefined, "directory")
      : requestSession(request);
  const {
    prisma,
    auth,
    events,
    secrets,
    env: { webOrigin: origin },
  } = routerDeps;
  const signedIn = new AsyncLocalStorage<Session>();
  const webOrigin = new URL(origin).origin;
  const visual = routerDeps.env.visualStudio;
  const upstream = v3Modules && visual ? createVisualStudioUpstream(visual) : null;
  // Shared members use the same visible-workspace check as group chat. The visual routes
  // independently enforce session membership and per-operation role under tenant RLS.
  const sharedRoute = (path: string) =>
    /^\/api\/torchling\/groups(?:\/|$)/.test(path) ||
    (!!upstream &&
      /^\/api\/v1\/torchling\/visual-studio\/(?:sessions(?:\/|$)|references\/search$)/.test(path));
  const tenant: MiddlewareHandler = async (c, next) => {
    if (
      pool &&
      v3Modules &&
      org &&
      /^\/api\/(?:v1\/torchling\/(?:governance\/appointments|workspaces|personal-positions|bot-skills|live-meetings|positions|work|work-decisions|goals|schedule)|torchling\/(?:work|work-overview|work-cards|work-intents|object-grants|routines|schedule|reschedules|replans|attempts|goals|space-budget|proactive|devices))(?:\/|$)/.test(
        c.req.path,
      )
    ) {
      const account = await readSession(c.req.raw, true);
      if (account?.user.id) {
        const member = await pool.query(
          'SELECT 1 FROM public.member WHERE "organizationId"=$1 AND "userId"=$2 AND role IN ($3,$4,$5)',
          [org, account.user.id, "admin", "owner", "member"],
        );
        if (member.rowCount !== 1) return c.json({ error: "无权访问", code: "FORBIDDEN" }, 403);
      }
    }
    // Public history is a read-only projection. An ordinary member cannot
    // select the shared catalog as a general RPC or mutation context.
    const history =
      org &&
      pool &&
      v3Modules &&
      c.req.method === "GET" &&
      c.req.path === `${prefix}governance/appointments` &&
      !new URL(c.req.url).searchParams.has("queue");
    const mediaSpace = c.req.query("fileSpace");
    const fileRequest =
      /^\/api\/(?:torchling\/groups\/[^/]+\/files|v1\/torchling\/(?:company-bots\/[^/]+\/private-chat\/(?:uploads|files\/[^/]+)|desk-files\/[^/]+))$/.test(
        c.req.path,
      );
    if (
      mediaSpace &&
      fileRequest &&
      c.req.method === "GET" &&
      !c.req.header("x-rakazo-space-id") &&
      /^[a-zA-Z0-9_-]{1,200}$/.test(mediaSpace)
    )
      c.req.raw.headers.set("x-rakazo-space-id", mediaSpace);
    if (
      c.req.method === "POST" &&
      routerDeps.jobs &&
      c.req.path.startsWith(`${prefix}work-decisions/`) &&
      !c.req.header("x-rakazo-space-id")?.trim()
    )
      return c.json({ ok: false, code: "INVALID_SPACE_HEADER", error: "缺少空间编号。" }, 400);
    let session = await resolveSession(c.req.raw);
    if (!session && (history || (v3Modules && sharedRoute(c.req.path))) && pool && org) {
      const home = await requestSession(c.req.raw, true, null);
      const target = c.req.header("x-rakazo-space-id");
      if (home && target) {
        const visible = await runAsTenant(home.actor, () =>
          pool.query(
            `SELECT 1 FROM torchling_governance.visible_workspaces($1,$2) v
            WHERE v.id=$3 AND v.kind='shared' AND NOT v.manager`,
            [org, home.actor.userId, target],
          ),
        );
        if (visible.rowCount === 1)
          session = { ...home, actor: { ...home.actor, spaceId: target } };
      }
    }
    const work =
      /^\/api\/(?:v1\/torchling\/schedule|torchling\/(?:work|work-overview|work-cards|work-intents|object-grants|routines|schedule|reschedules|replans|attempts|goals|space-budget))(?:\/|$)/.test(
        c.req.path,
      );
    if (!session && (await readSession(c.req.raw, true))?.user)
      return c.json({ error: "无权访问该空间", code: "FORBIDDEN" }, 403);
    if (!session?.sessionId || !session.actor.userId || !session.actor.spaceId) {
      if (work) {
        const error = new WorkError(401);
        return c.json({ error: error.message, code: error.code }, error.status);
      }
      return c.json({ error: "请先登录炬灵", code: "UNAUTHORIZED" }, 401);
    }
    const space = c.req.header("x-rakazo-space-id");
    if (space !== undefined && space !== session.actor.spaceId)
      return c.json({ error: "无权访问", code: "FORBIDDEN" }, 403);
    return runAsTenant(session.actor, async () => {
      // The membership adapter resolves the deployment org but its DTO omits
      // the session pin. Verify it on the user's connection before dispatch.
      if (
        pool &&
        v3Modules &&
        (directoryRead(c.req.raw) ||
          matchedRoutes(c).some(
            ({ method, path }) =>
              method !== "ALL" &&
              /^\/api\/(?:torchling\/(?:work|work-overview|work-cards|work-intents|object-grants|routines|schedule|reschedules|replans|attempts|goals|space-budget|proactive|groups|devices)|v1\/torchling\/(?:visual-studio|live-meetings|dialogues|desk-files|bots|workspaces\/members|workbench|connected|documents|org|customer|file-spaces|storage|public-bots|ai-orgs|bot-access|project-admins|projects|work|work-decisions|bot-skills|stage-a|personal-positions|goals|local-browser|schedule))(?:\/|$)/.test(
                path,
              ),
          ))
      ) {
        const { rows } = await pool.query(
          `SELECT 1 FROM public.session ss
           JOIN public."user" u ON u.id=ss."userId" AND u."deactivatedAt" IS NULL
           JOIN public.member m ON m."userId"=u.id AND m."organizationId"=$1
           JOIN public.spaces s ON s.id=$3 AND s."organizationId"=m."organizationId"
           WHERE ss.id=$4 AND ss."userId"=$2 AND ss."expiresAt">now()
             AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=$1)
             AND m.role IN ('owner','admin','member') AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
             AND current_setting('app.user_id',true)=$2 AND current_setting('app.space_id',true)=$3
             AND current_setting('app.rls_bypass',true)='off'`,
          [org, session.actor.userId, session.actor.spaceId, session.sessionId],
        );
        if (rows.length !== 1) return c.json({ error: "无权访问", code: "FORBIDDEN" }, 403);
      }
      return signedIn.run(session, next);
    });
  };
  const guard: MiddlewareHandler = async (c, next) => {
    c.header("Cache-Control", "no-store");
    const route = c.req.path.slice(prefix.length);
    const method = c.req.method;
    if (
      /^(?:bots\/[^/]+\/plans(?:\/[^/]+\/approve)?|file-spaces\/mention-resolve|workbench\/threads\/[^/]+\/new-topic|workspaces\/members\/lifecycle)$/.test(
        route,
      ) &&
      method !== "POST" &&
      method !== "OPTIONS"
    )
      return c.json({ error: "请使用 POST" }, 405);
    if (route === "documents/wopi/callback" && method === "POST") return next();
    const from = c.req.header("origin");
    const media = c.req.header("content-type")?.split(";")[0]?.trim();
    const write = !["GET", "HEAD", "OPTIONS"].includes(method);
    const localBrowserExt =
      (route === "local-browser/pair/exchange" || route === "local-browser/revoke-self") &&
      method === "POST";
    if (localBrowserExt) {
      if (c.req.raw.headers.has("cookie"))
        return c.json(
          {
            error: "Cookies are not permitted on extension endpoints",
            code: "E_PAIR_INVALID_OR_EXPIRED",
          },
          400,
        );
      if (!resolveAllowedExtensionOrigin(from))
        return c.json({ error: "请求来源无效", code: "INVALID_ORIGIN" }, 403);
      if (media !== "application/json")
        return c.json({ error: "需要 JSON 请求", code: "JSON_REQUIRED" }, 415);
      return next();
    }
    // Service credentials and signed webhooks never borrow a browser session.
    const draft =
      draftPool && matchedRoutes(c).some((r) => draftEndpoints.has(`${r.method} ${r.path}`));
    const service =
      draft ||
      ["bot-directory", "engineering-callback", "business-sync"].includes(route) ||
      (isolatedDrafts && route === "events/nexusone-project");
    if ((from !== undefined || (write && !service)) && from !== webOrigin)
      return c.json({ error: "请求来源无效", code: "INVALID_ORIGIN" }, 403);
    if (write && method !== "DELETE") {
      const chunk = /^documents\/uploads\/[\da-f-]{36}\/chunks?\/\d+$/i.test(route);
      const upload =
        chunk ||
        /^(?:company-bots\/[^/]+\/private-chat\/(?:files|uploads)|desk-files\/[^/]+)$/.test(
          route,
        ) ||
        (/^dialogues\/[^/]+$/.test(route) &&
          c.req.query("upload") === "1" &&
          media === "application/octet-stream");
      if (media !== (upload ? "application/octet-stream" : "application/json")) {
        if (route === "workspaces" || route.startsWith("company-bots/"))
          return c.json({ error: "请求来源无效" }, 403);
        if (chunk)
          return c.json(
            {
              error: "文件分片需要 application/octet-stream 二进制数据",
              code: "OCTET_STREAM_REQUIRED",
            },
            415,
          );
        return c.json({ error: "需要 JSON 请求", code: "JSON_REQUIRED" }, 415);
      }
    }
    // withCaller verifies the API key and resolves its own user and Bot Space.
    if (draft || route.startsWith("doc-stream/")) return next();
    if (service) {
      const allowed = route === "bot-directory" ? ["GET", "HEAD"] : ["POST"];
      return allowed.includes(method) ? next() : c.notFound();
    }
    if (!org) return c.notFound();
    return tenant(c, next);
  };
  const live = enabled ? takeLive(app) : undefined;
  if (org && live)
    app.use(`${evolutionBase}/*`, async (c, next) => {
      await next();
      c.header("Cache-Control", "private, no-store");
      if ([401, 403, 415].includes(c.res.status)) {
        const payload = c.res.headers.get("content-type")?.includes("application/json")
          ? await c.res.clone().json()
          : null;
        if (payload?.ok !== false)
          c.res = c.json(
            {
              ok: false,
              code: "ACCESS_REVOKED",
              message: "当前会话或请求来源无效。",
              nextAction: "请重新登录并核对组织",
            },
            403,
          );
      }
    });
  if (enabled) app.use(`${prefix}*`, guard);
  // The unversioned modules validate their own bodies and credentials. Bind
  // only their registered endpoints, including the optional ticket route.
  if (pool && v3Modules) {
    const browser: MiddlewareHandler = async (c, next) => {
      if (!matchedRoutes(c).some((route) => route.method !== "ALL")) return next();
      c.header("Cache-Control", "no-store");
      return tenant(c, next);
    };
    for (const module of [
      "work",
      "work-overview",
      "work-cards",
      "work-intents",
      "object-grants",
      "routines",
      "schedule",
      "reschedules",
      "replans",
      "attempts",
      "goals",
      "space-budget",
      "proactive",
      "groups",
      "devices",
    ])
      app.use(`/api/torchling/${module}/*`, browser);
  }
  // The public API and MCP stay enabled even without an isolated draft pool.
  if (botAccess) mountBotAccess(app, botAccess.deps, botAccess.oauth, draftPool);
  if (!enabled) return;
  if (isolatedDrafts) mountProjectAuthority(app, pool);
  const sameSession = async (request: Request) => {
    const initial = signedIn.getStore();
    if (!initial) return null;
    // Resolve membership in the person's Space even during a scoped Bot action.
    const current = await runAsTenant(initial.actor, () => resolveSession(request));
    if (
      !current &&
      ((request.method === "GET" &&
        new URL(request.url).pathname === `${prefix}governance/appointments`) ||
        sharedRoute(new URL(request.url).pathname))
    ) {
      const home = await requestSession(request, true, null);
      if (
        home &&
        home.sessionId === initial.sessionId &&
        home.actor.userId === initial.actor.userId &&
        initial.actor.spaceId === request.headers.get("x-rakazo-space-id")
      )
        return initial;
    }
    return current &&
      current.sessionId === initial.sessionId &&
      current.actor.userId === initial.actor.userId &&
      current.actor.spaceId === initial.actor.spaceId
      ? current
      : null;
  };
  // Preserve the modules' original routes, method ordering and body-limit middleware.
  // The separate /specs endpoints have their own credential check.
  const mountCompany = (routes: Hono) => {
    for (const { method, path, handler } of routes.routes) {
      const chat = path.startsWith(`${prefix}company-bots/:bot/private-chat`);
      if (org && method !== "ALL" && (chat || path === `${prefix}workspaces`)) {
        app.on(
          method,
          path,
          companyEndpoint(
            pool,
            org,
            origin,
            () => signedIn.getStore(),
            handler,
            path,
            upstream ? visual?.TORCHLING_VISUAL_STUDIO_MODE : undefined,
          ),
        );
      } else {
        app.on(method, path, handler);
      }
    }
  };
  if (v3Modules && org && pool) mountPublicLedgers(app, pool, org, webOrigin, sameSession, auth);
  if (v3Modules && org) mountGovernanceEvidence(app, pool, org, webOrigin, sameSession);
  if (v3Modules && org)
    mountAiMeetings(app, { pool, org, origin: webOrigin, session: sameSession, auth, workbench });
  const meetings =
    v3Modules && org && liveMeetingEnv?.livekitUrl && workbench
      ? composeLiveMeetings(
          pool,
          liveMeetingEnv,
          routerDeps,
          workbench,
          createLiveMeetingRuntime,
          async (req) => {
            const session = await sameSession(req);
            return session?.sessionId
              ? {
                  orgId: org,
                  spaceId: session.actor.spaceId,
                  userId: session.actor.userId,
                  sessionId: session.sessionId,
                }
              : null;
          },
        )
      : undefined;
  if (meetings) mountLiveMeetings(app, meetings);
  if (v3Modules && org) mountTorchlingProactive(app, pool, org, webOrigin, sameSession);
  if (v3Modules && org) mountFileSpaces(app, org, webOrigin, prisma, secrets, sameSession);
  if (v3Modules && org && workbench)
    mountComposer(app, pool, org, prisma, sameSession, { ...workbench, secretStore: secrets });
  const workChanged = (spaceId: string) => {
    void events?.publishRosterChange?.({ spaceIds: [spaceId] });
  };
  if (v3Modules && org && workbench)
    mountWorkbench(app, pool, org, prisma, sameSession, {
      ...workbench,
      changed: workChanged,
      secretStore: secrets,
      pool,
      mcpAllowPrivateEndpoint: routerDeps.env.mcpAllowPrivateEndpoint,
    });
  const mounted =
    org && live
      ? { org, origin: webOrigin, pool, sessions, session: sameSession, live }
      : undefined;
  const evolutionPool = mounted?.live.evolutionDbUrl
    ? createDb(mounted.live.evolutionDbUrl, { applicationName: "stage-a-evolution", poolMax: 4 })
    : undefined;
  if (mounted) {
    if (evolutionPool)
      mounted.live.signal.addEventListener(
        "abort",
        () => {
          void evolutionPool.pool.end();
        },
        { once: true },
      );
    mountEvolutionProposals(app, {
      ...mounted,
      evolutionPool: evolutionPool?.prisma,
      policies: mounted.live.policies,
    });
    mountViews(app, mounted);
  }
  const accept = mounted ? mountLive(app, mounted) : undefined;
  if (v3Modules && org)
    app.post(`${prefix}workspaces/members/lifecycle`, bodyLimit({ maxSize: 4096 }), async (c) =>
      memberLifecycle(c, org, routerDeps, await sameSession(c.req.raw)),
    );
  const workspaces = new Hono();
  mountCompanyWorkspaces(workspaces, pool, origin, prisma, sameSession, routerDeps.secrets);
  mountCompany(workspaces);
  const business = isolatedDrafts || Boolean(mounted?.live.policies && v3Modules);
  if (business) mountDialogues(app, pool, origin, sameSession, events);
  if (business) mountTorchlingConnected(app, pool, prisma, sameSession, webOrigin);
  if (business) mountTorchlingDevices(app, pool, origin, prisma, sameSession);
  if (isolatedDrafts) mountTorchlingDirectoryGrants(app, pool, origin, prisma, sameSession);
  if (v3Modules) {
    if (upstream) {
      if (!routerDeps.jobs) throw new Error("Visual studio requires a job publisher");
      mountVisualStudio(app, {
        pool,
        prisma,
        jobs: routerDeps.jobs,
        events,
        upstream,
        origin: webOrigin,
        requestSession: sameSession,
      });
    }
    mountTorchlingLocalOrca(app, pool, origin, sameSession);
    mountTorchlingWorkExecution(app, pool, origin, sameSession, prisma);
    mountBotSkillBindings(app, pool, origin, sameSession);
    mountPersonalPositions(app, pool, origin, sameSession);
  }
  if (business)
    mountTorchlingGroups(
      app,
      pool,
      origin,
      prisma,
      sameSession,
      events,
      workbench
        ? {
            runtime: workbench.runtime,
            secretStore: secrets,
            mcpAllowPrivateEndpoint: routerDeps.env.mcpAllowPrivateEndpoint,
          }
        : undefined,
    );
  if (runtime.workBinding) mountTorchlingWorkBinding(app, pool, origin, prisma, sameSession);
  // A deployment without a policy document still has the scoped personal goal ledger.
  if (!business && v3Modules && org && mounted?.live.policies == null) {
    registerWavePool(pool, "application", "rakazo_app");
    mountDefaultGoals(app, pool, origin, prisma, sameSession);
  }
  if (business && org) {
    // Intent review checks session_user. Reserve the NOINHERIT pool for unsealing and P2.
    const sealUrl = process.env.STAGE_A_RUNTIME_W5_SEAL_DB_URL;
    const sealPool = sealUrl
      ? createPool(sealUrl, { applicationName: "wave5-seal", poolMax: 2 })
      : undefined;
    if (sealPool) live?.signal.addEventListener("abort", () => void sealPool.end(), { once: true });
    registerWavePool(pool, "application", "rakazo_app");
    if (sealPool)
      registerWavePool(sealPool, "seal", process.env.STAGE_A_RUNTIME_W5_BASE_ROLE ?? "tl_w5_base");
    activateWave5(pool, org);
    // A partial platform host cannot wake a follow-up. Only expose the
    // decision endpoints with the real job publisher from the composition root.
    if (routerDeps.jobs)
      mountWorkDecisions(app, {
        auth,
        pool,
        org,
        origin: webOrigin,
        session: sameSession,
        ring: contentEncryptionOf(prisma)?.ring,
        send: decisionDelivery(prisma, routerDeps.jobs),
      });
    mountTorchlingWork(
      app,
      pool,
      origin,
      prisma,
      sameSession,
      async (request) => Boolean((await readSession(request, true))?.user),
      workChanged,
      mounted && workbench
        ? {
            runtime: workbench.runtime,
            secretStore: secrets,
            mcpAllowPrivateEndpoint: routerDeps.env.mcpAllowPrivateEndpoint,
          }
        : undefined,
      sealPool,
    );
    // The signed-in creator acts only through an execution already pinned by the
    // server. Blind seats additionally require the current delegated child run.
    mountWave5P1(app, async (_request, ctx, work, dispatch, slot) => {
      const current = signedIn.getStore();
      if (
        !current ||
        !("sessionId" in ctx) ||
        current.sessionId !== ctx.sessionId ||
        current.actor.userId !== ctx.userId ||
        current.actor.spaceId !== ctx.spaceId ||
        ctx.org !== org
      )
        return null;
      const { rows } = await ctx.tx.query<{ bot: string }>(
        `SELECT p.bot_id AS bot
         FROM torchling_governance.work_orders w
         JOIN torchling_governance.a_w5_collab_rounds r
           ON r.org=w.org AND r.space_id=w.space_id AND r.work_id=w.id
         JOIN torchling_governance.a_w5_collab_board_items b
           ON b.org=r.org AND b.space_id=r.space_id AND b.work_id=r.work_id
           AND b.dispatch_id=r.dispatch_id AND b.round_no=r.round_no
         JOIN torchling_governance.a_context_pin p
           ON p.org=w.org AND p.space_id=w.space_id AND p.work_id=w.id::text
           AND p.subject_id=w.creator_id AND p.dispatch_id=r.dispatch_id
         JOIN public.bots bot ON bot.id=p.bot_id AND bot."spaceId"=w.space_id AND bot."archivedAt" IS NULL
         WHERE w.org=$1 AND w.space_id=$2 AND w.creator_id=$3 AND w.id=$4
           AND w.state='open' AND r.dispatch_id=$5 AND r.state='active' AND b.slot_key=$6
           AND ((r.mechanism='06' AND p.step_key=r.dispatch_id AND p.bot_id=w.lead_bot_id
             AND EXISTS (
               SELECT FROM torchling_governance.work_assignments a
               JOIN torchling_governance.ai_organizations o ON o.id=a.ai_org_id AND o.org=a.org
                 AND o.owner_id=a.granted_by AND o.leader=a.bot_id AND o.revision=a.leader_revision
                 AND o.space_id=a.space_id
               WHERE a.org=w.org AND a.space_id=w.space_id AND a.work_id=w.id
                 AND a.bot_id=p.bot_id AND a.granted_by=w.creator_id))
           OR (r.mechanism IN ('04','05') AND b.claimed_by_bot_id=p.bot_id AND EXISTS (
             SELECT FROM torchling_governance.a_w5_collab_lineage l
             JOIN torchling_governance.a_work_delegation_attempts a
               ON a.org=l.org AND a.space_id=l.space_id AND a.work_id=l.work_id
               AND a.id=l.legacy_attempt_id AND a.child_run_id=l.child_run_id
               AND a.child_task_id=p.step_key AND a.member_bot_id=p.bot_id
             WHERE l.org=r.org AND l.space_id=r.space_id AND l.work_id=r.work_id
               AND l.dispatch_id=r.dispatch_id AND l.round_no=r.round_no AND l.slot_key=b.slot_key
               AND l.actor_bot_id=p.bot_id AND l.lineage_verified AND l.is_current_attempt
               AND a.state IN ('accepted','running'))))`,
        [ctx.org, ctx.spaceId, ctx.userId, work, dispatch, slot],
      );
      return rows.length === 1 ? (rows[0]?.bot ?? null) : null;
    });
    if (sealPool) {
      mountWave5P2(app, {
        pool: sealPool,
        signingKey: createHmac("sha256", routerDeps.env.invitationRecipientKey)
          .update("torchling/wave5/reschedules/v1")
          .digest(),
        async spaceTimezone({ tx, org, spaceId }) {
          // Spaces have no timezone column. Use one active owner for all viewers,
          // preferring the creator. Unconfigured spaces follow the local calendar.
          const { rows } = await tx.query<{ zone: string | null }>(
            `SELECT (SELECT u.timezone FROM public.space_members sm
               JOIN public."user" u ON u.id=sm."userId" AND u."deactivatedAt" IS NULL
               WHERE sm."spaceId"=s.id AND sm."organizationId"=s."organizationId"
                 AND (u.id=s."createdByUserId" OR sm.role='owner') AND nullif(u.timezone,'') IS NOT NULL
               ORDER BY (u.id=s."createdByUserId") DESC NULLS LAST,sm."createdAt",sm.id LIMIT 1) AS zone
             FROM public.spaces s WHERE s."organizationId"=$1 AND s.id=$2
               AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL`,
            [org, spaceId],
          );
          if (!rows[0]) throw new WorkError(403);
          return rows[0].zone ?? "Asia/Shanghai";
        },
        async verifyArtifact({ tx, spaceId, userId }, proof) {
          const result = await tx.query(
            `SELECT 1 FROM public.artifacts WHERE "spaceId"=$1 AND "userId"=$2
             AND id=$3 AND version::text=$4 AND hash=$5`,
            [spaceId, userId, proof.artifactRef, proof.artifactVersion, proof.contentDigest],
          );
          return result.rowCount === 1;
        },
      });
    }
  }

  if (business) mountTorchlingProject(app, pool, origin, prisma, sameSession);
  mountSkillRoles(app, prisma, origin, sameSession);
  mountSkillCenter(app, prisma, origin, sameSession);
  mountPersonalSkillTraining(app, prisma, origin, sameSession);
  if (org && v3Modules) {
    const signals = mountGateway(app, org, live?.signal);
    mountExternalAdmin(app, pool, org, webOrigin, sameSession, signals);
    const dualModeBindingStore = new PrismaDualModeBindingStore(prisma);
    mountDualModeRoutes(app, {
      filePointerDownload: {
        verifier: createDualModeFilePointerVerifier(process.env),
        resolveAclEpoch: (identity) => resolveDualModeAclEpoch(pool, org, identity),
        readContent: async (claims: FilePointerTokenClaims) => {
          if (!routerDeps.artifacts || claims.sourceKind !== "artifact") return null;
          const row = await runAsTenant({ userId: claims.userId, spaceId: claims.spaceId }, () =>
            prisma.artifact.findFirst({
              where: { id: claims.resourceId, spaceId: claims.spaceId },
              select: { id: true, name: true, storageKey: true },
            }),
          );
          if (!row?.storageKey) return null;
          const bytes = await routerDeps.artifacts.get(row.storageKey, {
            operationId: `dual-mode:fp:${claims.jti}`,
            traceId: claims.jti,
            spaceId: claims.spaceId,
            userId: claims.userId,
            signal: AbortSignal.timeout(15_000),
          });
          return { bytes, fileName: row.name };
        },
        onAccess: (redactedPath) => {
          getLogger().info("dual_mode.file_pointer.access", { path: redactedPath });
        },
      },
      inboundEvents: {
        bindingStore: dualModeBindingStore,
        resolvePublicKey: createPublicKeyResolverFromVerifyRings(
          process.env.DUAL_MODE_VERIFY_RINGS ?? process.env.EXTERNAL_AI_VERIFY_RINGS,
        ),
        onBindingUpdated: (notification) => {
          getLogger().info("dual_mode.inbound.updated", {
            bindingId: notification.binding.bindingId,
            event: notification.event.event,
            currentRev: notification.currentRev,
          });
        },
      },
      snapshot: {
        bindingStore: dualModeBindingStore,
        sessionFor: async (request) => {
          const session = await requestSession(request);
          return session?.actor.userId && session.actor.spaceId
            ? { actor: { userId: session.actor.userId, spaceId: session.actor.spaceId } }
            : null;
        },
      },
    });
    mountLocalBrowserRoutes(app, {
      prisma,
      relay: localBrowser ?? new LocalBrowserRelayRegistry({ disableSweepTimer: true }),
      session: sameSession,
    });
  }
  mountAiOrganizations(app, prisma, origin, sameSession, business ? pool : undefined);
  mountPrivatePositions(app, prisma, origin, sameSession);
  mountDirectoryCredentials(app, prisma, origin, auth, sameSession);
  mountBotDebug(app, prisma, webOrigin, sameSession, routerDeps.env.adminEmails);
  mountEngineeringFiles(app, prisma, sameSession);
  mountEngineeringCallback(app, prisma);
  mountBusinessSync(app, prisma);
  mountWorkflowRuns(app, prisma, origin, sameSession, routerDeps.artifacts);
  mountWorkflowDrafts(app, prisma, origin, sameSession);
  mountEngineeringCapabilities(app, prisma, sameSession);
  mountExecutionRouter(app, prisma, secrets, origin, sameSession);
  mountEnterpriseStandards(app, prisma, origin, sameSession);
  if (org)
    app.get(`${prefix}review-bots`, async (c) => {
      c.header("Cache-Control", "private, no-store");
      c.header("Vary", "Cookie");
      const session = await sameSession(c.req.raw);
      const catalog =
        session && auditReader() ? await resources(pool, org, session, null, "review") : null;
      if (!session || !catalog?.length) return c.json({ error: "无权查阅" }, 403);
      const names = new Map<string, string>();
      for (const { bot, space } of catalog) {
        const { rows } = await runAsTenant({ userId: session.actor.userId, spaceId: space }, () =>
          pool.query<{ name: string }>(
            'SELECT name FROM public.bots WHERE id=$1 AND "spaceId"=$2 AND "archivedAt" IS NULL',
            [bot, space],
          ),
        );
        if (rows[0]) names.set(bot, rows[0].name);
      }
      const fresh = await resources(pool, org, session, null, "review", names);
      if (!fresh?.length) return c.json({ error: "无权查阅" }, 403);
      return c.json({
        bots: fresh.flatMap(({ bot, space }) =>
          names.has(bot) && catalog.some((r) => r.bot === bot && r.space === space)
            ? [{ id: bot, name: names.get(bot), reviewer: true, canSend: false, readOnly: true }]
            : [],
        ),
      });
    });
  const privateChat = new Hono();
  mountCompanyPrivateChat(
    privateChat,
    pool,
    origin,
    sameSession,
    routerDeps,
    mounted ? { register: true } : undefined,
  );
  mountCompany(privateChat);
  mountHoldRoute(app, pool, origin, auth, sameSession);
  mountPublicAppointments(app, pool, origin, auth, sameSession);
  if (v3Modules) {
    mountTorchlingOrg(app, pool, origin, prisma, sameSession, evolutionPool?.prisma, mounted?.live);
    // The separate T52 readers also need the server's storage Space under bots_tenant.
    // Project and private Bots stay in the actor's Space. Never switch on a user-supplied Space.
    if (org)
      app.use(`${prefix}bot-access/bots/:bot/*`, async (c, next) => {
        if (c.req.method !== "GET") return next();
        const review = c.req.query("conversation") !== undefined;
        if (review && c.req.query("project") !== undefined) return c.notFound();
        if (c.req.query("project")) return next();
        const session = signedIn.getStore();
        const bot = c.req.param("bot");
        if (!session || !bot) return c.notFound();
        const allowed = await resources(pool, org, session, bot, review ? "review" : "audience");
        if (!allowed || allowed.length > 1) return c.notFound();
        const resource = allowed[0];
        if (!resource || resource.bot !== bot) return review ? c.notFound() : next();
        return runAsTenant({ userId: session.actor.userId, spaceId: resource.space }, next);
      });
    mountTorchlingBotAccess(app, pool, origin, prisma, sameSession);
    if (runtime.customerPortal)
      mountTorchlingCustomer(app, pool, origin, prisma, sameSession, customerGateway);
  }
  if (org) for (const mount of extensions) mount(app, { org, pool, sessions });
  if (live)
    live.accept =
      mounted && accept && v3Modules && process.env.DOC_ENGINE_DATABASE_URL
        ? mountDocumentRuntime(app, mounted, accept, contentEncryptionOf(prisma)?.ring)
        : accept;
  return meetings;
}
