import { ORPCError } from "@orpc/server";
import { companySpaces, companyWorkspaceOrg, type PrismaClient } from "@rakazo/db";
import type { Actor } from "@rakazo/contracts";
// In a conversation-only space the caller can send/read messages, but cannot gain
// an editing capability through a newly added RPC or replay a configuration approval.
const conversation = new Set([
  "me","bootstrap","analytics.screen","messaging.status","notifications.subscribe","voice.status",
  "approvalRules.effective","approvalRules.list","autoReview.get","voice.prepare",
  "preferences.adoptTimezone","usage.limits","connections.catalog","connections.list","computer.updates",
  "agentSkills.list","skills.list","routines.list",
  "spaces.list",
  "spaces.members.list",
  "organizations.list",
  "organizations.members.list",
  "bots.list",
  "bots.get",
  "bots.getById",
  "threads.send",
  "threads.list",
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
// Only platform listings. Template origins are scoped by both user and space.
// Installed resources, connectors and all mutations keep their existing checks.
const catalogReads = new Set(["bots.templates", "marketplace.catalog"]);
// Only account settings may write model credentials. Enterprise routing publishes
// a reference to an existing connection through its own authorized route.
const accountModelWrites = new Set([
  "models.connect", "models.beginOAuth", "models.finishOAuth", "models.rename",
  "models.saveModelSettings", "models.disconnect", "models.setRole", "models.setMedia",
]);
const scopedModelWrites = new Set(["models.connect", "models.beginOAuth", "models.setRole", "models.setMedia"]);
export async function checkCompanyRpc(
  db: PrismaClient,
  actor: Actor,
  path: readonly string[],
  input: unknown,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  const op = path.join(".");
  const visible = await companySpaces(db, actor.userId);
  const current = visible?.find((s) => s.id === actor.spaceId);
  const refuse = () => {
    throw new ORPCError("FORBIDDEN", { message: "当前空间权限不允许此操作" });
  };
  if (!current || (current.kind==="shared" && !current.manager)) return refuse();
  if (["approvalRules.set","approvalRules.remove","autoReview.set","voice.connect","voice.disconnect","voice.setVoice","voice.setSpeechModel","voice.credentials"].includes(op)) {
    const admin=await db.member.findFirst({where:{organizationId:org,userId:actor.userId,role:{in:["admin","owner"]},user:{deactivatedAt:null}},select:{id:true}});
    if(!admin)return refuse();
  }
  if(op==="bots.update" && input && typeof input==="object" && ["modelProvider","modelId","modelCredentialId","voiceId"].some(k=>k in input))return refuse();
  if (op === "spaceSettings.setOverride") return refuse();
  if (op === "models.organizationConnections.create" || op === "models.organizationConnections.select" ||
      op === "models.setDefault" || op === "models.setBackups") {
    throw new ORPCError("FORBIDDEN", { message: "请在「设置 → 模型」中统一管理模型。" });
  }
  if (accountModelWrites.has(op)) {
    // An omitted scope can fall back to an old Space override.
    if (current.kind !== "private" || (scopedModelWrites.has(op) &&
        !(input && typeof input === "object" && "scope" in input && input.scope === "account"))) {
      throw new ORPCError("FORBIDDEN", { message: "请在「设置 → 模型」中统一管理模型。" });
    }
    const admin = await db.member.findFirst({
      where: { organizationId: org, userId: actor.userId, role: { in: ["admin", "owner"] }, user: { deactivatedAt: null } },
      select: { id: true },
    });
    if (!admin) return refuse();
  }
  if(current.kind==="shared" && op.startsWith("threads.") && input && typeof input==="object" && "botId" in input && !("groupId" in input && input.groupId) && ["threads.send","threads.sendWithRoutines","threads.retry","threads.followUp","threads.answer","threads.answerToolQuestion"].includes(op))return refuse();
  const value = (input && typeof input === "object" ? input : {}) as {
    spaceId?: unknown;
    organizationId?: unknown;
    setting?: unknown;
    enabled?: unknown;
    scope?: unknown;
    everySpace?: unknown;
  };
  if (current.kind === "private") {
    if (op === "spaceSettings.setOverride" && value.setting === "credentials" && value.enabled === false) return refuse();
    if (op.startsWith("vault.") && (value.scope === "account" || value.everySpace === true)) return refuse();
  }
  if (typeof value.organizationId === "string" && value.organizationId !== org) return refuse();
  if (typeof value.spaceId === "string" && !visible?.some((s) => s.id === value.spaceId))
    return refuse();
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
  if(op==="preferences.update" && input && typeof input==="object" && Object.keys(input).every(k=>["locale","chatPreferences"].includes(k)))return;
  if (current.kind === "project" && catalogReads.has(op)) return;
  if (current.kind === "ai-organization" && (catalogReads.has(op) ||
      ["agentSkills.get", "aiConsent.status", "aiConsent.allow", "aiConsent.decline", "aiConsent.revoke"].includes(op))) {
    const [owned] = await db.$queryRaw<{id:string}[]>`SELECT a.id FROM torchling_governance.ai_organizations a
      JOIN public.spaces s ON s.id=a.space_id AND s."organizationId"=a.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
      JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=a.owner_id AND sm."organizationId"=a.org AND sm.role='owner'
      JOIN public.member m ON m."organizationId"=a.org AND m."userId"=a.owner_id AND m.role IN ('member','owner','admin')
      JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
      WHERE a.org=${org} AND a.owner_id=${actor.userId} AND a.space_id=${actor.spaceId}
        AND NOT EXISTS(SELECT 1 FROM public.space_members extra WHERE extra."spaceId"=s.id AND extra."userId"<>a.owner_id)`;
    if (!owned) return refuse();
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
