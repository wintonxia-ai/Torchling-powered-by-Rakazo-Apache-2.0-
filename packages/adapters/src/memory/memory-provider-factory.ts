import { createHash } from "node:crypto";
import type {
  AdapterContext,
  DurableMemoryScope,
  SecretStore,
  SemanticMemoryProvider,
} from "@rakazo/adapter-kit";
import type { MemoryProviderDescriptor } from "@rakazo/contracts";
import { AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import { ClientError, settingsFieldProblem, visibleSettingsFields } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, isOwnerRole, policySql, runAsSystem } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { aiRecipient } from "../models/ai-consent.js";
import {
  isUnreadableAccountMemoryProvider,
  loadAccountMemoryProvider,
} from "./account-memory-provider.js";
import type { MemoryProviderDefinition } from "./memory-provider-descriptor.js";
import { knownMemoryProvider, memoryProviders } from "./memory-providers.js";

export { MemoryProviderPrivateEndpointRequiredError } from "../providers/memory/serenity/serenity-memory-provider.js";

export interface MemoryProviderConnectionInput {
  provider: string;
  settings: Record<string, string>;
  credentials: Record<string, string>;
  /** When false, providers must not probe endpoints that classify as private. */
  allowPrivateEndpoint?: boolean;
}

export interface PreparedMemoryProviderConnection {
  provider: string;
  settings: Record<string, string>;
  credentials: Record<string, string>;
}

export interface ConfiguredMemoryProvider {
  provider: SemanticMemoryProvider;
  defaultScope: DurableMemoryScope;
}

export interface MemoryProviderResolver {
  resolve(spaceId: string): Promise<ConfiguredMemoryProvider | null>;
}

function memoryProviderAdapter(provider: string): MemoryProviderDefinition {
  const adapter = knownMemoryProvider(provider);
  if (!adapter) throw new Error(`Unknown memory provider "${provider}".`);
  return adapter;
}

/** Every provider's settings form, in the order a Space picks from; the first is offered first. */
export function memoryProviderDescriptors(): MemoryProviderDescriptor[] {
  return Object.entries(memoryProviders).map(
    ([
      id,
      {
        settings: { displayName, fields },
      },
    ]) => ({
      id,
      displayName,
      fields,
    }),
  );
}

/** One line naming a saved connection, or nothing for a provider this build does not have. */
export function memoryProviderConnectionLabel(
  provider: string,
  settings: Record<string, string>,
): string | undefined {
  return knownMemoryProvider(provider)?.settings.connectionLabel(settings);
}

/**
 * Refuses settings the provider's form would not send. Settings no field names are left to the
 * provider, and so are secrets: only it knows whether a key is needed where it connects.
 */
export function assertMemoryProviderSettings(
  provider: string,
  settings: Record<string, string>,
): void {
  const { fields } = memoryProviderAdapter(provider).settings;
  for (const field of visibleSettingsFields(fields, settings)) {
    if (field.kind === "secret") continue;
    const problem = settingsFieldProblem(field, settings);
    if (!problem) continue;
    if (problem.message) throw new Error(problem.message);
    if (problem.rule === "required") throw new Error(`${field.key} is required`);
    if (problem.rule === "length") throw new Error(`${field.key} is the wrong length`);
    throw new Error(`${field.key} is not one of its choices`);
  }
}

/** The stored settings an edit carries over because no field of the form holds them. */
export function keptMemoryProviderSettings(
  provider: string,
  stored: Record<string, string>,
): Record<string, string> {
  const kept = memoryProviderAdapter(provider).settings.keptSettings ?? [];
  return Object.fromEntries(
    kept.flatMap((key) => (stored[key] === undefined ? [] : [[key, stored[key]]])),
  );
}

/** Adapters classify their settings; callers enforce the deployment trust boundary. */
export function memoryProviderRequiresPrivateEndpoint(
  provider: string,
  settings: Record<string, string>,
): boolean {
  return memoryProviderAdapter(provider).requiresPrivateEndpoint(settings);
}

/** Where a provider's stored credentials would be sent and what they could read there. */
export function memoryProviderCredentialTarget(
  provider: string,
  settings: Record<string, string>,
): string {
  return memoryProviderAdapter(provider).credentialTarget(settings);
}

/**
 * Run provider-specific trust classification (DNS, etc.) without credentialed probes.
 * Callers must authorize private endpoints through operator configuration before prepare/probe.
 */
export async function classifyMemoryProviderSettings(
  provider: string,
  settings: Record<string, string>,
): Promise<Record<string, string>> {
  const adapter = memoryProviderAdapter(provider);
  return adapter.classifySettings ? adapter.classifySettings(settings) : settings;
}

