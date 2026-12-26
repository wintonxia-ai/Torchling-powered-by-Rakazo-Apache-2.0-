import type {
  AdapterContext,
  SecretStore,
  WebProvider,
  WebSearchHit,
  WebSearchRequest,
} from "@rakazo/adapter-kit";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  companyWorkspaceOrg,
  currentDbContext,
  runAsSystem,
  runAsSystemInTransaction,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { enterpriseMediaPurpose } from "../models/enterprise-media-slots.js";
import { isInteractiveTransactionClient } from "../models/model-roles.js";
import { parseModelSecret } from "../models/model-secret.js";
import type { JsonWebSearch, WebSearchCallCredentials } from "./json-web-search.js";
import { webWithJsonSearch } from "./json-web-search.js";
import { resolveWebProviderKind } from "./web-provider-factory.js";

export const ENTERPRISE_WEB_SEARCH_UNAVAILABLE = "国内联网搜索暂时不可用，请稍后重试。";
export const ENTERPRISE_WEB_SEARCH_UNCONFIGURED =
  "当前企业未配置可用的国内联网搜索，请联系管理员。";

// Leave time for both domestic endpoints and the configured fallback in a 25s turn.
const SEARCH_TIMEOUT_MS = 8_000;
const SEARXNG_TIMEOUT_MS = 4_000;
const DOMESTIC_PROVIDERS = ["volcengine-ark", "dashscope"] as const;
const ALLOWED_ORG_ROLES = new Set(["owner", "admin", "member"]);

export type DomesticSearchFamily = (typeof DOMESTIC_PROVIDERS)[number];

export type EnterpriseDomesticSearchCredential = WebSearchCallCredentials & {
  family: DomesticSearchFamily;
  model: string;
};

export type EnterpriseWebSearchDeps = {
  prisma: PrismaClient;
  secretStore: Pick<SecretStore, "load">;
  context: AdapterContext;
  fetch?: typeof fetch;
  loadCredentials?: (
    deps: EnterpriseWebSearchDeps,
  ) => Promise<EnterpriseDomesticSearchCredential[]>;
  registerSecrets?: (values: string[]) => void;
};

type ConnectionRow = {
  id: string;
  organizationId: string;
  provider: string;
  modelId: string;
  ciphertext: string;
  secretId: string;
  enabled: boolean;
};

const LIGHT_MODEL = /flash|turbo|lite|plus|mini|air/i;

export function shouldUseEnterpriseDomesticSearch(
  base: WebProvider,
  source: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!companyWorkspaceOrg()) return false;
  if (resolveWebProviderKind(source) !== "keyless-http") return false;
  return base.describe().id === "keyless-http";
}

export async function webSearchProviderForRun(
  base: WebProvider,
  deps: EnterpriseWebSearchDeps,
): Promise<WebProvider> {
  if (!shouldUseEnterpriseDomesticSearch(base)) return base;
  return enterpriseDomesticWebProvider(base, deps);
}

