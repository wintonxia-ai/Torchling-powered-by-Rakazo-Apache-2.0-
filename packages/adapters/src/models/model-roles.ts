import type { AgentRunRequest, SecretStore } from "@rakazo/adapter-kit";
import type {
  ModelRole,
  ModelRoleChoice,
  ModelRoleSettings,
  SettingsScope,
} from "@rakazo/contracts";
import { backupChoiceKey, modelRoleConnectionId, usableModelId } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  appliedModelRole,
  companyChatModel,
  companyWorkspaceOrg,
  currentDbContext,
  holdsUnspentCreditGrant,
  organizationForMember,
  organizationModelConnectionIn,
  runAsSystem,
} from "@rakazo/db";
import { resolveAutoReviewChecker } from "../approvals/auto-review.js";
import {
  approvedModelCreditOffering,
  cheapestModelCreditOffering,
  modelCreditOfferings,
} from "../model-credits/offerings.js";
import type { SavedDeploymentModel } from "./deployment-model.js";
import { adminDeploymentModel } from "./deployment-model.js";
import type { ModelChoice, ModelCredential } from "./model-selection.js";
import { findConnectedModelCredential } from "./model-selection.js";

export const ORGANIZATION_MODEL_CONNECTION_PREFIX = "organization:";

/** The deployment's configuration that stands in for a member who chose nothing. */
export type DeploymentModelDefaults = {
  /** The default saved for everyone, ahead of the environment's while it applies. */
  settings?: SavedDeploymentModel | null;
  /** The environment's model, when the deployment can run it. */
  deployment?: { provider: string; model: string } | null;
  env?: NodeJS.ProcessEnv;
  includedApproval?: boolean;
  /** The member's own-key organization still has its one-time credit grant to spend. */
  unspentCreditGrant?: boolean;
};

/** What runs for a purpose without a member's choice, in the same shape as one. */
export function deploymentModelRole(
  role: ModelRole,
  defaults: DeploymentModelDefaults,
): ModelRoleSettings {
  if (role === "approval") {
    const checker = resolveAutoReviewChecker(defaults.env, defaults.includedApproval);
    return {
      primary: checker ? { provider: checker.provider, modelId: checker.model } : null,
      backups: [],
    };
  }
  // No computer model means the main model works the screen itself.
  if (role === "computer") return { primary: null, backups: [] };
  // So the grant pays for many replies rather than a few expensive ones. Without offerings the
  // deployment's one model is the only one there is.
  const cheapest = defaults.unspentCreditGrant
    ? cheapestModelCreditOffering(defaults.env)
    : undefined;
  if (cheapest)
    return { primary: { provider: cheapest.provider, modelId: cheapest.modelId }, backups: [] };
  const admin = adminDeploymentModel(defaults.settings, defaults.env);
  const provider =
    admin?.provider ?? defaults.settings?.defaultModelProvider ?? defaults.deployment?.provider;
  const modelId =
    admin?.modelId ??
    usableModelId(defaults.settings?.defaultModelId) ??
    usableModelId(defaults.deployment?.model);
  const offerings = modelCreditOfferings(defaults.env);
  if (
    offerings &&
    !offerings.offerings.some((entry) => entry.provider === provider && entry.modelId === modelId)
  ) {
    const fallback = offerings.offerings.find((entry) => entry.id === offerings.defaultOfferingId);
    return {
      primary: fallback ? { provider: fallback.provider, modelId: fallback.modelId } : null,
      backups: [],
    };
  }
  return { primary: provider && modelId ? { provider, modelId } : null, backups: [] };
}

export type EffectiveModelRole = ModelRoleSettings & {
  /** Whose model leads: the member's own, the deployment's, or nobody's. */
  primarySource: "member" | "deployment" | null;
};

/** The member's ordered models for a purpose, with the deployment's filling what they left empty. */
export async function effectiveModelRole(
  prisma: Pick<
    PrismaClient,
    "spaceModelRoleChoice" | "userModelRoleChoice" | "spaceSettingOverride"
  >,
  scope: { userId: string; spaceId: string },
  role: ModelRole,
  defaults: DeploymentModelDefaults,
  requested?: SettingsScope,
): Promise<EffectiveModelRole> {
  const own = await appliedModelRole(prisma, scope, role, requested);
  if (own.primary) return { ...own, primarySource: "member" };
  const deployment = deploymentModelRole(role, defaults);
  return {
    primary: deployment.primary,
    backups: own.backups.length ? own.backups : deployment.backups,
    primarySource: deployment.primary ? "deployment" : null,
  };
}

/** Whether the member's own-key organization still has some of its one-time credit grant. */
export async function memberHoldsUnspentCreditGrant(
  prisma: PrismaClient,
  scope: { userId: string; spaceId: string },
): Promise<boolean> {
  // Only a choice among offerings depends on the grant, so without them nothing is read.
  if (!modelCreditOfferings()) return false;
  const membership = await organizationForMember(prisma, scope);
  if (!membership) return false;
  return holdsUnspentCreditGrant(prisma, membership.organizationId);
}