export async function prepareMemoryProviderConnection(
  input: MemoryProviderConnectionInput,
): Promise<PreparedMemoryProviderConnection> {
  const prepared = await memoryProviderAdapter(input.provider).prepare(
    input.settings,
    input.credentials,
    { allowPrivateEndpoint: input.allowPrivateEndpoint },
  );
  return { provider: input.provider, ...prepared };
}

export function createMemoryProvider(
  provider: string,
  settings: Record<string, string>,
  credentials: Record<string, string>,
  connectionVersion?: string,
): SemanticMemoryProvider {
  return memoryProviderAdapter(provider).create(settings, credentials, connectionVersion);
}

export function toStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function decodeCredentials(provider: string, plaintext: string): Record<string, string> {
  try {
    const credentials = toStringRecord(JSON.parse(plaintext));
    if (Object.keys(credentials).length > 0) return credentials;
  } catch {
    // Configurations created before the generic provider boundary stored the API key directly.
  }
  const legacyCredentials = memoryProviderAdapter(provider).decodeLegacyCredentials?.(plaintext);
  if (legacyCredentials) return legacyCredentials;
  throw new Error(`Stored credentials for memory provider "${provider}" are invalid.`);
}

/** Decrypts a Space's stored provider credentials. */
export async function loadMemoryProviderCredentials(
  secrets: Pick<SecretStore, "load">,
  provider: string,
  secret: { id: string; ciphertext: string },
): Promise<Record<string, string>> {
  return decodeCredentials(provider, await secrets.load(secret.ciphertext, secret.id));
}

/** How a Space's own connection reads, from its row. */
export function spaceMemoryConnection(
  config: {
    provider: string;
    settings: unknown;
    defaultMemoryScope: string;
    secret: { id: string; ciphertext: string };
  },
  secrets: Pick<SecretStore, "load">,
) {
  return {
    provider: config.provider,
    settings: toStringRecord(config.settings),
    defaultMemoryScope: (config.defaultMemoryScope === "shared" ? "shared" : "isolated") as
      | "isolated"
      | "shared",
    loadCredentials: () => loadMemoryProviderCredentials(secrets, config.provider, config.secret),
  };
}

type EffectiveMemoryClient = Pick<PrismaClient, "spaceMemoryConfig" | "spaceMember" | "secret">;

export interface EffectiveMemoryProvider {
  provider: string;
  settings: Record<string, string>;
  defaultMemoryScope: "isolated" | "shared";
  /** Changes when the stored connection does, so work bound to the old one stops. */
  connectionVersion: string;
  loadCredentials(): Promise<Record<string, string>>;
}

/**
 * The connection a Space's memory goes through: its own when it has one, else its owner's account
 * one. A shared Space keeps one provider for every member, the one its owner chose, as a Space's
 * own provider has always been the owner's to set.
 */
export async function findEffectiveMemoryProvider(
  prisma: EffectiveMemoryClient,
  secrets: Pick<SecretStore, "load">,
  spaceId: string,
): Promise<EffectiveMemoryProvider | null> {
  if (companyWorkspaceOrg()) return readOrgMemory(prisma, secrets, spaceId);
  const own = await prisma.spaceMemoryConfig.findUnique({
    where: { spaceId },
    include: { secret: true },
  });
  if (own) {
    return {
      ...spaceMemoryConnection(own, secrets),
      // Memory connection saves create a new secret ID when credentials change.
      connectionVersion: JSON.stringify([own.id, own.secretId, own.provider]),
    };
  }
  const owners = await prisma.spaceMember.findMany({
    where: { spaceId, role: { contains: "owner" } },
    orderBy: { createdAt: "asc" },
    select: { userId: true, role: true },
  });
  const ownerId = owners.find((member) => isOwnerRole(member.role))?.userId;
  if (!ownerId) return null;
  // A member's run reads the owner's record, which belongs to another user.
  const account = await runAsSystem("a Space's memory provider from its owner's account", () =>
    loadAccountMemoryProvider(prisma, secrets, ownerId),
  ).catch((error: unknown) => {
    // A record that opens but no longer reads as a connection counts as none, as Settings shows
    // it, so the owner can connect again. Any other failure is one to retry.
    if (!isUnreadableAccountMemoryProvider(error)) throw error;
    getLogger().warn("Account memory provider could not be read", {
      "error.message": error instanceof Error ? error.message : String(error),
    });
    return null;
  });
  if (!account) return null;
  const credentials = Object.entries(account.credentials).sort(([a], [b]) => a.localeCompare(b));
  return {
    provider: account.provider,
    settings: account.settings,
    defaultMemoryScope: account.defaultMemoryScope,
    // Every save seals a new record, so the version follows the credentials, not the record.
    connectionVersion: JSON.stringify([
      "account",
      ownerId,
      account.provider,
      createHash("sha256").update(JSON.stringify(credentials)).digest("hex"),
    ]),
    loadCredentials: async () => account.credentials,
  };
}

