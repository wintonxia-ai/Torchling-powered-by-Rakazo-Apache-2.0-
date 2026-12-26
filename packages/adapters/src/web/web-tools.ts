import type {
  AdapterContext,
  SecretStore,
  WebFetchProvider,
  WebProvider,
  WebSearchProvider,
} from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { imageToolResult } from "../media/tool-result-image.js";
import { webSearchProviderForRun } from "./enterprise-web-search.js";
import { clampMaxChars, clampMaxResults, clampOffset } from "./web-limits.js";
import {
  auditWebTool,
  domainOf,
  resetWebSearchTracking,
  takeWebSearchSlot,
  WEB_SEARCH_LIMIT_MESSAGE,
} from "./web-search-limit.js";
import { markWebTaint } from "./web-taint.js";

export { resetWebSearchTracking, WEB_SEARCH_LIMIT_MESSAGE };

function webAuditRunId(context: AdapterContext): string {
  return context.runId ?? context.operationId;
}

export async function webSearchFromTool(
  search: WebSearchProvider,
  context: AdapterContext,
  args: Record<string, unknown>,
) {
  const query = String(args.query ?? "").trim();
  if (!query) return { error: "query is required" };
  const blocked = takeWebSearchSlot(context);
  if (blocked) return { error: blocked };
  try {
    const results = await search.search(
      {
        query,
        maxResults: clampMaxResults(args.maxResults),
        signal: context.signal,
      },
      context,
    );
    markWebTaint(webAuditRunId(context));
    auditWebTool({
      runId: webAuditRunId(context),
      tool: "web_search",
      provider: search.describe().id,
      queryLength: query.length,
      resultCount: results.length,
    });
    return { results };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** Run organization search for the current tenant caller, including public service bots. */
export async function authorizedWebSearchFromTool(
  base: WebProvider,
  deps: {
    prisma: PrismaClient;
    secretStore: Pick<SecretStore, "load">;
    registerSecrets?: (values: string[]) => void;
  },
  context: AdapterContext,
  args: Record<string, unknown>,
) {
  const search = await webSearchProviderForRun(base, {
    prisma: deps.prisma,
    secretStore: deps.secretStore,
    context,
    registerSecrets: deps.registerSecrets,
  });
  return webSearchFromTool(search, context, args);
}

/** A picture comes back as image input when the run's model can see, and as a short note when not. */
export async function webFetchFromTool(
  fetchProvider: WebFetchProvider,
  context: AdapterContext,
  args: Record<string, unknown>,
  modelSeesImages = false,
) {
  const url = String(args.url ?? "").trim();
  if (!url) return { error: "url is required" };
  try {
    const result = await fetchProvider.fetch(
      {
        url,
        maxChars: clampMaxChars(args.maxChars),
        offset: clampOffset(args.offset),
        signal: context.signal,
      },
      context,
    );
    markWebTaint(webAuditRunId(context));
    auditWebTool({
      runId: webAuditRunId(context),
      tool: "web_fetch",
      provider: fetchProvider.describe().id,
      domain: domainOf(result.url ?? url),
    });
    if (result.image)
      return await imageToolResult(result.image, { url: result.url }, modelSeesImages);
    return result;
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
