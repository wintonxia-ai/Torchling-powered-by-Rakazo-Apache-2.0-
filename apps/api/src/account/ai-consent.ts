import { createHash } from "node:crypto";
import {
  aiRecipient,
  cloudAgentForActor,
  cloudAgentsEnabled,
  cloudAgentsForActor,
  findEffectiveMemoryProvider,
  modelAiRecipient,
  resolveMemberMainModel,
  routerConnection,
  routerSettings,
  selectConfiguredModel,
} from "@rakazo/adapters";
import type {
  Actor,
  AiConsentQuery,
  AiConsentStatus,
  AiRecipient,
  SettingsScope,
} from "@rakazo/contracts";
import { AI_DISCLOSURE_VERSION, AI_PRIVACY_URL } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import {
  appliedModelRole,
  companyChatModel,
  companySpaces,
  companyWorkspaceOrg,
  findDefaultVoiceCredential,
  findModelCredential,
  findModelCredentialById,
  listModelRoleChoices,
  listVoicePreferences,
  modelRoleTarget,
  voicePreferenceTarget,
} from "@rakazo/db";
import { enterpriseVoice } from "../calls/enterprise-local-services.js";
import { includedVoice, voiceCredentialServer } from "../calls/voice.js";
import { getPageRevisionRecipient } from "../content/page-revisions.js";
import type { RouterDeps } from "../router.js";
import { resolveThreadTarget } from "../threads/thread-target.js";
import { deploymentVoiceRecipients } from "../voice/deployment-consent.js";

type SelectedModel = ReturnType<typeof selectConfiguredModel>;

type Subject = Pick<Actor, "userId" | "spaceId">;
type Database = RouterDeps["prisma"];
type ModelRecipient = Omit<AiRecipient, "allowed">;

function companyKey(org: string, userId: string) {
  return createHash("sha256")
    .update(JSON.stringify(["company-cloud", org, userId]))
    .digest("hex");
}

// modelAiRecipient discloses an endpoint as a parenthesized URL origin only.
// Never infer locality from the provider name or a private-looking remote hostname.
function loopback(recipient: ModelRecipient) {
  return / \(https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\)$/iu.test(recipient.name);
}

async function localHarness(
  prisma: Database,
  org: string,
  actor: Subject,
  botId: string,
  sessionId: string,
) {
  return prisma.$transaction(async (tx) => {
    // Runtime policies require the configured org in addition to the request's user and space.
    await tx.$queryRaw`SELECT set_config('app.org_id', ${org}, true)`;
    const rows = await tx.$queryRaw<{ ok: number }[]>`
    SELECT 1 AS ok FROM torchling_governance.a_bot_harness_profiles h
    JOIN torchling_governance.a_runtime_nodes n ON n.org=h.org AND n.space_id=h.space_id
      AND n.user_id=h.user_id AND n.device_id=h.device_id
    WHERE h.org=${org} AND h.space_id=${actor.spaceId} AND h.user_id=${actor.userId} AND h.bot_id=${botId}
      AND n.enabled AND n.node_kind='local' AND n.isolation_verified
      AND EXISTS (SELECT FROM torchling_governance.device_current_binding(
        h.org,h.space_id,${sessionId},h.bot_id,h.device_id,h.binding_id,h.binding_version))
    LIMIT 1`;
    return rows.length > 0;
  });
}

type AccountGrant = { home: string; key: string; recipients: string[] };

// A real space membership is required by the existing FK. Anchor the account
// grant to the employee's private home, never to a short-lived project.
async function companyGrant(
  prisma: Database,
  org: string,
  actor: Subject,
  models: ModelRecipient[],
) {
  if (org !== companyWorkspaceOrg()) throw new ClientError("FORBIDDEN", "Workspace unavailable.");
  const spaces = await companySpaces(prisma, actor.userId);
  const home = spaces?.find((s) => s.kind === "private")?.id;
  if (!home || !spaces?.some((s) => s.id === actor.spaceId))
    throw new ClientError("FORBIDDEN", "Workspace unavailable.");
  return {
    home,
    key: companyKey(org, actor.userId),
    recipients: [...new Set(models.map((m) => m.key))].sort(),
  };
}