export function enterpriseDomesticWebProvider(
  base: WebProvider,
  deps: EnterpriseWebSearchDeps,
): WebProvider {
  let lastProviderId = "keyless-http";
  return {
    describe: () => {
      const description = base.describe();
      return {
        ...description,
        id: lastProviderId,
        capabilities: {
          ...description.capabilities,
          keyless: lastProviderId === "searxng" || lastProviderId === "keyless-http",
        },
      };
    },
    fetch: base.fetch.bind(base),
    async search(request: WebSearchRequest, context: AdapterContext): Promise<WebSearchHit[]> {
      const credentials = await (deps.loadCredentials ?? loadEnterpriseDomesticSearchCredentials)(
        deps,
      );
      deps.registerSecrets?.(credentials.map((item) => item.apiKey).filter(Boolean));
      const byFamily = new Map(
        credentials.filter((item) => item.apiKey.trim()).map((item) => [item.family, item]),
      );
      const attempts: Array<{
        id: string;
        run: () => Promise<WebSearchHit[]>;
      }> = [];
      const ark = byFamily.get("volcengine-ark");
      if (ark) {
        attempts.push({
          id: "volcengine-ark",
          run: () =>
            jsonSearch(
              "volcengine-ark",
              base,
              async () => {
                const { arkSearch } = await import(
                  "../providers/web/volcengine-ark/volcengine-ark-web.js"
                );
                return (query, maxResults, jsonRequest) =>
                  arkSearch(query, maxResults, jsonRequest, ark);
              },
              request,
              context,
              deps.fetch,
            ),
        });
      }
      const dashscope = byFamily.get("dashscope");
      if (dashscope) {
        attempts.push({
          id: "dashscope",
          run: () =>
            jsonSearch(
              "dashscope",
              base,
              async () => {
                const { dashscopeSearch } = await import(
                  "../providers/web/dashscope/dashscope-web.js"
                );
                return (query, maxResults, jsonRequest) =>
                  dashscopeSearch(query, maxResults, jsonRequest, dashscope);
              },
              request,
              context,
              deps.fetch,
            ),
        });
      }
      if (process.env.WEB_SEARCH_URL?.trim()) {
        attempts.push({
          id: "searxng",
          run: () =>
            jsonSearch(
              "searxng",
              base,
              async () => (await import("../providers/web/searxng/searxng-web.js")).searxngSearch,
              request,
              context,
              deps.fetch,
            ),
        });
      }
      if (!attempts.length) {
        logSearchDiagnostic({
          candidateCount: 0,
          outcome: "error",
          hitCount: 0,
          status: "no_provider",
        });
        throw new Error(ENTERPRISE_WEB_SEARCH_UNCONFIGURED);
      }

      let lastError: unknown;
      let sawEmpty = false;
      let sawFailure = false;
      for (const attempt of attempts) {
        context.signal.throwIfAborted();
        request.signal?.throwIfAborted();
        try {
          const hits = await attempt.run();
          if (hits.length) {
            lastProviderId = attempt.id;
            logSearchDiagnostic({
              candidateCount: attempts.length,
              provider: attempt.id,
              httpStatus: 200,
              outcome: "ok",
              hitCount: hits.length,
            });
            return hits;
          }
          sawEmpty = true;
          lastProviderId = attempt.id;
          logSearchDiagnostic({
            candidateCount: attempts.length,
            provider: attempt.id,
            httpStatus: 200,
            outcome: "empty",
            hitCount: 0,
          });
        } catch (error) {
          context.signal.throwIfAborted();
          request.signal?.throwIfAborted();
          if (isQueryValidationError(error)) throw error;
          sawFailure = true;
          lastError = error;
          const classified = classifySearchFailure(error);
          logSearchDiagnostic({
            candidateCount: attempts.length,
            provider: attempt.id,
            httpStatus: classified.httpStatus,
            outcome: classified.outcome,
            hitCount: 0,
          });
        }
      }
      if (sawEmpty && !sawFailure) {
        logSearchDiagnostic({
          candidateCount: attempts.length,
          outcome: "empty",
          hitCount: 0,
          status: "zero_hits",
        });
        return [];
      }
      logSearchDiagnostic({
        candidateCount: attempts.length,
        outcome: classifySearchFailure(lastError).outcome,
        hitCount: 0,
        status: sawEmpty ? "partial_failure" : "all_failed",
      });
      throw sanitizedSearchError(lastError);
    },
  };
}

type SearchDiagnostic = {
  candidateCount: number;
  provider?: string;
  httpStatus?: number;
  outcome: "ok" | "empty" | "error" | "timeout" | "parse";
  hitCount: number;
  status?: "zero_hits" | "no_provider" | "all_failed" | "partial_failure";
};

function logSearchDiagnostic(event: SearchDiagnostic): void {
  getLogger().info("web.search.diagnostic", {
    candidateCount: event.candidateCount,
    ...(event.provider ? { provider: event.provider } : {}),
    ...(typeof event.httpStatus === "number" ? { httpStatus: event.httpStatus } : {}),
    outcome: event.outcome,
    hitCount: event.hitCount,
    ...(event.status ? { status: event.status } : {}),
  });
}

function classifySearchFailure(error: unknown): {
  outcome: "error" | "timeout" | "parse";
  httpStatus?: number;
} {
  const record =
    error && typeof error === "object" ? (error as Record<string, unknown>) : undefined;
  const httpStatus =
    typeof record?.httpStatus === "number"
      ? record.httpStatus
      : typeof record?.status === "number"
        ? record.status
        : undefined;
  const message = error instanceof Error ? error.message : "";
  const name = error instanceof Error ? error.name : "";
  if (
    name === "TimeoutError" ||
    name === "AbortError" ||
    /timed out|timeout|aborted/i.test(message)
  )
    return { outcome: "timeout", ...(httpStatus ? { httpStatus } : {}) };
  if (/Invalid web search response/i.test(message))
    return { outcome: "parse", ...(httpStatus ? { httpStatus } : {}) };
  const matched = /HTTP (\d{3})/.exec(message);
  return {
    outcome: "error",
    ...(httpStatus ? { httpStatus } : matched ? { httpStatus: Number(matched[1]) } : {}),
  };
}

