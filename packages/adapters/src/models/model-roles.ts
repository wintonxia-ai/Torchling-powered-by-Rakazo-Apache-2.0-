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
  runAsSystemInTransaction,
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
  if (companyWorkspaceOrg()) return { primary: null, backups: [], primarySource: null };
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

/** A missing *visible* role is ambiguous. Select the role from the unfiltered
 * assignment and join only that role to the enabled projection in one snapshot. */
export async function enterpriseComputerChoice(
  prisma: PrismaClient,
  scope: { userId: string; spaceId: string; botId?: string },
) {
  const org = companyWorkspaceOrg();
  const actor = currentDbContext();
  if (
    !org ||
    !scope.botId ||
    !actor ||
    (actor.kind === "tenant" && (actor.userId !== scope.userId || actor.spaceId !== scope.spaceId))
  )
    return null;
  return runAsSystem(
    "choose the enterprise screen recipient for an active member and bot",
    async () => {
      const [choice] = await prisma.$queryRaw<
        {
          role: "main" | "computer";
          provider: string;
          modelId: string;
          credentialId: string;
          supportsImages: boolean;
          thinkingLevel: string | null;
        }[]
      >`
 SELECT r.role,r.provider,r."modelId",r."supportsImages",r."thinkingLevel",
   'organization:'||CASE WHEN r.role='main' THEN r.alias ELSE 'computer:'||r.id END AS "credentialId"
 FROM torchling_governance.enterprise_role_models r
 JOIN public.member m ON m."organizationId"=r."organizationId" AND m."userId"=${scope.userId}
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN public.bots b ON b.id=${scope.botId} AND b."spaceId"=${scope.spaceId} AND b."archivedAt" IS NULL
 WHERE public.app_rls_bypass() AND r."organizationId"=${org} AND r.position=0 AND m.role IN ('owner','admin','member')
   AND r.role=CASE WHEN EXISTS(SELECT FROM torchling_governance.enterprise_model_roles p
       WHERE p.org=r."organizationId" AND p.role='computer') THEN 'computer' ELSE 'main' END
   AND EXISTS (SELECT FROM torchling_governance.visible_workspaces(${org},${scope.userId}) w
     WHERE w.id=torchling_governance.bot_access_workspace(${org},${scope.userId},b.id,b."spaceId"))`;
      return choice ?? null;
    },
  );
}

const PRISMA_TRANSACTION_SCOPE = Symbol.for("prisma.client.transaction.scope_context");

/**
 * Prisma 7 interactive transaction clients (`tx`) retain `$transaction` for nested savepoints,
 * so checking `typeof prisma.$transaction !== "function"` alone misclassifies real `tx` clients
 * as top-level clients and skips `runAsSystemInTransaction` (leaving `app.rls_bypass = 'off'`
 * on the checked-out connection and hiding RLS-protected `organization_model_connections`).
 */
export function isInteractiveTransactionClient(prisma: unknown): boolean {
  if (!prisma || typeof prisma !== "object") return false;
  const candidate = prisma as {
    $queryRaw?: unknown;
    $queryRawUnsafe?: unknown;
    $executeRaw?: unknown;
    $transaction?: unknown;
    $connect?: unknown;
    $disconnect?: unknown;
    [PRISMA_TRANSACTION_SCOPE]?: { kind?: unknown };
  };
  if (typeof candidate.$queryRaw !== "function") return false;
  if (candidate[PRISMA_TRANSACTION_SCOPE]?.kind === "nested") return true;
  if (typeof candidate.$transaction !== "function") return true;
  // Real Prisma 7 interactive transaction clients strip top-level lifecycle methods
  // (`$connect` / `$disconnect` / `$extends`) via `itxClientDenyList`.
  return (
    (typeof candidate.$executeRaw === "function" ||
      typeof candidate.$queryRawUnsafe === "function") &&
    typeof candidate.$connect !== "function" &&
    typeof candidate.$disconnect !== "function"
  );
}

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
  const inTransaction = isInteractiveTransactionClient(prisma);
  const executeAsSystem = <T>(fn: () => Promise<T>) =>
    inTransaction
      ? runAsSystemInTransaction(prisma, "authorize the selected organization model", fn)
      : runAsSystem("authorize the selected organization model", fn);
  return executeAsSystem(async () => {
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
    if (org) {
      const access = await prisma.organization.findFirst({
        where: { AND: [{ id: org }, accessFilter.organization] },
        select: { id: true },
      });
      if (!access) return null;
      // Role-specific ids cannot turn an approval or computer credential into a router candidate.
      const [row] = await prisma.$queryRaw<
        { ciphertext: string; secretId: string; supportsImages: boolean }[]
      >`
        SELECT c.ciphertext,c."secretId",c."supportsImages" FROM torchling_governance.enterprise_role_models_with_access r
        JOIN public.organization_model_connections c ON c.id=r.id AND c."organizationId"=r."organizationId"
        JOIN public."user" u ON u.id=${scope.userId} AND u."deactivatedAt" IS NULL
        JOIN public.spaces s ON s.id=${scope.spaceId} AND s."organizationId"=r."organizationId"
           AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
        WHERE r."organizationId"=${org} AND r.provider=${provider} AND r."modelId"=${modelId}
          AND (NOT r.admin_only OR EXISTS (SELECT FROM public.member m
            WHERE m."organizationId"=r."organizationId" AND m."userId"=u.id AND m.role IN ('owner','admin')))
          AND CASE WHEN r.role='main' THEN r.alias=${id} OR r.id=${id} ELSE r.role||':'||r.id=${id} END`;
      return row ?? null;
    }
    return prisma.organizationModelConnection.findFirst({
      where: { id, provider, modelId, ...accessFilter },
      select: { ciphertext: true, secretId: true, supportsImages: true },
    });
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
  if (companyWorkspaceOrg()) {
    const allowed = main?.organizationConnectionId ? main : null;
    return {
      provider: allowed?.provider,
      id: allowed?.modelId ?? null,
      credential: null,
      connectionId: allowed
        ? ORGANIZATION_MODEL_CONNECTION_PREFIX + allowed.organizationConnectionId
        : undefined,
      thinkingLevel: allowed?.thinkingLevel ?? null,
    };
  }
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
