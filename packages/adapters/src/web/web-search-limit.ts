import type { AdapterContext } from "@rakazo/adapter-kit";
import { getLogger } from "@rakazo/logging";

export const MAX_WEB_SEARCH_CALLS_PER_RUN = 5;
export const MAX_TRACKED_RUNS = 4096;
export const WEB_SEARCH_LIMIT_MESSAGE = "本轮联网搜索已达上限（5 次），请综合已有结果作答";

const countsByRun = new Map<string, number>();
const countsByContext = new WeakMap<AdapterContext, number>();

function currentCount(context: AdapterContext): number {
  if (context.runId) return countsByRun.get(context.runId) ?? 0;
  return countsByContext.get(context) ?? 0;
}

function evictOldestRunCount(): void {
  if (countsByRun.size < MAX_TRACKED_RUNS) return;
  const oldest = countsByRun.keys().next().value;
  if (oldest !== undefined) countsByRun.delete(oldest);
}

function setCount(context: AdapterContext, next: number): void {
  if (context.runId) {
    if (!countsByRun.has(context.runId)) evictOldestRunCount();
    countsByRun.set(context.runId, next);
    return;
  }
  countsByContext.set(context, next);
}

/** Consume one search slot for this run. Returns the Chinese limit message when already at 5. */
export function takeWebSearchSlot(context: AdapterContext): string | undefined {
  const used = currentCount(context);
  if (used >= MAX_WEB_SEARCH_CALLS_PER_RUN) return WEB_SEARCH_LIMIT_MESSAGE;
  setCount(context, used + 1);
  return undefined;
}

export function trackedWebSearchRunCount(): number {
  return countsByRun.size;
}

export function hasTrackedWebSearchRun(runId: string): boolean {
  return countsByRun.has(runId);
}

export function clearWebSearchSlot(runId: string): void {
  countsByRun.delete(runId);
}

export function resetWebSearchTracking(): void {
  countsByRun.clear();
}

export function auditWebTool(event: {
  runId: string;
  tool: "web_search" | "web_fetch";
  provider?: string;
  queryLength?: number;
  resultCount?: number;
  domain?: string;
}): void {
  getLogger().info("web.tool.audit", {
    "run.id": event.runId,
    "web.tool": event.tool,
    "web.provider": event.provider,
    "web.query_length": event.queryLength,
    "web.result_count": event.resultCount,
    "web.domain": event.domain,
  });
}

export function domainOf(url: string): string | undefined {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}