async function jsonSearch(
  id: string,
  base: WebProvider,
  load: () => Promise<JsonWebSearch>,
  request: WebSearchRequest,
  context: AdapterContext,
  fetchImpl?: typeof fetch,
): Promise<WebSearchHit[]> {
  const provider = webWithJsonSearch({ id, keyless: id === "searxng" }, base, load, {
    fetch: fetchImpl,
    searchTimeoutMs: id === "searxng" ? SEARXNG_TIMEOUT_MS : SEARCH_TIMEOUT_MS,
  });
  return provider.search(request, context);
}

export async function loadEnterpriseDomesticSearchCredentials(
  deps: Pick<EnterpriseWebSearchDeps, "prisma" | "secretStore" | "context" | "registerSecrets">,
): Promise<EnterpriseDomesticSearchCredential[]> {
  const org = companyWorkspaceOrg()?.trim();
  if (!org) return [];
  const scope = {
    userId: deps.context.userId,
    spaceId: deps.context.spaceId,
    botId: deps.context.botId,
  };
  if (!actorMayReadOrganizationKeys(scope)) return [];

  const rows = await readAuthorizedDomesticConnections(deps.prisma, org, scope);
  const picked = new Map<DomesticSearchFamily, EnterpriseDomesticSearchCredential>();
  for (const row of rows) {
    if (row.organizationId !== org || !row.enabled) continue;
    const credential = await decryptDomesticCredential(deps.secretStore, row, deps.registerSecrets);
    if (!credential) continue;
    const current = picked.get(credential.family);
    if (!current || lighterModel(credential.model, current.model)) {
      picked.set(credential.family, credential);
    }
  }
  return DOMESTIC_PROVIDERS.flatMap((family) => {
    const credential = picked.get(family);
    return credential ? [credential] : [];
  });
}

function executeAsSystem<T>(
  prisma: PrismaClient,
  reason: string,
  fn: () => Promise<T>,
): Promise<T> {
  return isInteractiveTransactionClient(prisma)
    ? runAsSystemInTransaction(prisma, reason, fn)
    : runAsSystem(reason, fn);
}

async function readAuthorizedDomesticConnections(
  prisma: PrismaClient,
  org: string,
  scope: { userId: string; spaceId: string; botId?: string },
): Promise<ConnectionRow[]> {
  return executeAsSystem(
    prisma,
    "authorize and read enabled enterprise domestic search connections",
    async () => {
      const membershipSpaceId = await resolveMembershipSpaceId(prisma, org, scope);
      if (!membershipSpaceId) return [];
      if (!(await memberMayReadOrganizationKeys(prisma, org, scope.userId, membershipSpaceId)))
        return [];
      return listEnabledDomesticConnections(prisma, org);
    },
  );
}

function actorMayReadOrganizationKeys(scope: { userId: string; spaceId: string }): boolean {
  const actor = currentDbContext();
  return (
    actor?.kind === "tenant" && actor.userId === scope.userId && actor.spaceId === scope.spaceId
  );
}

async function resolveMembershipSpaceId(
  prisma: PrismaClient,
  org: string,
  scope: { userId: string; spaceId: string; botId?: string },
): Promise<string | null> {
  if (scope.botId) {
    const [access] = await prisma.$queryRaw<{ space: string | null }[]>`
      SELECT torchling_governance.bot_access_workspace(${org}, ${scope.userId}, ${scope.botId}, ${scope.spaceId}) AS space`;
    return access?.space ?? null;
  }
  const [visible] = await prisma.$queryRaw<{ space: string }[]>`
    SELECT w.id AS space
    FROM torchling_governance.visible_workspaces(${org}, ${scope.userId}) w
    JOIN public."user" u ON u.id = ${scope.userId} AND u."deactivatedAt" IS NULL
    WHERE w.id = ${scope.spaceId}`;
  return visible?.space ?? null;
}

async function memberMayReadOrganizationKeys(
  prisma: PrismaClient,
  org: string,
  userId: string,
  membershipSpaceId: string,
): Promise<boolean> {
  const member = await prisma.member.findUnique({
    where: { organizationId_userId: { organizationId: org, userId } },
    select: { role: true },
  });
  if (!member || !ALLOWED_ORG_ROLES.has(member.role)) return false;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { deactivatedAt: true },
  });
  if (!user || user.deactivatedAt !== null) return false;
  const spaceMember = await prisma.spaceMember.findFirst({
    where: {
      spaceId: membershipSpaceId,
      organizationId: org,
      userId,
      space: { pausedAt: null, deletingAt: null },
    },
    select: { id: true },
  });
  return Boolean(spaceMember);
}