type ConsentTx = Pick<Database, "aiDataConsent" | "aiDataDecline" | "$queryRaw">;
export type RecheckConsent = (tx: Pick<Database, "$queryRawUnsafe">) => Promise<boolean>;
async function recordGrant(tx: ConsentTx, actor: Subject, recipientKey: string) {
  const id = { userId: actor.userId, spaceId: actor.spaceId, recipientKey };
  await tx.aiDataConsent.upsert({
    where: { userId_spaceId_recipientKey: id },
    create: { ...id, version: AI_DISCLOSURE_VERSION },
    update: { version: AI_DISCLOSURE_VERSION, grantedAt: new Date() },
  });
}

async function syncCompanyGrant(
  tx: ConsentTx,
  actor: Subject,
  grant: AccountGrant,
  allow: boolean,
) {
  const { userId, spaceId } = actor;
  if (allow) await recordGrant(tx, { userId, spaceId: grant.home }, grant.key);
  else {
    // Serialize projection against revocation. Ordinary per-provider grants
    // (including legacy ones) never authorize a new organization or version.
    const saved = await tx.$queryRaw<{ ok: number }[]>`
      SELECT 1 AS ok FROM public.ai_data_consents
      WHERE "userId"=${userId} AND "spaceId"=${grant.home} AND "recipientKey"=${grant.key}
        AND version=${AI_DISCLOSURE_VERSION} FOR SHARE`;
    if (!saved.length) return false;
  }
  // Worker admission still verifies the exact recipient in this space. Mark
  // derived grants so withdrawing the account grant removes only those rows.
  const existing = await tx.aiDataConsent.findMany({
    where: {
      userId,
      spaceId,
      version: AI_DISCLOSURE_VERSION,
      recipientKey: { in: grant.recipients },
    },
    select: { recipientKey: true },
  });
  const keys = grant.recipients.filter((key) => !existing.some((row) => row.recipientKey === key));
  if (keys.length) {
    await tx.aiDataDecline.deleteMany({ where: { userId, spaceId, recipientKey: { in: keys } } });
    for (const key of keys) {
      await recordGrant(tx, actor, key);
      await recordGrant(tx, actor, `company:${grant.key}:${key}`);
    }
  }
  return true;
}

export async function revokeAiConsent(prisma: Database, actor: Subject, requested: string | null) {
  const org = companyWorkspaceOrg();
  const { userId, spaceId } = actor;
  const key = org && companyKey(org, userId);
  await prisma.$transaction(async (tx) => {
    if (key && (requested === null || requested === key)) {
      await tx.aiDataConsent.deleteMany({ where: { userId, recipientKey: key } });
      const prefix = `company:${key}:`;
      const derived = await tx.aiDataConsent.findMany({
        where: { userId, recipientKey: { startsWith: prefix } },
      });
      for (const row of derived)
        await tx.aiDataConsent.deleteMany({
          where: {
            userId,
            spaceId: row.spaceId,
            version: row.version,
            recipientKey: { in: [row.recipientKey, row.recipientKey.slice(prefix.length)] },
          },
        });
      if (requested) return;
    }
    const where = { userId, spaceId, recipientKey: requested ?? undefined };
    await tx.aiDataConsent.deleteMany({ where });
    await tx.aiDataDecline.deleteMany({ where });
  });
}

export async function companyModelDisclosure(
  prisma: Database,
  org: string,
  actor: Subject,
  models: ModelRecipient[],
  approval?: { scope: string; version: string; keys: string[] },
  recheck?: RecheckConsent,
) {
  const grant = await companyGrant(prisma, org, actor, models);
  const scope = consentScope(actor, undefined, org);
  const external = models.filter((m) => !loopback(m));
  if (
    approval &&
    (!external.length ||
      approval.scope !== scope ||
      approval.version !== AI_DISCLOSURE_VERSION ||
      approval.keys.length !== 1 ||
      approval.keys[0] !== grant.key)
  )
    return null;
  const allowed = await prisma.$transaction(async (tx) => {
    if (recheck && !(await recheck(tx))) return null;
    const local = models.filter(loopback);
    if (local.length) {
      const existing = await tx.aiDataConsent.findMany({
        where: {
          userId: actor.userId,
          spaceId: actor.spaceId,
          version: AI_DISCLOSURE_VERSION,
          recipientKey: { in: local.map((m) => m.key) },
        },
      });
      for (const m of local)
        if (!existing.some((r) => r.recipientKey === m.key)) await recordGrant(tx, actor, m.key);
    }
    return external.length ? syncCompanyGrant(tx, actor, grant, !!approval) : false;
  });
  if (allowed === null) return null;
  const recipients: AiRecipient[] = external.length
    ? [
        {
          key: grant.key,
          use: "model",
          name: "本企业统一云模型服务",
          allowed,
          detail: `同意后，本企业账号在各空间和 Bot 使用企业统一云模型时均有效，包括企业后续更换的服务商。可在账号设置中撤销。当前服务商为${[...new Set(external.map((m) => m.name))].join("、")}。`,
        },
      ]
    : [];
  return { scope, recipients, grant };
}