export class SpaceMemoryProviderResolver implements MemoryProviderResolver {
  constructor(
    private readonly prisma: EffectiveMemoryClient,
    private readonly secrets: SecretStore,
  ) {}

  async resolve(spaceId: string): Promise<ConfiguredMemoryProvider | null> {
    const config = await findEffectiveMemoryProvider(this.prisma, this.secrets, spaceId);
    if (!config) return null;
    const { settings } = config;
    if (memoryProviderRequiresPrivateEndpoint(config.provider, settings)) {
      // Saved configurations cannot bypass an operator's current network policy.
      if (process.env.MCP_ALLOW_PRIVATE_ENDPOINT !== "true") return null;
    }
    const adapter = memoryProviderAdapter(config.provider);
    try {
      await adapter.revalidate?.(settings);
    } catch {
      getLogger().warn("Semantic memory disabled: endpoint revalidation failed");
      return null;
    }
    const provider = createMemoryProvider(
      config.provider,
      settings,
      await config.loadCredentials(),
      config.connectionVersion,
    );
    const org = companyWorkspaceOrg();
    if (!org) return { provider, defaultScope: config.defaultMemoryScope };
    const recipient = aiRecipient({
      use: "memory",
      provider: config.provider,
      baseUrl: settings.baseUrl,
    });
    if (!recipient) return null;
    // Jobs run outside an HTTP request. Bind each outbound payload to the current
    // actor's grant and to the exact connection that was resolved before dispatch.
    const requireConsent = async (context: AdapterContext) => {
      const [row] =
        context.spaceId !== spaceId
          ? []
          : await runAsSystem(
              "Verify the active org memory recipient and this member's grant",
              () => policySql(this.prisma).$queryRaw<{ secret_id: string }[]>`
 SELECT p.secret_id FROM torchling_governance.org_memory_provider p
 JOIN public.spaces s ON s."organizationId"=p.org
 JOIN public.ai_data_consents c ON c."spaceId"=s.id
 JOIN public.member m ON m."organizationId"=p.org AND m."userId"=c."userId"
 JOIN public."user" u ON u.id=m."userId"
 WHERE p.org=${org} AND s.id=${spaceId} AND c."userId"=${context.userId}
 AND u."deactivatedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 AND c."recipientKey"=${recipient.key} AND c.version=${AI_DISCLOSURE_VERSION}`,
            );
      if (!row || config.connectionVersion !== JSON.stringify(["org", org, row.secret_id]))
        throw new ClientError("FORBIDDEN", "请先确认记忆服务的外部接收方", "AI_CONSENT_REQUIRED");
    };
    const guarded: SemanticMemoryProvider = {
      connectionIdentity: provider.connectionIdentity,
      describe: () => provider.describe(),
      recall: async (input, context) => {
        await requireConsent(context);
        return provider.recall(input, context);
      },
      save: async (input, context) => {
        await requireConsent(context);
        return provider.save(input, context);
      },
      reflect:
        provider.reflect &&
        (async (input, context) => {
          await requireConsent(context);
          return provider.reflect!(input, context);
        }),
      retainConversation:
        provider.retainConversation &&
        (async (input, context) => {
          await requireConsent(context);
          return provider.retainConversation!(input, context);
        }),
      // Revocation must not prevent cleanup of previously submitted data.
      purgeHistory: provider.purgeHistory.bind(provider),
      forget: provider.forget?.bind(provider),
      retainedConversationSettled: provider.retainedConversationSettled?.bind(provider),
    };
    return { provider: guarded, defaultScope: config.defaultMemoryScope };
  }
}

export async function readOrgMemory(
  prisma: object,
  secrets: Pick<SecretStore, "load">,
  spaceId: string,
) {
  const org = companyWorkspaceOrg();
  if (!org) return null;
  const [row] = await runAsSystem(
    "Resolve only a configured company space's organization memory",
    () => policySql(prisma).$queryRaw<
      {
        provider: string;
        settings: unknown;
        defaultMemoryScope: string;
        secretId: string;
        sealed: string;
        savedAt: Date;
      }[]
    >`
 SELECT p.provider,p.settings,p.default_scope AS "defaultMemoryScope",p.secret_id AS "secretId",p.sealed,p.updated_at AS "savedAt"
 FROM torchling_governance.org_memory_provider p JOIN public.spaces s ON s."organizationId"=p.org
 WHERE p.org=${org} AND s.id=${spaceId} AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL`,
  );
  if (!row) return null;
  return {
    ...spaceMemoryConnection(
      { ...row, secret: { id: row.secretId, ciphertext: row.sealed } },
      secrets,
    ),
    connectionVersion: JSON.stringify(["org", org, row.secretId]),
    secretId: row.secretId,
    savedAt: row.savedAt,
  };
}
