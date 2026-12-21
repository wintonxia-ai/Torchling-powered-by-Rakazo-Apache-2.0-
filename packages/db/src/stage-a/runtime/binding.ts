export type Binding = {
  botId: string;
  bindingId: string;
  deviceId: string;
  installationId: string;
  bindingRevision: string;
  accountRef: string;
  engines: readonly Engine[];
};
type Engine = { id: string; isDefault: boolean; available: boolean };
export function selectEngine(engines: readonly Engine[], requested?: string) {
  const defaults = engines.filter((x) => x.isDefault);
  if (defaults.length > 1 || new Set(engines.map((x) => x.id)).size !== engines.length)
    throw Error("ambiguous engines");
  const engine =
    requested === undefined
      ? engines.length === 1
        ? engines[0]
        : defaults[0]
      : engines.find((x) => x.id === requested);
  if (!engine?.available) throw Error("请选择可用的执行引擎");
  return engine.id;
}
type Pending = { workId: string; writer: "stopped" | "active" | "unknown"; lockReleased: boolean };
type Snapshot = { binding: Binding | null; revision: string; pending: Pending[] };
export type Change = {
  botId: string;
  revision: string;
  deviceId: string | null;
  requestId: string;
};
export interface T23Transaction {
  // Implement with the existing restricted owner. No direct grants to the application.
  lockAuthorizedBot(bot: string): Promise<Snapshot>;
  pairing(deviceId: string): Promise<Omit<Binding, "botId" | "bindingId" | "bindingRevision">>;
  prepare(change: Change, pending: string[]): Promise<string>;
  consumeConfirmation(change: Change, confirmationId: string, pending: string[]): Promise<void>;
  replaceAndAppendEvent(
    change: Change,
    profile: Awaited<ReturnType<T23Transaction["pairing"]>> | null,
    next: string,
  ): Promise<void>;
  invalidateTicketsAndDelayed(bot: string, revision: string): Promise<void>;
}
export async function changeBinding(tx: T23Transaction, change: Change, confirmation?: string) {
  const current = await tx.lockAuthorizedBot(change.botId);
  if (
    current.revision !== change.revision ||
    (current.binding && current.binding.bindingRevision !== current.revision)
  )
    throw Error("stale binding");
  const profile = change.deviceId === null ? null : await tx.pairing(change.deviceId);
  if (
    profile &&
    (profile.deviceId !== change.deviceId || profile.engines.filter((e) => e.isDefault).length > 1)
  )
    throw Error("invalid profile");
  const pending = current.pending.map((r) => r.workId).sort();
  if (!confirmation) return { pending, confirmation: await tx.prepare(change, pending) };
  if (current.pending.some((p) => p.writer !== "stopped" || !p.lockReleased))
    throw Error("writer not released");
  await tx.consumeConfirmation(change, confirmation, pending);
  const next = BigInt(current.revision) + 1n;
  if (next > 9007199254740991n) throw Error("revision exhausted");
  await tx.replaceAndAppendEvent(change, profile, String(next));
  await tx.invalidateTicketsAndDelayed(change.botId, current.revision);
  return { revision: String(next) };
}
type Path = "local" | "remote";
export interface RouteTransaction {
  lockWork(workId: string): Promise<{
    legacyClear: boolean;
    allProducersFenced: boolean;
    openAttempt: boolean;
    pin: Path | null;
    binding: Binding | null;
  }>;
  pin(workId: string, path: Path): Promise<void>;
}
export async function pinRoute(
  tx: RouteTransaction,
  workId: string,
  path: Path,
  expected?: Pick<
    Binding,
    "bindingId" | "bindingRevision" | "installationId" | "deviceId" | "accountRef" | "botId"
  >,
) {
  const row = await tx.lockWork(workId);
  if (
    row.legacyClear !== true ||
    row.allProducersFenced !== true ||
    row.openAttempt !== false ||
    (row.pin && path !== row.pin)
  )
    throw Error("route occupied");
  if (
    path === "local" &&
    (!row.binding ||
      !expected ||
      (
        [
          "bindingId",
          "bindingRevision",
          "installationId",
          "deviceId",
          "accountRef",
          "botId",
        ] as const
      ).some((k) => expected[k] !== row.binding?.[k]))
  )
    throw Error("stale dispatch");
  if (!row.pin) await tx.pin(workId, path);
}
