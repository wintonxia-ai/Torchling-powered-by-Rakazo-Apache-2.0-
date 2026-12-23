import { randomUUID } from "node:crypto";
import type { InventoryRejection } from "@rakazo/contracts/stage-a";
import { RuntimeIncompatibilitySchema } from "@rakazo/contracts/stage-a";
export type Disconnect = {
  reason:
    | InventoryRejection
    | "network"
    | "limited"
    | "unauthorized"
    | "device_revoked"
    | "protocol_incompatible"
    | "client_too_old"
    | "client_withdrawn"
    | "tls_error"
    | "duplicate"
    | "stopped";
  phase?: "dial" | "challenge" | "probe" | "ready" | "heartbeat";
  status?: number;
  retryAfterMs?: number;
  closeCode?: number;
};
export function rejection(status: number, reason?: string, retryAfter?: string): Disconnect {
  const incompatible = RuntimeIncompatibilitySchema.safeParse(reason);
  if (incompatible.success) return { status, reason: incompatible.data };
  if (reason === "device_revoked" || reason === "tls_error") return { status, reason };
  if (status === 401 || status === 403) return { status, reason: "unauthorized" };
  if (status === 409) return { status, reason: "duplicate" };
  if (status === 426 || status === 400 || (status >= 300 && status < 400))
    return { status, reason: "protocol_incompatible" };
  if (status === 429) {
    const delay =
      retryAfter && /^\d+$/.test(retryAfter)
        ? Number(retryAfter) * 1000
        : Date.parse(retryAfter ?? "") - Date.now();
    return {
      status,
      reason: "limited",
      retryAfterMs: Number.isNaN(delay) ? 0 : Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, delay)),
    };
  }
  return { status, reason: "network" };
}
export function closed(closeCode: number, reason?: string): Disconnect {
  const incompatible = RuntimeIncompatibilitySchema.safeParse(reason);
  return {
    closeCode,
    reason: incompatible.success
      ? incompatible.data
      : closeCode === 4403 || reason === "device_revoked"
        ? "device_revoked"
        : closeCode === 4401 || closeCode === 1008
          ? "unauthorized"
          : closeCode === 4409
            ? "duplicate"
            : closeCode === 1015 || reason === "tls_error"
              ? "tls_error"
              : closeCode === 4426 || closeCode === 1002
                ? "protocol_incompatible"
                : "network",
  };
}
export function tlsFailure(error: unknown): boolean {
  let entry = error;
  for (let i = 0; i < 5 && entry && typeof entry === "object"; i++) {
    const { code, cause } = entry as NodeJS.ErrnoException;
    if (
      code &&
      /CERT|SELF_SIGNED|ISSUER|TLS|SSL|LEAF_SIGNATURE|UNABLE_TO_VERIFY|CRL|UNABLE_TO_GET|DEPTH_ZERO/.test(
        code,
      )
    )
      return true;
    entry = cause;
  }
  return false;
}
export function backoff(attempt: number, random = Math.random) {
  const base = Math.min(30000, 1000 * 2 ** Math.min(5, attempt));
  return Math.min(30000, Math.round(base * (0.8 + random() * 0.4)));
}
type Link = { close(): void; online(): boolean };
export function reconnect<T extends Link>(
  firstId: string,
  dial: (
    connectionId: string,
    previous: string | undefined,
    onClose: (failure: Disconnect) => void,
    onReady: () => void,
  ) => T,
  notify: (state: "online" | "retrying" | "stopped", failure?: Disconnect, delay?: number) => void,
) {
  let current: T | undefined, timer: NodeJS.Timeout | undefined;
  let epoch = 0,
    attempt = 0,
    stopped = false,
    previous: string | undefined;
  function open(id: string) {
    if (stopped || current || timer) return;
    const generation = ++epoch;
    let onlineAt: number | undefined;
    function schedule(ms: number) {
      const chunk = Math.min(ms, 2147483647);
      timer = setTimeout(() => {
        timer = undefined;
        if (stopped) return;
        if (ms > chunk) schedule(ms - chunk);
        else open(randomUUID());
      }, chunk);
    }
    function lost(failure: Disconnect) {
      if (generation !== epoch || stopped) return;
      epoch++;
      current = undefined;
      if (failure.reason !== "network" && failure.reason !== "limited") {
        stopped = true;
        notify("stopped", failure);
        return;
      }
      // A brief successful upgrade must not reset the backoff during a flap.
      if (onlineAt !== undefined && Date.now() - onlineAt >= 45000) attempt = 0;
      const delay = Math.max(failure.retryAfterMs ?? 0, backoff(attempt++));
      schedule(delay);
      notify("retrying", failure, delay);
    }
    try {
      const candidate = dial(id, previous, lost, () => {
        if (generation !== epoch || stopped) return;
        previous = id;
        onlineAt = Date.now();
        notify("online");
      });
      if (generation === epoch) current = candidate;
      else candidate.close();
    } catch (e) {
      lost({ reason: tlsFailure(e) ? "tls_error" : "protocol_incompatible" });
    }
  }
  open(firstId);
  return {
    get current() {
      return current;
    },
    close() {
      if (stopped) return;
      stopped = true;
      epoch++;
      clearTimeout(timer);
      current?.close();
      current = undefined;
      notify("stopped", { reason: "stopped" });
    },
  };
}