export async function aiConsentStatus(
  deps: RouterDeps,
  actor: Actor,
  query: AiConsentQuery = {},
  sessionId?: string,
): Promise<AiConsentStatus> {
  return resolveConsent(deps, actor, query, sessionId);
}

async function resolveConsent(
  deps: RouterDeps,
  actor: Actor,
  query: AiConsentQuery = {},
  sessionId?: string,
  onCompany?: (grant: AccountGrant) => void,
): Promise<AiConsentStatus> {
  if (query.pageId) {
    const recipient = await getPageRevisionRecipient(deps, actor, query.pageId);
    const allowed =
      recipient &&
      (await deps.prisma.aiDataConsent.findFirst({
        where: {
          userId: actor.userId,
          spaceId: actor.spaceId,
          recipientKey: recipient.key,
          version: AI_DISCLOSURE_VERSION,
        },
        select: { recipientKey: true },
      }));
    return {
      scope: consentScope(actor, query.pageId),
      version: AI_DISCLOSURE_VERSION,
      privacyUrl: deps.env.privacyPolicyUrl ?? AI_PRIVACY_URL,
      recipients: recipient ? [{ ...recipient, allowed: Boolean(allowed) }] : [],
    };
  }
  const uses = query.uses ?? ["model", "memory", "voice"];
  const requestedModels = uses.includes("model") && deps.env.agentRuntime !== "scripted";
  const org = companyWorkspaceOrg();
  const personalModels = requestedModels && !org;
  const target =
    query.botId || query.groupId ? await resolveThreadTarget(deps.prisma, actor, query) : null;
  const local =
    requestedModels &&
    org &&
    sessionId &&
    target?.kind === "bot" &&
    !query.routineId &&
    (await localHarness(deps.prisma, org, actor, target.botId, sessionId));
  const modelsEnabled = requestedModels && !local;
  const botIds = target
    ? target.kind === "bot"
      ? [target.botId]
      : target.memberBotIds
    : undefined;
  const [
    preferences,
    roleChoices,
    main,
    bots,
    routines,
    voices,
    memory,
    settings,
    consents,
    declines,
  ] = await Promise.all([
    personalModels
      ? deps.prisma.userModelPreference.findMany({
          where: { userId: actor.userId },
          include: { credential: true },
        })
      : [],
    personalModels
      ? modelRoleTarget(deps.prisma, actor).then((roles) =>
          listModelRoleChoices(deps.prisma, roles),
        )
      : [],
    personalModels
      ? resolveMemberMainModel({ prisma: deps.prisma, secretStore: deps.secrets }, actor)
      : null,
    modelsEnabled
      ? // Any bot in the space runs on this member's credentials when they message it.
        deps.prisma.bot.findMany({
          where: {
            spaceId: actor.spaceId,
            archivedAt: null,
            ...(botIds ? { id: { in: botIds } } : {}),
          },
          select: {
            id: true,
            modelProvider: true,
            modelId: true,
            modelCredentialId: true,
            thinkingLevel: true,
          },
        })
      : [],
    // An active routine with its own model is another recipient for this bot.
    // A paused routine is included only when this check is for that routine,
    // so it does not block an ordinary chat message.
    personalModels
      ? deps.prisma.routine.findMany({
          where: {
            userId: actor.userId,
            spaceId: actor.spaceId,
            modelProvider: { not: null },
            modelId: { not: null },
            bot: { archivedAt: null },
            ...(botIds ? { botId: { in: botIds } } : {}),
            OR: query.routineId ? [{ active: true }, { id: query.routineId }] : [{ active: true }],
          },
          select: { modelProvider: true, modelId: true, thinkingLevel: true },
        })
      : [],
    uses.includes("voice")
      ? companyWorkspaceOrg()
        ? enterpriseVoice(deps, actor, "transcribe").then((route) =>
            route.kind === "external"
              ? [{ credential: { provider: route.row.provider, secretId: "" }, isDefault: true }]
              : [],
          )
        : query.uses
          ? findDefaultVoiceCredential(deps.prisma, actor, query.settingsScope).then(
              (credential) => (credential ? [{ credential, isDefault: true }] : []),
            )
          : voicePreferenceTarget(deps.prisma, actor, query.settingsScope).then((target) =>
              listVoicePreferences(deps.prisma, target),
            )
      : [],
    uses.includes("memory")
      ? findEffectiveMemoryProvider(deps.prisma, deps.secrets, actor.spaceId)
      : null,
    personalModels ? deps.prisma.deploymentSettings.findUnique({ where: { id: "default" } }) : null,
    deps.prisma.aiDataConsent.findMany({
      where: { userId: actor.userId, spaceId: actor.spaceId, version: AI_DISCLOSURE_VERSION },
    }),
    deps.prisma.aiDataDecline.findMany({
      where: { userId: actor.userId, spaceId: actor.spaceId, version: AI_DISCLOSURE_VERSION },
    }),
  ]);
  const allowed = new Set(consents.map((row) => row.recipientKey));
  const declined = new Set(declines.map((row) => row.recipientKey));
  const recipients = new Map<string, AiRecipient>();
  const add = (recipient: ReturnType<typeof aiRecipient>, optional = false) => {
    if (!recipient || (recipient.use === "model" && loopback(recipient))) return;
    // A recipient the request needs anywhere is needed, whatever else can also use it.
    const existing = recipients.get(recipient.key);
    const required = !optional || (existing !== undefined && !existing.optional);
    recipients.set(recipient.key, {
      ...recipient,
      allowed: allowed.has(recipient.key),
      ...(required ? {} : { optional: true, declined: declined.has(recipient.key) }),
    });
  };
  if (modelsEnabled) {
    let direct = false;
    if (org) {
      const choices = await Promise.all(
        bots.map((bot) => companyChatModel(deps.prisma, org, { ...actor, botId: bot.id })),
      );
      direct = !!target && choices.length > 0 && choices.every((c) => c?.manual);
      const requiredConnections = new Map(choices.flatMap((c) => (c ? [[c.id, c] as const] : [])));
      if (!direct) {
        const { base } = await routerSettings(deps.prisma, org);
        const connection = base ? await routerConnection(deps.prisma, org, base) : undefined;
        if (connection) requiredConnections.set(connection.id, { ...connection, manual: false });
      }
      const managed = new Map<string, ModelRecipient>();
      const collect = (m: ModelRecipient | null) => {
        if (m) managed.set(m.key, m);
      };
      for (const role of ["approval", "computer", "image"] as const) {
        const { primary } = await appliedModelRole(deps.prisma, actor, role);
        if (primary?.credentialId)
          collect(
            await modelAiRecipient({ prisma: deps.prisma, secretStore: deps.secrets }, actor, {
              provider: primary.provider,
              id: primary.modelId,
              connectionId: primary.credentialId,
            }),
          );
      }
      for (const c of requiredConnections.values())
        collect(
          await modelAiRecipient({ prisma: deps.prisma, secretStore: deps.secrets }, actor, {
            provider: c.provider,
            id: c.modelId,
            connectionId: `organization:${c.id}`,
          }),
        );
      if (managed.size) {
        const disclosure = await companyModelDisclosure(deps.prisma, org, actor, [
          ...managed.values(),
        ]);
        if (disclosure) {
          onCompany?.(disclosure.grant);
          for (const recipient of disclosure.recipients) recipients.set(recipient.key, recipient);
        }
      }
    } else {
      const deployment = deps.env.deploymentModelConfigured
        ? { provider: deps.env.defaultProvider, model: deps.env.defaultModel }
        : null;
      const selected: Array<SelectedModel & { optional?: boolean }> = await Promise.all(
        (direct ? [] : target ? [...bots, ...routines] : [null, ...bots, ...routines]).map(
          async (override) => {
            const pinnedId =
              override && "modelCredentialId" in override ? override.modelCredentialId : null;
            const pinned =
              typeof pinnedId === "string"
                ? await findModelCredentialById(
                    deps.prisma,
                    actor,
                    pinnedId,
                    override?.modelProvider ?? undefined,
                  )
                : null;
            const overrideCredential =
              pinned ??
              (override?.modelProvider && override.modelId
                ? await findModelCredential(
                    deps.prisma,
                    actor,
                    override.modelProvider,
                    override.modelId,
                  )
                : null);
            return selectConfiguredModel({
              override,
              overrideCredential,
              main,
              hostedProvider: deps.billing?.modelCreditsEnabled
                ? deps.env.defaultProvider
                : undefined,
              defaults: { settings, deployment },
            });
          },
        ),
      );
      // Connected models remain reachable by helpers during a targeted bot run.
      for (const preference of preferences)
        selected.push({
          provider: preference.credential.provider,
          id: preference.modelId ?? "",
          credential: {
            ...preference.credential,
            defaultModel: preference.modelId,
            thinkingLevel: preference.thinkingLevel,
          },
          thinkingLevel: null,
          optional: true,
        });
      // Every purpose's models, fallbacks included, can receive a run's content.
      const roleModels = await Promise.all(
        roleChoices.map(async (choice) => {
          if (direct && choice.role === "main") return null;
          const credential = choice.credentialId
            ? await findModelCredentialById(deps.prisma, actor, choice.credentialId)
            : await findModelCredential(deps.prisma, actor, choice.provider, choice.modelId);
          return credential
            ? {
                provider: choice.provider,
                id: choice.modelId,
                credential,
                thinkingLevel: null,
                optional: choice.role === "main" && choice.position > 0,
              }
            : null;
        }),
      );
      selected.push(...roleModels.filter((model) => model !== null));
      if (deps.env.teamChatJudgeProvider && deps.env.teamChatJudgeModel) {
        selected.push({
          provider: deps.env.teamChatJudgeProvider,
          id: deps.env.teamChatJudgeModel,
          credential: await findModelCredential(
            deps.prisma,
            actor,
            deps.env.teamChatJudgeProvider,
            deps.env.teamChatJudgeModel,
          ),
          thinkingLevel: null,
        });
      }
      const models = new Map<string, SelectedModel & { provider: string; optional?: boolean }>();
      for (const model of selected) {
        if (!model.provider) continue;
        const key = JSON.stringify([
          model.provider,
          model.id,
          model.credential?.secretId,
          model.connectionId,
        ]);
        const optional = Boolean(model.optional && (models.get(key)?.optional ?? true));
        models.set(key, { ...model, provider: model.provider, optional });
      }
      for (const model of models.values()) {
        add(
          await modelAiRecipient({ prisma: deps.prisma, secretStore: deps.secrets }, actor, model),
          model.optional,
        );
      }
    }
  }
  if (!org && uses.includes("voice") && !voices.some((voice) => voice.isDefault)) {
    const included = await includedVoice(deps, actor, query.settingsScope);
    if (included)
      for (const recipient of deploymentVoiceRecipients(included.deployment, included))
        add(recipient);
  }
  for (const voice of voices) {
    // A self-hosted server is disclosed by its own origin, like a custom model endpoint.
    const server = await voiceCredentialServer(deps, actor, voice.credential);
    add(
      aiRecipient({
        provider: voice.credential.provider,
        use: "voice",
        ...(server?.endpoint ? { baseUrl: server.endpoint } : {}),
      }),
    );
    if (server?.sttEndpoint) {
      add(
        aiRecipient({
          provider: voice.credential.provider,
          use: "voice",
          baseUrl: server.sttEndpoint,
        }),
      );
    }
  }
  if (memory)
    add(
      aiRecipient({
        provider: memory.provider,
        use: "memory",
        baseUrl: memory.settings.baseUrl,
      }),
    );
  // Each target agent's own connection and the deployment's, which takes over once that one
  // stops answering; without a target, every one any agent may use, so allowing what a
  // targeted check showed always finds it.
  const owner = { spaceId: actor.spaceId, userId: actor.userId };
  const cloudAgents =
    local || !uses.includes("model")
      ? []
      : botIds
        ? [
            ...(await Promise.all(
              botIds.map((botId) => cloudAgentForActor(deps, { ...owner, botIds: [botId] })),
            )),
            cloudAgentsEnabled(deps.cloudAgent, actor.spaceId) ? deps.cloudAgent : null,
          ]
        : await cloudAgentsForActor(deps, owner);
  for (const cloudAgent of cloudAgents) {
    if (!cloudAgent || cloudAgent.provider.describe().capabilities.offline) continue;
    add(
      aiRecipient({
        provider: cloudAgent.provider.describe().id,
        use: "model",
        baseUrl: cloudAgent.baseUrl,
      }),
    );
  }
  return {
    scope: consentScope(actor, undefined, org),
    version: AI_DISCLOSURE_VERSION,
    privacyUrl: deps.env.privacyPolicyUrl ?? AI_PRIVACY_URL,
    recipients: [...recipients.values()],
  };
}