async function listEnabledDomesticConnections(
  prisma: PrismaClient,
  org: string,
): Promise<ConnectionRow[]> {
  try {
    return await prisma.$queryRaw<ConnectionRow[]>`
      SELECT c.id, c."organizationId", c.provider, c."modelId", c.ciphertext, c."secretId", p.enabled
      FROM torchling_governance.enterprise_model_map p
      JOIN public.organization_model_connections c
        ON c.id = p.connection AND c."organizationId" = p.org AND p.model = c."modelId"
      WHERE p.org = ${org}
        AND c."organizationId" = ${org}
        AND p.enabled = true
        AND c."torchlingCredentialId" IS NULL
        AND c."torchlingMemberId" IS NULL
        AND c."secretId" <> ''
        AND c.ciphertext <> ''
        AND c.provider IN ('volcengine-ark', 'dashscope', ${OPENAI_COMPATIBLE_PROVIDER_ID})`;
  } catch {
    return [];
  }
}

function revealedApiKey(secret: ReturnType<typeof parseModelSecret>): string | undefined {
  if (secret.kind === "api_key") return secret.key.trim() || undefined;
  if (secret.kind === "openai_compatible") return secret.apiKey?.trim() || undefined;
  return;
}

async function decryptDomesticCredential(
  secretStore: Pick<SecretStore, "load">,
  row: ConnectionRow,
  registerSecrets?: (values: string[]) => void,
): Promise<EnterpriseDomesticSearchCredential | undefined> {
  try {
    const secret = parseModelSecret(await secretStore.load(row.ciphertext, row.secretId));
    const apiKey = revealedApiKey(secret);
    if (apiKey) registerSecrets?.([apiKey]);
    if (secret.kind === "oauth") return;
    if (secret.enterprise?.mediaKind) return;
    if (enterpriseMediaPurpose(row.provider, row.modelId)) return;
    if (!apiKey) return;
    const baseUrl = secret.kind === "openai_compatible" ? secret.baseUrl : undefined;
    const family = domesticFamily(row.provider, baseUrl);
    if (!family) return;
    const model = lightestModel(secret, row.provider, row.modelId);
    if (!model) return;
    if (enterpriseMediaPurpose(row.provider, model)) return;
    return { family, apiKey, model, ...(baseUrl ? { baseUrl } : {}) };
  } catch {
    return;
  }
}

function domesticFamily(
  provider: string,
  baseUrl: string | undefined,
): DomesticSearchFamily | undefined {
  if (provider === "volcengine-ark" || provider === "dashscope") return provider;
  if (provider !== OPENAI_COMPATIBLE_PROVIDER_ID || !baseUrl) return;
  const endpoint = URL.parse(baseUrl);
  if (endpoint?.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.port)
    return;
  const host = endpoint.hostname;
  if (
    host === "dashscope.aliyuncs.com" ||
    host.endsWith(".dashscope.aliyuncs.com") ||
    host.endsWith(".cn-beijing.maas.aliyuncs.com")
  )
    return "dashscope";
  if (host === "volces.com" || host.endsWith(".volces.com")) return "volcengine-ark";
  return;
}

function lightestModel(
  secret: ReturnType<typeof parseModelSecret>,
  provider: string,
  fallbackModelId: string,
): string | undefined {
  const enabled =
    secret.kind === "openai_compatible"
      ? secret.enabledModelIds?.filter((id) => id.trim())
      : undefined;
  const candidates = [...(enabled ?? []), fallbackModelId]
    .filter((id) => id.trim())
    .filter((id) => !enterpriseMediaPurpose(provider, id));
  if (!candidates.length) return fallbackModelId.trim() || undefined;
  return [...candidates].sort((left, right) => {
    const light = Number(LIGHT_MODEL.test(right)) - Number(LIGHT_MODEL.test(left));
    return light || left.localeCompare(right);
  })[0];
}

function lighterModel(candidate: string, current: string): boolean {
  const candidateLight = LIGHT_MODEL.test(candidate);
  const currentLight = LIGHT_MODEL.test(current);
  if (candidateLight !== currentLight) return candidateLight;
  return candidate.localeCompare(current) < 0;
}

function isQueryValidationError(error: unknown): boolean {
  return error instanceof Error && error.message === "query is required";
}

function sanitizedSearchError(error: unknown): Error {
  const message = error instanceof Error ? error.message : "";
  if (
    message === ENTERPRISE_WEB_SEARCH_UNAVAILABLE ||
    message === ENTERPRISE_WEB_SEARCH_UNCONFIGURED
  )
    return error instanceof Error ? error : new Error(ENTERPRISE_WEB_SEARCH_UNAVAILABLE);
  return new Error(ENTERPRISE_WEB_SEARCH_UNAVAILABLE);
}
