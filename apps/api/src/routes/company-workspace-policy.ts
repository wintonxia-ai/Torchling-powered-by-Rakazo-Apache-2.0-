import { ORPCError } from "@orpc/server";
import type { Actor, AgentSkill } from "@rakazo/contracts";
import type { CompanySpace, PrismaClient } from "@rakazo/db";
import { companySpaces, companyWorkspaceOrg, isTextAnswerableAsk, pendingAskIn } from "@rakazo/db";

import { isPlatformSkill } from "@rakazo/db/stage-a";

// In a conversation-only space the caller can send/read messages, but cannot gain
// an editing capability through a newly added RPC or replay a configuration approval.
const conversation = new Set([
  "me",
  "bootstrap",
  "analytics.screen",
  "messaging.status",
  "notifications.subscribe",
  "voice.status",
  "voice.voices",
  "approvalRules.effective",
  "approvalRules.list",
  "autoReview.get",
  "voice.prepare",
  "preferences.adoptTimezone",
  "usage.limits",
  "connections.catalog",
  "connections.list",
  "computer.updates",
  "agentSkills.list",
  "skills.list",
  "routines.list",
  "routines.listForMentions",
  "spaces.list",
  "spaces.members.list",
  "organizations.list",
  "organizations.members.list",
  "bots.list",
  "bots.get",
  "bots.getById",
  "threads.send",
  "threads.list",
  "threads.actionInbox",
  "threads.get",
  "threads.read",
  "threads.messages",
  "threads.history",
  "threads.head",
  "threads.subscribe",
  "threads.react",
  "threads.markUnread",
  "threads.markRead",
  "threads.snooze",
  "threads.stop",
  "onboarding.status",
  "trustedLinkSites.list",
  "settings.get",
  "preferences.get",
  "models.list",
  "groups.list",
  "notifications.list",
  "unread.list",
  "bots.listArchived",
  "groups.listArchived",
  "spaces.role",
  "account.get",
  "billing.status",
]);
const teamBoard = new Set([
  "boards.subscribe",
  "tickets.list",
  "tickets.create",
  "tickets.update",
  "tickets.remove",
  "tickets.comments",
  "tickets.comment",
]);
// Only platform listings. Template origins are scoped by both user and space.
const catalogReads = new Set(["bots.templates", "marketplace.catalog"]);
// A persona write must carry its optimistic baseline and no unrelated settings.
function profileChange(fields: Record<string, unknown>, project = false) {
  const edits = Object.keys(fields).filter((key) => key !== "botId");
  if (
    project &&
    edits.length &&
    edits.every((key) =>
      key === "teamChatRules"
        ? typeof fields[key] === "string"
        : key === "teamChatAmbientEnabled" && typeof fields[key] === "boolean",
    )
  )
    return true;
  if (
    edits.length === 2 &&
    typeof fields.instructions === "string" &&
    typeof fields.expectedInstructions === "string"
  )
    return true;
  return (
    edits.length > 0 &&
    edits.every((key) => {
      if (["name", "description", "color", "avatarSet"].includes(key))
        return typeof fields[key] === "string";
      if (key === "voiceId") return fields[key] === null || typeof fields[key] === "string";
      if (key === "autoSpeak") return typeof fields[key] === "boolean";
      return false;
    })
  );
}