function consentScope(actor: Subject, pageId?: string, org?: string) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        actor.userId,
        actor.spaceId,
        ...(pageId ? [pageId] : []),
        ...(org ? ["company", org] : []),
      ]),
    )
    .digest("hex");
}

export async function allowAiConsent(
  deps: RouterDeps,
  actor: Actor,
  input: {
    scope: string;
    version: string;
    keys: string[];
    settingsScope?: SettingsScope;
    pageId?: string;
  },
) {
  // Checked against the same settings copy the member reviewed.
  let company: AccountGrant | undefined;
  const current = await resolveConsent(
    deps,
    actor,
    {
      settingsScope: input.settingsScope,
      pageId: input.pageId,
    },
    undefined,
    (grant) => {
      company = grant;
    },
  );
  const known = new Set(current.recipients.map((recipient) => recipient.key));
  if (
    input.scope !== current.scope ||
    input.version !== current.version ||
    input.keys.some((key) => !known.has(key))
  ) {
    throw new ClientError("CONFLICT", "AI data sharing changed. Review it again.");
  }
  // Interactive rather than a batch: a batch cannot carry the request's database context.
  await deps.prisma.$transaction(async (tx) => {
    await tx.aiDataDecline.deleteMany({
      where: { userId: actor.userId, spaceId: actor.spaceId, recipientKey: { in: input.keys } },
    });
    for (const recipientKey of input.keys) {
      if (company && recipientKey === company.key) await syncCompanyGrant(tx, actor, company, true);
      else await recordGrant(tx, actor, recipientKey);
    }
  });
  return {
    ...current,
    recipients: current.recipients.map((recipient) =>
      input.keys.includes(recipient.key) ? { ...recipient, allowed: true } : recipient,
    ),
  };
}

