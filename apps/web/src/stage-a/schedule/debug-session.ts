import type { StatusFrame } from "@rakazo/contracts/stage-a/dto";
import { StatusFrameSchema } from "@rakazo/contracts/stage-a/dto";
import { useSyncExternalStore } from "react";

export const debugBase = "/api/v1/torchling/stage-a/debug";
const listeners = new Set<() => void>();
let lifetime = new AbortController();
let revoked = false;
let grantedBubble = false;
let generation = 0;
export function debugSignal() {
  return lifetime.signal;
}
function listen(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function useDebugAccess() {
  return useSyncExternalStore(
    listen,
    () => (revoked ? null : generation),
    () => null,
  );
}
function reset(closed: boolean) {
  const old = lifetime;
  revoked = closed;
  grantedBubble = false;
  generation++;
  lifetime = new AbortController();
  old.abort();
  for (const fn of listeners) fn();
}
// A4 supplies validated stream events. Late data frames never reopen a revoked view.
export function receiveDebugFrame(frame: StatusFrame) {
  const parsed = StatusFrameSchema.safeParse(frame);
  if (parsed.success && parsed.data.kind === "revoked" && parsed.data.domain === "debug")
    reset(true);
}
export function checkDebugResponse(response: Response, session: AbortSignal) {
  if (response.status === 403 && session === lifetime.signal) reset(true);
}
export function refreshDebugSession() {
  reset(false);
}
export class DebugLookupError extends Error {}
export async function getDebug(
  path: string,
  signal: AbortSignal,
  spaceId?: string,
): Promise<unknown> {
  if (revoked) throw Error("无调试权限");
  const session = lifetime.signal;
  const active = AbortSignal.any([signal, session, AbortSignal.timeout(15000)]);
  active.throwIfAborted();
  const res = await fetch(debugBase + path, {
    cache: "no-store",
    signal: active,
    credentials: "same-origin",
    headers: spaceId ? { "x-rakazo-space-id": spaceId } : undefined,
  });
  // The action lookup is a capability probe. Approved readers are never granted
  // bubble actions. A denial on a record read closes both views for this session.
  const probe = /^\/replies\/[^/]+\/action$/u.test(path);
  active.throwIfAborted();
  if (/^\/replies\/[^/]+\/turn$/u.test(path)) {
    if (res.status === 404) throw new DebugLookupError("未找到调试记录，请核对回复 ID 或运行 ID。");
    if (res.status === 403 && res.headers.get("X-Torchling-Debug-Denial") === "record")
      throw new DebugLookupError("当前账号无权查看这条调试记录。");
  }
  if (!probe || grantedBubble) checkDebugResponse(res, session);
  active.throwIfAborted();
  if (!res.ok) throw Error("无法读取获准的调试记录");
  const value: unknown = await res.json();
  active.throwIfAborted();
  if (
    probe &&
    value &&
    typeof value === "object" &&
    "action" in value &&
    value.action === "positionDebug"
  )
    grantedBubble = true;
  return value;
}
