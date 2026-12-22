import { ORPCError } from "@orpc/server";
import type { Actor, AgentSkill } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { companySpaces, companyWorkspaceOrg, isTextAnswerableAsk, pendingAskIn } from "@rakazo/db";

// In a conversation-only space the caller can send/read messages, but cannot gain
// an editing capability through a newly added RPC or replay a configuration approval.
const conversation = new Set([
  "me",
  "bootstrap",
  "analytics.screen",
  "messaging.status",
  "notifications.subscribe",
  "voice.status",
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
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  const op = path.join(".");
  const visible = await companySpaces(db, actor.userId);
  const current = visible?.find((s) => s.id === actor.spaceId);
  const refuse = () => {
    throw new ORPCError("FORBIDDEN", { message: "当前空间权限不允许此操作" });
  };
  if (!current) return refuse();
  if (op === "agentSkills.get") {
    if (
      !input ||
      typeof input !== "object" ||
      ("spaceId" in input && input.spaceId !== actor.spaceId) ||
      ("organizationId" in input && input.organizationId !== org)
    )
      return refuse();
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
    if (!membership) return refuse();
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
    const skillId = "skillId" in input ? input.skillId : undefined;
    const name = "name" in input ? input.name : undefined;
    if (
      !readCatalogSkill ||
      (skillId !== undefined && typeof skillId !== "string") ||
      (name !== undefined && typeof name !== "string") ||
      (!skillId && !name?.trim())
    )
      return refuse();
    return readCatalogSkill(actor, { skillId, name }, org);
  }
  if (current.kind === "shared" && !current.manager) return refuse();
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
    ].includes(op)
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
    if (!admin) return refuse();
  }
  if (
    op === "bots.update" &&
    input &&
    typeof input === "object" &&
    ["modelProvider", "modelId", "modelCredentialId", "voiceId"].some((k) => k in input)
  )
    return refuse();
  if (
    (op === "routines.create" || op === "routines.update" || op === "bots.create") &&
    input &&
    typeof input === "object" &&
    (("modelId" in input && input.modelId) ||
      ("modelProvider" in input && input.modelProvider) ||
      ("modelCredentialId" in input && input.modelCredentialId))
  )
    return refuse();
  if (op === "spaceSettings.setOverride") return refuse();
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
    throw new ORPCError("FORBIDDEN", {
      message: "企业云模型由管理员在「管理 → 智能权限」中统一管理。个人模型请绑定本机 Harness。",
    });
  }
  if (
    op === "voice.connect" &&
    input &&
    typeof input === "object" &&
    "modelCredentialId" in input &&
    input.modelCredentialId
  )
    return refuse();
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
    return refuse();
  const value = (input && typeof input === "object" ? input : {}) as {
    spaceId?: unknown;
    organizationId?: unknown;
    setting?: unknown;
    enabled?: unknown;
    scope?: unknown;
    everySpace?: unknown;
  };
  // A company bot never goes through the cascading personal deletion RPC.
  if (op === "bots.remove" || op === "bots.removePreview") return refuse();
  const lifecycle = op === "bots.archive" || op === "bots.restore";
  if (lifecycle && current.kind !== "private") return refuse();
  if (current.kind === "private") {
    if (op === "bots.update" || lifecycle) {
      const bot = (input as { botId?: unknown } | null)?.botId;
      if (typeof bot !== "string" || !bot) return refuse();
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
          AND sm.role='owner' AND m.role IN ('member','admin','owner') AND u."deactivatedAt" IS NULL`;
      if (!owned) return refuse();
    }
    if (
      op === "spaceSettings.setOverride" &&
      value.setting === "credentials" &&
      value.enabled === false
    )
      return refuse();
    if (op.startsWith("vault.") && (value.scope === "account" || value.everySpace === true))
      return refuse();
  }
  if (typeof value.organizationId === "string" && value.organizationId !== org) return refuse();
  if (typeof value.spaceId === "string" && !visible?.some((s) => s.id === value.spaceId))
    return refuse();
  // This account report filters the caller's own spend by a visible Space. It never switches tenants.
  if (op === "usage.breakdown") return;
  if (typeof value.spaceId === "string" && value.spaceId !== actor.spaceId && !conversation.has(op))
    return refuse();
  if (
    op === "spaces.remove" ||
    op === "organizations.create" ||
    op === "spaces.create" ||
    op === "spaces.delete" ||
    op === "spaces.leave"
  )
    return refuse();
  // These memberships are derived from employment, private ownership, or the approved recipient list.
  if (
    op.startsWith("spaces.invites.") ||
    op.startsWith("spaces.invitations.") ||
    (op.startsWith("spaces.members.") && op !== "spaces.members.list")
  )
    return refuse();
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
      return refuse();
    const [owned] = await db.$queryRaw<
      { id: string }[]
    >`SELECT a.id FROM torchling_governance.ai_organizations a
    JOIN public.space_members m ON m."spaceId"=a.space_id AND m."organizationId"=a.org AND m."userId"=a.owner_id
    WHERE a.org=${org} AND a.owner_id=${actor.userId} AND a.space_id=${actor.spaceId} AND m.role='owner'`;
    if (!owned) return refuse();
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
        return refuse();
    }
    return;
  }
  if (current.kind === "project" && catalogReads.has(op)) return;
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
    const write = memoryDocument || op === "memory.create";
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
      return refuse();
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
        AND (NOT ${write}::boolean OR a.is_default IS FALSE OR m.role IN ('owner','admin'))
        AND NOT EXISTS(SELECT FROM public.space_members other WHERE other."spaceId"=s.id AND other."userId"<>a.owner_id)`;
    if (!owner) return refuse();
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
      if (!matching) return refuse();
    }
    return;
  }
  const teamAction =
    op === "bots.restoreInstructions" ||
    op === "bots.update" ||
    op === "threads.clear" ||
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
      return refuse();
    const bot = teamAction ? fields.botId : null;
    if (teamAction && (typeof bot !== "string" || !bot || fields.groupId != null)) return refuse();
    if (op === "bots.update") {
      const edits = Object.keys(fields).filter((key) => key !== "botId");
      // Persona writes always carry a baseline. Other settings cannot ride along.
      const persona =
        edits.length === 2 &&
        typeof fields.instructions === "string" &&
        typeof fields.expectedInstructions === "string";
      if (
        !persona &&
        (!edits.length ||
          edits.some(
            (key) =>
              !["name", "description", "color", "avatarSet"].includes(key) ||
              typeof fields[key] !== "string",
          ))
      )
        return refuse();
    }
    const [owned] = await db.$queryRaw<
      { id: string }[]
    >`SELECT a.id FROM torchling_governance.ai_organizations a
      JOIN public.spaces s ON s.id=a.space_id AND s."organizationId"=a.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
      JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=a.owner_id AND sm."organizationId"=a.org AND sm.role='owner'
      JOIN public.member m ON m."organizationId"=a.org AND m."userId"=a.owner_id AND m.role IN ('member','owner','admin')
      JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
      WHERE a.org=${org} AND a.owner_id=${actor.userId} AND a.space_id=${actor.spaceId}
        AND (NOT ${op === "bots.update" || op === "bots.restoreInstructions"}::boolean OR a.is_default IS FALSE OR m.role IN ('owner','admin'))
        AND (${bot}::text IS NULL OR EXISTS (
          SELECT 1 FROM torchling_governance.ai_org_members am
          JOIN public.bots b ON b.id=am.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id
          WHERE am.ai_org=a.id AND am.bot=${bot} AND b."archivedAt" IS NULL
        ))
        AND NOT EXISTS(SELECT 1 FROM public.space_members extra WHERE extra."spaceId"=s.id AND extra."userId"<>a.owner_id)`;
    if (!owned) return refuse();
    if (op === "memory.update" || op === "memory.remove") {
      if (typeof fields.documentId !== "string" || !fields.documentId) return refuse();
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
      if (!doc) return refuse();
    }
    // The native handler still checks the run owner, thread, pending status and nonce.
    // Do not turn the question exception into approval or credential authority.
    if (op === "threads.answer") {
      if (typeof fields.messageId !== "string" || typeof fields.runId !== "string") return refuse();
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
      if (!pending || !isTextAnswerableAsk(pending.ask)) return refuse();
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
      return refuse();
  }
}