/** "Not now" for recipients only helpers and backup models use, so they skip them here. */
export async function declineAiConsent(
  deps: RouterDeps,
  actor: Actor,
  input: {
    scope: string;
    version: string;
    keys: string[];
    botId?: string;
    groupId?: string;
    routineId?: string;
  },
) {
  const { botId, groupId, routineId } = input;
  const current = await aiConsentStatus(deps, actor, { botId, groupId, routineId });
  const optional = new Set(
    current.recipients.filter((recipient) => recipient.optional).map((recipient) => recipient.key),
  );
  if (
    input.scope !== current.scope ||
    input.version !== current.version ||
    input.keys.some((key) => !optional.has(key))
  ) {
    throw new ClientError("CONFLICT", "AI data sharing changed. Review it again.");
  }
  await deps.prisma.$transaction(async (tx) => {
    for (const recipientKey of input.keys)
      await tx.aiDataDecline.upsert({
        where: {
          userId_spaceId_recipientKey: {
            userId: actor.userId,
            spaceId: actor.spaceId,
            recipientKey,
          },
        },
        create: {
          userId: actor.userId,
          spaceId: actor.spaceId,
          recipientKey,
          version: current.version,
        },
        update: { version: current.version, declinedAt: new Date() },
      });
  });
  return { ok: true as const };
}
