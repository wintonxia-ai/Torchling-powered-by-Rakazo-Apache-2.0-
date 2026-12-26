export const MAX_TRACKED_RUNS = 4096;

const webTaintedRuns = new Set<string>();

export const WEB_TAINT_SOURCE = { source: "web" as const, tainted: true };

function evictOldestTaint(): void {
  if (webTaintedRuns.size < MAX_TRACKED_RUNS) return;
  const oldest = webTaintedRuns.values().next().value;
  if (oldest !== undefined) webTaintedRuns.delete(oldest);
}

/** Record that this run read the public web. Stage-A policy wiring belongs to the P0 pack. */
export function markWebTaint(runId: string | undefined): void {
  if (!runId) return;
  if (!webTaintedRuns.has(runId)) evictOldestTaint();
  webTaintedRuns.add(runId);
}

export function isWebTainted(runId: string | undefined): boolean {
  return Boolean(runId && webTaintedRuns.has(runId));
}

export function trackedWebTaintRunCount(): number {
  return webTaintedRuns.size;
}

export function clearWebTaint(runId: string): void {
  webTaintedRuns.delete(runId);
}

export function resetWebTaintTracking(): void {
  webTaintedRuns.clear();
}