export type CompanyRpcDiagnostic = {
  spaceKind?: CompanySpace["kind"];
  reasonCode?: string;
};
export async function checkCompanyRpc(
  db: PrismaClient,
  actor: Actor,
  path: readonly string[],
  input: unknown,
  readCatalogSkill?: (
    actor: Actor,
    input: { skillId?: string; name?: string },
    org: string,
  ) => Promise<AgentSkill>,
  diagnostic: CompanyRpcDiagnostic = {},
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  // Chat management has exactly the same workspace authority as sending.
  const procedure = path.join(".");
  const op = ["threads.create", "threads.rename", "threads.archive", "threads.restore"].includes(
    procedure,
  )
    ? "threads.send"
    : procedure;
  const visible = await companySpaces(db, actor.userId);
  const current = visible?.find((s) => s.id === actor.spaceId);
  diagnostic.spaceKind = current?.kind;
  const refuse = (reasonCode: string) => {
    diagnostic.reasonCode = reasonCode;
    throw new ORPCError("FORBIDDEN", { message: "当前空间权限不允许此操作" });
  };
  if (!current) return refuse("SPACE_NOT_VISIBLE");
  if (
    (op === "agentSkills.update" || op === "agentSkills.remove") &&
    input &&
    typeof input === "object" &&
    "skillId" in input &&
    typeof input.skillId === "string" &&
    input.skillId.startsWith("builtin:")
  )
    return refuse("BUILTIN_READ_ONLY");
  if (
    (op.startsWith("agentSkills.") || op.startsWith("skills.")) &&
    !["agentSkills.list", "agentSkills.get", "skills.list", "skills.get"].includes(op) &&
    input &&
    typeof input === "object" &&
    isPlatformSkill(
      "skillId" in input ? input.skillId : null,
      "sourceKind" in input ? input.sourceKind : null,
    )
  )
    return refuse("PLATFORM_SKILL_READ_ONLY");
  const list = op === "agentSkills.list";
  if (op === "agentSkills.get" || list) {
    const lookup = list ? (input ?? {}) : input;
    if (
      !lookup ||
      typeof lookup !== "object" ||
      ("spaceId" in lookup && lookup.spaceId !== actor.spaceId) ||
      ("organizationId" in lookup && lookup.organizationId !== org)
    )
      return refuse("SKILL_SCOPE_MISMATCH");
    const membership = await db.spaceMember.findFirst({
      where: {
        userId: actor.userId,
        spaceId: actor.spaceId,
        organizationId: org,
        space: { pausedAt: null, deletingAt: null },
        member: { role: { in: ["owner", "admin", "member"] }, user: { deactivatedAt: null } },
      },
      select: { role: true },
    });
    if (!membership) return refuse("MEMBERSHIP_INACTIVE");
    if (list)
      return current.kind === "shared" && !current.manager ? { catalogOrg: org } : undefined;
    // Owners keep their existing personal reads. Other members get only an
    // already resolved catalog entry, never a second lookup by a mutable name.
    if (current.kind === "private" || current.manager) return;
    if (current.kind === "ai-organization" && membership.role === "owner") {
      const [owned] = await db.$queryRaw<
        { id: string }[]
      >`SELECT id FROM torchling_governance.ai_organizations
        WHERE org=${org} AND owner_id=${actor.userId} AND space_id=${actor.spaceId}`;
      if (owned) return;
    }
    const skillId = "skillId" in lookup ? lookup.skillId : undefined;
    const name = "name" in lookup ? lookup.name : undefined;
    if (
      !readCatalogSkill ||
      (skillId !== undefined && typeof skillId !== "string") ||
      (name !== undefined && typeof name !== "string") ||
      (!skillId && !name?.trim())
    )
      return refuse("SKILL_LOOKUP_INVALID");
    return { catalogSkill: await readCatalogSkill(actor, { skillId, name }, org) };
  }
  if (op === "threads.clear") {
    const fields = input as { botId?: unknown; groupId?: unknown };
    if (
      (current.kind !== "private" && current.kind !== "ai-organization") ||
      !fields?.botId ||
      fields.groupId != null
    )
      return refuse("PRIVATE_THREAD_REQUIRED");
  }
  if (current.kind === "shared" && !current.manager) return refuse("SHARED_SPACE_RESTRICTED");
  if (
    [
      "approvalRules.set",
      "approvalRules.remove",
      "autoReview.set",
      "voice.connect",
      "voice.disconnect",
      "voice.setVoice",
      "voice.setSpeechModel",
      "voice.credentials",
    ].includes(op) ||
    (op === "voice.voices" &&
      input &&
      typeof input === "object" &&
      "provider" in input &&
      Boolean(input.provider))
  ) {
    const admin = await db.member.findFirst({
      where: {
        organizationId: org,
        userId: actor.userId,
        role: { in: ["admin", "owner"] },
        user: { deactivatedAt: null },
      },
      select: { id: true },
    });
    if (!admin) return refuse("ADMIN_REQUIRED");
  }
  if (
    op === "bots.update" &&
    input &&
    typeof input === "object" &&
    ["modelProvider", "modelId", "modelCredentialId"].some((k) => k in input)
  )
    return refuse("BOT_MODEL_OVERRIDE");
  if (
    (op === "routines.create" || op === "routines.update" || op === "bots.create") &&
    input &&
    typeof input === "object" &&
    (("modelId" in input && input.modelId) ||
      ("modelProvider" in input && input.modelProvider) ||
      ("modelCredentialId" in input && input.modelCredentialId))
  )
    return refuse("MODEL_OVERRIDE");
  if (op === "spaceSettings.setOverride") return refuse("SPACE_OVERRIDE");
  if (op.startsWith("models.")) {
    if (op === "models.list" || op === "models.organizationConnections.available") return;
    if (
      op === "models.organizationConnections.pool" ||
      op === "models.organizationConnections.managePool"
    ) {
      if (
        await db.member.findFirst({
          where: {
            organizationId: org,
            userId: actor.userId,
            role: { in: ["owner", "admin"] },
            user: { deactivatedAt: null },
          },
          select: { id: true },
        })
      )
        return;
    }
    diagnostic.reasonCode = "ENTERPRISE_MODEL_POLICY";
    throw new ORPCError("FORBIDDEN", {
      message: "企业云模型由管理员在「管理 → 智能权限」中统一管理。个人模型请绑定本机执行端。",
    });
  }
  if (
    op === "voice.connect" &&
    input &&
    typeof input === "object" &&
    "modelCredentialId" in input &&
    input.modelCredentialId
  )
    return refuse("VOICE_CREDENTIAL");
  if (
    current.kind === "shared" &&
    op.startsWith("threads.") &&
    input &&
    typeof input === "object" &&
    "botId" in input &&
    !("groupId" in input && input.groupId) &&
    [
      "threads.send",
      "threads.sendWithRoutines",
      "threads.retry",
      "threads.followUp",
      "threads.answer",
      "threads.answerToolQuestion",
    ].includes(op)
  )
    return refuse("SHARED_DIRECT_CHAT");
  const value = (input && typeof input === "object" ? input : {}) as {
    spaceId?: unknown;
    organizationId?: unknown;
    setting?: unknown;
    enabled?: unknown;
    scope?: unknown;
    everySpace?: unknown;
  };
  // A company bot never goes through the cascading personal deletion RPC.
  if (op === "bots.remove" || op === "bots.removePreview") return refuse("BOT_DELETE");
  const lifecycle = op === "bots.archive" || op === "bots.restore";
  if (lifecycle && current.kind !== "private") return refuse("BOT_LIFECYCLE_SCOPE");
  if (current.kind === "private") {
    if (op === "bots.update" || lifecycle) {
      const bot = (input as { botId?: unknown } | null)?.botId;
      if (typeof bot !== "string" || !bot) return refuse("BOT_ID_REQUIRED");
      const [owned] = await db.$queryRaw<{ id: string }[]>`SELECT b.id
        FROM torchling_governance.personal_workspaces h
        JOIN public.spaces s ON s.id=h.space AND s."organizationId"=h.org
        JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."organizationId"=h.org AND sm."userId"=h.uid
        JOIN public.member m ON m."userId"=h.uid AND m."organizationId"=h.org
        JOIN public."user" u ON u.id=h.uid
        JOIN public.bots b ON b."spaceId"=s.id AND b."userId"=h.uid
        WHERE h.org=${org} AND h.space=${actor.spaceId} AND h.uid=${actor.userId} AND b.id=${bot}
          AND (NOT ${lifecycle}::boolean OR (b.id<>h.main_bot AND b."parentBotId" IS NULL
          AND b."spawnKey" IS NULL
          AND NOT EXISTS(SELECT FROM torchling_governance.ai_org_members a WHERE a.bot=b.id)
          AND NOT EXISTS(SELECT FROM torchling_governance.representative_posts p WHERE p.bot=b.id)
          AND NOT EXISTS(SELECT FROM torchling_governance.public_bot_catalog c WHERE c.bot=b.id)))
          AND (${op === "bots.restore"}::boolean OR b."archivedAt" IS NULL) AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
          AND NOT EXISTS(SELECT FROM public.space_members other WHERE other."spaceId"=s.id AND other."userId"<>h.uid)
          AND sm.role='owner' AND m.role IN ('member','admin','owner') AND u."deactivatedAt" IS NULL`;
      if (!owned) return refuse("BOT_NOT_OWNED");
    }
    if (
      op === "spaceSettings.setOverride" &&
      value.setting === "credentials" &&
      value.enabled === false
    )
      return refuse("CREDENTIAL_OVERRIDE");
    if (op.startsWith("vault.") && (value.scope === "account" || value.everySpace === true))
      return refuse("VAULT_SCOPE");
  }
  if (typeof value.organizationId === "string" && value.organizationId !== org)
    return refuse("ORGANIZATION_MISMATCH");
  if (typeof value.spaceId === "string" && !visible?.some((s) => s.id === value.spaceId))
    return refuse("TARGET_NOT_VISIBLE");
  // This account report filters the caller's own spend by a visible Space. It never switches tenants.
  if (op === "usage.breakdown") return;
  if (typeof value.spaceId === "string" && value.spaceId !== actor.spaceId && !conversation.has(op))
    return refuse("CROSS_SPACE");
  if (
    op === "spaces.remove" ||
    op === "organizations.create" ||
    op === "spaces.create" ||
    op === "spaces.delete" ||
    op === "spaces.leave"
  )
    return refuse("WORKSPACE_LIFECYCLE");
  // These memberships are derived from employment, private ownership, or the approved recipient list.
  if (
    op.startsWith("spaces.invites.") ||
    op.startsWith("spaces.invitations.") ||
    (op.startsWith("spaces.members.") && op !== "spaces.members.list")
  )
    return refuse("DERIVED_MEMBERSHIP");
  // Saving the browser locale is part of booting the chat. Avatar preferences can
  // update bots across spaces, so accept only account-local presentation fields here.
  if (
    op === "preferences.update" &&
    input &&
    typeof input === "object" &&
    Object.keys(input).every((k) => ["locale", "chatPreferences"].includes(k))
  )
    return;
  if (
    current.kind === "ai-organization" &&
    ["agentSkills.create", "agentSkills.update", "agentSkills.remove"].includes(op)
  ) {
    if (!input || typeof input !== "object" || ("organization" in input && input.organization))
      return refuse("SKILL_WRITE_SCOPE");
    const [owned] = await db.$queryRaw<
      { id: string }[]
    >`SELECT a.id FROM torchling_governance.ai_organizations a
    JOIN public.space_members m ON m."spaceId"=a.space_id AND m."organizationId"=a.org AND m."userId"=a.owner_id
    WHERE a.org=${org} AND a.owner_id=${actor.userId} AND a.space_id=${actor.spaceId} AND m.role='owner'
    AND a.service_scope='internal' AND a.archived_at IS NULL
    AND NOT EXISTS(SELECT FROM public.space_members other WHERE other."spaceId"=a.space_id AND other."userId"<>a.owner_id)`;
    if (!owned) return refuse("SKILL_OWNER_REQUIRED");
    if (op === "agentSkills.update" || op === "agentSkills.remove") {
      if (
        !("skillId" in input) ||
        typeof input.skillId !== "string" ||
        !(await db.agentSkill.findFirst({
          where: {
            id: input.skillId,
            userId: actor.userId,
            spaceId: actor.spaceId,
            organizationId: null,
            source: "user",
          },
          select: { id: true },
        }))
      )
        return refuse("SKILL_NOT_OWNED");
    }
    return;
  }
  if (current.kind === "project" && catalogReads.has(op)) return;
  if (current.kind === "project" && !conversation.has(op)) {
    const admin = !!(await db.member.findFirst({
      where: {
        organizationId: org,
        userId: actor.userId,
        role: { in: ["owner", "admin"] },
        user: { deactivatedAt: null },
      },
      select: { id: true },
    }));
    // An ordinary project member has no configuration or approval authority.
    if (!admin && !current.manager) return refuse("PROJECT_MANAGER_REQUIRED");
    const restore = op === "bots.restoreInstructions";
    if (op === "bots.update" || restore) {
      const fields = (input ?? {}) as Record<string, unknown>;
      const bot = fields.botId;
      if (typeof bot !== "string" || !bot) return refuse("BOT_ID_REQUIRED");
      if (
        !admin &&
        !(restore
          ? typeof fields.versionId === "string" &&
            typeof fields.expectedInstructions === "string" &&
            Object.keys(fields).length === 3
          : profileChange(fields, true))
      )
        return refuse("PROJECT_BOT_FIELDS");
      const [target] = await db.$queryRaw<{ id: string }[]>`SELECT b.id FROM public.bots b
        JOIN torchling_governance.visible_workspaces(${org},${actor.userId}) v ON v.id=b."spaceId"
        WHERE b.id=${bot} AND v.id=${actor.spaceId} AND v.kind='project' AND (v.manager OR ${admin}::boolean)
        AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
        AND NOT torchling_governance.project_read_only(${org},v.id)
        AND torchling_governance.bot_access_workspace(${org},${actor.userId},b.id,v.id)=v.id
        AND NOT EXISTS(SELECT FROM torchling_governance.representative_posts p WHERE p.bot=b.id)
        AND NOT EXISTS(SELECT FROM torchling_governance.public_bot_catalog c WHERE c.bot=b.id)`;
      if (!target) return refuse("PROJECT_BOT_SCOPE");
      return;
    }
    if (!admin) return refuse("PROJECT_ACTION_RESTRICTED");
    if (op.startsWith("organizations.")) return;
  }
  // Keep instance memory separate from account knowledge. The actor, current
  // appointment and (for edits) the document must all name the same instance.
  const memoryDocument = op === "memory.update" || op === "memory.remove";
  const memoryFields = (input ?? {}) as Record<string, unknown>;
  if (
    current.kind === "ai-organization" &&
    op.startsWith("memory.") &&
    (memoryFields.botId != null || memoryFields.scope === "bot")
  ) {
    const target = memoryFields.botId;
    const document = memoryFields.documentId;
    if (
      typeof target !== "string" ||
      !target ||
      memoryFields.groupId != null ||
      ![
        "memory.list",
        "memory.budget",
        "memory.search",
        "memory.create",
        "memory.update",
        "memory.remove",
      ].includes(op) ||
      (memoryFields.scope !== undefined && memoryFields.scope !== "bot") ||
      (op === "memory.create" && memoryFields.scope !== "bot") ||
      (memoryDocument && (typeof document !== "string" || !document))
    )
      return refuse("MEMORY_SCOPE");
    const [owner] = await db.$queryRaw<{ id: string }[]>`SELECT a.id
      FROM torchling_governance.ai_organizations a
      JOIN public.spaces s ON s.id=a.space_id AND s."organizationId"=a.org
      JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=a.owner_id AND sm.role='owner' AND sm."organizationId"=a.org
      JOIN public.member m ON m."organizationId"=a.org AND m."userId"=a.owner_id AND m.role IN ('member','owner','admin')
      JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
      JOIN torchling_governance.ai_org_members am ON am.ai_org=a.id
      JOIN public.bots b ON b.id=am.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id
      WHERE a.org=${org} AND a.owner_id=${actor.userId} AND a.space_id=${actor.spaceId}
        AND b.id=${target} AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL
        AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
        AND a.service_scope='internal' AND a.archived_at IS NULL
        AND NOT EXISTS(SELECT FROM public.space_members other WHERE other."spaceId"=s.id AND other."userId"<>a.owner_id)`;
    if (!owner) return refuse("MEMORY_OWNER_REQUIRED");
    if (memoryDocument && typeof document === "string") {
      const matching = await db.memoryDocument.findFirst({
        where: {
          id: document,
          scope: "bot",
          botId: target,
          spaceId: actor.spaceId,
          userId: actor.userId,
        },
        select: { id: true },
      });
      if (!matching) return refuse("MEMORY_DOCUMENT_SCOPE");
    }
    return;
  }
  const teamAction =
    op === "threads.clear" ||
    op === "bots.restoreInstructions" ||
    op === "bots.update" ||
    op === "threads.retry" ||
    op === "threads.answer" ||
    op === "threads.answerToolQuestion";
  if (
    current.kind === "ai-organization" &&
    (teamAction ||
      teamBoard.has(op) ||
      ["memory.search", "memory.create", "memory.update", "memory.remove"].includes(op) ||
      op === "botAvatars.generation" ||
      op === "memory.list" ||
      op === "memory.budget" ||
      op === "artifacts.listSpace" ||
      op === "artifacts.getById" ||
      op === "artifacts.listVersions" ||
      catalogReads.has(op) ||
      ["aiConsent.status", "aiConsent.allow", "aiConsent.decline", "aiConsent.revoke"].includes(op))
  ) {
    const fields = (input ?? {}) as Record<string, unknown>;
    if (
      (op === "memory.search" || op === "memory.create") &&
      (fields.scope !== "user" || fields.botId != null)
    )
      return refuse("TEAM_MEMORY_SCOPE");
    const bot = teamAction ? fields.botId : null;
    if (teamAction && (typeof bot !== "string" || !bot || fields.groupId != null))
      return refuse("TEAM_ACTION_SCOPE");
    if (op === "bots.update" && !profileChange(fields)) return refuse("TEAM_BOT_FIELDS");
    const [owned] = await db.$queryRaw<
      { id: string }[]
    >`SELECT a.id FROM torchling_governance.ai_organizations a
      JOIN public.spaces s ON s.id=a.space_id AND s."organizationId"=a.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
      JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=a.owner_id AND sm."organizationId"=a.org AND sm.role='owner'
      JOIN public.member m ON m."organizationId"=a.org AND m."userId"=a.owner_id AND m.role IN ('member','owner','admin')
      JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
      WHERE a.org=${org} AND a.owner_id=${actor.userId} AND a.space_id=${actor.spaceId}
        AND a.service_scope='internal' AND a.archived_at IS NULL
        AND (${bot}::text IS NULL OR EXISTS (
          SELECT 1 FROM torchling_governance.ai_org_members am
          JOIN public.bots b ON b.id=am.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id
          WHERE am.ai_org=a.id AND am.bot=${bot} AND b."archivedAt" IS NULL
        ))
        AND NOT EXISTS(SELECT 1 FROM public.space_members extra WHERE extra."spaceId"=s.id AND extra."userId"<>a.owner_id)`;
    if (!owned) return refuse("TEAM_NOT_OWNED");
    if (op === "memory.update" || op === "memory.remove") {
      if (typeof fields.documentId !== "string" || !fields.documentId)
        return refuse("DOCUMENT_ID_REQUIRED");
      const doc = await db.memoryDocument.findFirst({
        where: {
          id: fields.documentId,
          spaceId: actor.spaceId,
          userId: actor.userId,
          scope: "user",
          botId: null,
        },
        select: { id: true },
      });
      if (!doc) return refuse("DOCUMENT_NOT_OWNED");
    }
    // The native handler still checks the run owner, thread, pending status and nonce.
    // Do not turn the question exception into approval or credential authority.
    if (op === "threads.answer") {
      if (typeof fields.messageId !== "string" || typeof fields.runId !== "string")
        return refuse("MESSAGE_ID_REQUIRED");
      const message = await db.message.findFirst({
        where: {
          id: fields.messageId,
          runId: fields.runId,
          role: "bot",
          thread: { spaceId: actor.spaceId, botId: String(bot) },
        },
        select: { id: true, blocks: true },
      });
      const pending = message && pendingAskIn(message);
      if (!pending || !isTextAnswerableAsk(pending.ask)) return refuse("QUESTION_NOT_PENDING");
    }
    return;
  }
  if (current.kind !== "private" && !current.manager && !conversation.has(op)) {
    // Enterprise administration is authorized by the organization routes themselves.
    if (
      !op.startsWith("organizations.") ||
      !(await db.member.findFirst({
        where: { organizationId: org, userId: actor.userId, role: { in: ["admin", "owner"] } },
        select: { id: true },
      }))
    )
      return refuse("MEMBER_ACTION_RESTRICTED");
  }
}