export type MemberMainModel = ModelRoleChoice & {
  /** The connection that serves it; null when only the deployment can. */
  credential: ModelCredential;
  organizationConnectionId?: string;
  manualChatSelection?: boolean;
};

export async function selectedOrganizationModelConnection(
  prisma: PrismaClient,
  scope: { userId: string; spaceId: string; botId?: string },
  connectionId: string,
  provider: string,
  modelId: string,
) {
  if (!connectionId.startsWith(ORGANIZATION_MODEL_CONNECTION_PREFIX)) return null;
  const id = connectionId.slice(ORGANIZATION_MODEL_CONNECTION_PREFIX.length);
  const org = companyWorkspaceOrg();
  if (org) {
    const actor = currentDbContext();
    if (
      !actor ||
      (actor.kind === "tenant" &&
        (actor.userId !== scope.userId || actor.spaceId !== scope.spaceId))
    )
      return null;
  }
  return runAsSystem("authorize the selected organization model", async () => {
    let membershipScope = scope;
    if (org && scope.botId) {
      const [access] = await prisma.$queryRaw<
        { space: string | null }[]
      >`SELECT torchling_governance.bot_access_workspace(${org},${scope.userId},${scope.botId},${scope.spaceId}) AS space`;
      if (!access?.space) return null;
      membershipScope = { ...scope, spaceId: access.space };
    }
    if (org && !scope.botId) {
      const [visible] = await prisma.$queryRaw<{ space: string }[]>`SELECT w.id AS space
        FROM torchling_governance.visible_workspaces(${org},${scope.userId}) w
        JOIN public."user" u ON u.id=${scope.userId} AND u."deactivatedAt" IS NULL
        WHERE w.id=${scope.spaceId}`;
      if (!visible) return null;
    }
    // Company workspaces have private homes and may lack a native default.
    // Require both the visible workspace resolved above and a live membership.
    // A native default being deleted still closes the whole organization.
    const accessFilter = org
      ? {
          organization: {
            id: org,
            spaces: {
              none: { isDefault: true, deletingAt: { not: null } },
              some: {
                id: membershipScope.spaceId,
                pausedAt: null,
                deletingAt: null,
                memberships: {
                  some: {
                    userId: scope.userId,
                    organizationId: org,
                    member: {
                      userId: scope.userId,
                      organizationId: org,
                      role: { in: ["owner", "admin", "member"] },
                    },
                  },
                },
              },
            },
          },
        }
      : organizationModelConnectionIn(membershipScope, id);
    if (org && id.startsWith("reply_")) {
      const access = await prisma.organization.findFirst({
        where: { AND: [{ id: org }, accessFilter.organization] },
        select: { id: true },
      });
      if (!access) return null;
      // Recheck the exact platform role and credential at use time, including after revocation.
      const [reply] = await prisma.$queryRaw<
        { ciphertext: string; secretId: string; supportsImages: boolean }[]
      >`
        SELECT s.ciphertext,s.id AS "secretId",c."supportsImages"
        FROM torchling_governance.platform_reply_models v
        JOIN torchling_governance.platform_reply_source src ON src.org=v."organizationId"
        JOIN public.member m ON m.id=src.membership AND m."organizationId"=src.org
        JOIN public.user_model_role_choices r ON r."userId"=m."userId" AND r.role='main'
          AND r.position=v.position AND r.provider=v.provider AND r."modelId"=v."modelId"
        JOIN public.user_model_credentials c ON c.id=r."credentialId" AND c."userId"=m."userId" AND c.provider=r.provider
        JOIN public.secrets s ON s.id=c."secretId" AND s."userId"=m."userId" AND s.kind='model'
          AND s."spaceId" IS NULL AND s."organizationId" IS NULL
        JOIN public."user" consumer ON consumer.id=${scope.userId} AND consumer."deactivatedAt" IS NULL
        JOIN public.spaces space ON space.id=${scope.spaceId} AND space."organizationId"=src.org
          AND space."pausedAt" IS NULL AND space."deletingAt" IS NULL
        WHERE src.org=${org} AND v.id=${id} AND v.provider=${provider} AND v."modelId"=${modelId}`;
      return reply ?? null;
    }
    const row = await prisma.organizationModelConnection.findFirst({
      where: { id, provider, modelId, ...(org ? { organizationId: org } : {}), ...accessFilter },
      select: { ciphertext: true, secretId: true, supportsImages: true },
    });
    if (!row || row.ciphertext || !org) return row;
    // A linked model can use only the publisher's saved model connection while the
    // organization grant, membership, model and requesting member are all still valid.
    const [linked] = await prisma.$queryRaw<
      { ciphertext: string; secretId: string; supportsImages: boolean }[]
    >`
      SELECT s.ciphertext,s.id AS "secretId",model."supportsImages" FROM public.organization_model_connections model
      JOIN torchling_governance.available_router_models visible ON visible.id=model.id
      JOIN public.user_model_credentials c ON c.id=model."torchlingCredentialId" AND c.provider=model.provider
      JOIN public.secrets s ON s.id=c."secretId" AND s."userId"=c."userId" AND s.kind='model' AND s."spaceId" IS NULL AND s."organizationId" IS NULL
      JOIN public.member consumer ON consumer."organizationId"=model."organizationId" AND consumer."userId"=${scope.userId}
      JOIN public."user" u ON u.id=consumer."userId" AND u."deactivatedAt" IS NULL
      JOIN public.spaces space ON space.id=${scope.spaceId} AND space."organizationId"=consumer."organizationId"
      WHERE model.id=${id} AND model."organizationId"=${org} AND model.provider=${provider} AND model."modelId"=${modelId}`;
    return linked ?? null;
  });
}

