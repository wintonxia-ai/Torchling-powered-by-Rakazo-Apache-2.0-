// Keep result order stable for the capabilities digest. Wait for both workers
// to release their processes before another connection starts a scan.
export async function probeEngines<T, R>(
  entries: T[],
  probe: (item: T) => Promise<R>,
  signal?: AbortSignal,
) {
  const rows: R[] = [];
  let next = 0;
  async function worker() {
    while (next < entries.length) {
      signal?.throwIfAborted();
      const index = next++;
      rows[index] = await probe(entries[index]!);
    }
  }
  const settled = await Promise.allSettled([worker(), worker()]);
  signal?.throwIfAborted();
  for (const result of settled) if (result.status === "rejected") throw result.reason;
  return rows;
}