/** The member's explicit organization selection, before checking connection access. */
export async function memberOrganizationMainModel(
  prisma: PrismaClient,
  scope: { userId: string; spaceId: string },
): Promise<MemberMainModel | null> {
  const organization = await prisma.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId: scope.spaceId, userId: scope.userId } },
    select: {
      organizationModelConnectionId: true,
      organizationModelProvider: true,
      organizationModelId: true,
    },
  });
  if (
    organization?.organizationModelConnectionId &&
    organization.organizationModelProvider &&
    organization.organizationModelId
  ) {
    return {
      provider: organization.organizationModelProvider,
      modelId: organization.organizationModelId,
      credential: null,
      organizationConnectionId: organization.organizationModelConnectionId,
    };
  }
  return null;
}

/** The member's main model and the connection that serves it, resolved as validation does. */
export async function resolveMemberMainModel(
  deps: { prisma: PrismaClient; secretStore: Pick<SecretStore, "load"> },
  scope: { userId: string; spaceId: string; botId?: string },
): Promise<MemberMainModel | null> {
  const org = companyWorkspaceOrg();
  if (org) {
    const choice = await companyChatModel(deps.prisma, org, scope);
    if (choice)
      return {
        provider: choice.provider,
        modelId: choice.modelId,
        credential: null,
        organizationConnectionId: choice.id,
        manualChatSelection: choice.manual,
      };

    return null;
  }
  const organization = await memberOrganizationMainModel(deps.prisma, scope);
  if (organization) return organization;
  const { primary } = await appliedModelRole(deps.prisma, scope, "main");
  if (!primary) return null;
  const credential = primary.creditOfferingId
    ? null
    : await findConnectedModelCredential(
        deps.prisma,
        deps.secretStore,
        scope,
        primary.provider,
        primary.modelId,
        { credentialId: primary.credentialId },
      );
  return { ...primary, credential };
}

/** Select configuration without loading secrets or applying a runtime-specific fallback. */
export function selectConfiguredModel(input: {
  /** The bot's or the run's own model; null follows the main model. */
  override: ModelChoice | null;
  hostedProvider?: string;
  overrideCredential: ModelCredential;
  main: MemberMainModel | null;
  defaults: DeploymentModelDefaults;
}) {
  const { override: bot, overrideCredential, main } = input;
  const hasOverride = Boolean(bot?.modelProvider && usableModelId(bot.modelId));
  // A model runs on its own connection, or on the deployment's for its funded provider.
  const runnable = (
    provider: string | null | undefined,
    credential: ModelCredential,
    modelId?: string | null,
  ) =>
    Boolean(
      credential ||
        (provider &&
          input.hostedProvider &&
          (modelCreditOfferings()
            ? modelId && approvedModelCreditOffering(provider, modelId)
            : provider === input.hostedProvider)),
    );
  // The override provider, model and credential must win together.
  const useOverride = hasOverride && runnable(bot?.modelProvider, overrideCredential, bot?.modelId);
  const useMain =
    !useOverride &&
    main !== null &&
    (Boolean(main.credentialId || main.creditOfferingId || main.organizationConnectionId) ||
      runnable(main.provider, main.credential, main.modelId));
  const fallback = deploymentModelRole("main", input.defaults).primary;
  const selected = useOverride
    ? {
        provider: bot!.modelProvider!,
        id: usableModelId(bot!.modelId),
        credential: overrideCredential,
      }
    : useMain
      ? {
          provider: main.provider,
          id: main.modelId,
          credential: main.credential,
          connectionId: main.organizationConnectionId
            ? `${ORGANIZATION_MODEL_CONNECTION_PREFIX}${main.organizationConnectionId}`
            : modelRoleConnectionId(main),
        }
      : { provider: fallback?.provider, id: fallback?.modelId ?? null, credential: null };
  // The main model's effort belongs to that model, so an override of the same model keeps it.
  const mainThinking =
    main &&
    selected.id &&
    backupChoiceKey(main) ===
      backupChoiceKey({ provider: selected.provider ?? "", modelId: selected.id })
      ? (main.thinkingLevel ?? null)
      : null;
  return {
    ...selected,
    // Preserve bot thinking for the main model; drop it for an unavailable override.
    thinkingLevel:
      hasOverride && !useOverride
        ? null
        : (((bot?.thinkingLevel ?? mainThinking) as AgentRunRequest["model"]["thinkingLevel"]) ??
          null),
  };
}
