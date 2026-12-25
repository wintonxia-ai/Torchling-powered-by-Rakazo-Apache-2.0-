import { verifyCommandEnvelope } from "../protocol/crypto.ts";
import { checkHardDenylist } from "../protocol/denylist.ts";
import type {
  ActPayload,
  ActStep,
  BlindFillPayload,
  LocalBrowserError,
  WsCommandFrame,
} from "../protocol/types.ts";
import { LOCAL_BROWSER_ERROR_CODES } from "../protocol/types.ts";
import type { SessionStore } from "./session-store.ts";

export const MAX_ENVELOPE_WINDOW_MS = 30_000;
export const MAX_CLOCK_SKEW_MS = 15_000;
export const NONCE_TTL_MS = 60_000;

export interface ActiveTabContext {
  tabId: number;
  tabUrl: string;
  tabActive: boolean;
  tabVisible: boolean;
}

export type GateValidationResult =
  | {
      ok: true;
      tabId: number;
      tabOrigin: string;
    }
  | {
      ok: false;
      error: LocalBrowserError;
    };

export type RedirectCheckResult =
  | { aborted: false }
  | {
      aborted: true;
      error: LocalBrowserError;
      newUrl: string;
    };

export function normalizeActSteps(payload: unknown): ActStep[] {
  if (!payload || typeof payload !== "object") {
    return [];
  }
  const obj = payload as Partial<ActPayload> & Partial<ActStep>;
  if (Array.isArray(obj.actions)) {
    return obj.actions;
  }
  if (typeof obj.kind === "string") {
    return [obj as ActStep];
  }
  return [];
}

/**
 * Five-boundary security gate + per-call signed envelope validator.
 */
export class SecurityGate {
  private readonly store: SessionStore;
  private readonly now: () => number;
  private readonly nonceCache = new Map<string, number>();

  constructor(store: SessionStore, now: () => number = () => Date.now()) {
    this.store = store;
    this.now = now;
  }

  private pruneNonces(currentMs: number): void {
    for (const [nonce, seenAt] of this.nonceCache.entries()) {
      if (currentMs - seenAt >= NONCE_TTL_MS) {
        this.nonceCache.delete(nonce);
      }
    }
  }

  clearNonces(): void {
    this.nonceCache.clear();
  }

  getNonceCount(): number {
    return this.nonceCache.size;
  }

  async validateCommand(
    frame: WsCommandFrame,
    tabContext: ActiveTabContext | null,
  ): Promise<GateValidationResult> {
    const envelope = frame?.envelope;
    if (!envelope || typeof envelope !== "object") {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
          message: "Missing command envelope",
        },
      };
    }

    // 1. Emergency stop / revoked session hard block
    if (this.store.isEmergencyStopped() || this.store.isSessionRevoked(envelope.sessionId)) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED,
          message: "Session has been revoked by emergency stop",
        },
      };
    }

    const activeSessionId = this.store.getSessionId();
    const keys = this.store.getKeys();
    if (!activeSessionId || !keys || envelope.sessionId !== activeSessionId) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
          message: "Command sessionId does not match active paired session",
        },
      };
    }

    // 2. Envelope expiration & clock skew check (<= 30s window, +/- 15s skew)
    const currentMs = this.now();
    const windowMs = envelope.expiresAt - envelope.issuedAt;
    if (
      !Number.isFinite(envelope.issuedAt) ||
      !Number.isFinite(envelope.expiresAt) ||
      windowMs <= 0 ||
      windowMs > MAX_ENVELOPE_WINDOW_MS ||
      currentMs > envelope.expiresAt ||
      envelope.issuedAt > currentMs + MAX_CLOCK_SKEW_MS ||
      currentMs - envelope.issuedAt > MAX_ENVELOPE_WINDOW_MS + MAX_CLOCK_SKEW_MS
    ) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_EXPIRED,
          message: "Command envelope expired or outside allowed time window",
        },
      };
    }

    // 3. Per-call HMAC-SHA256 & argsHash verification
    const signatureValid = await verifyCommandEnvelope(keys.kCmd, envelope, frame.payload);
    if (!signatureValid) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
          message: "Command envelope signature or argsHash verification failed",
        },
      };
    }

    // 4. 60s sliding nonce replay protection
    if (!envelope.nonce || typeof envelope.nonce !== "string") {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
          message: "Command envelope missing nonce",
        },
      };
    }
    this.pruneNonces(currentMs);
    if (this.nonceCache.has(envelope.nonce)) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.NONCE_REPLAY,
          message: "Command envelope nonce replay detected",
        },
      };
    }
    this.nonceCache.set(envelope.nonce, currentMs);

    // 5. Visible active tab & hard denylist check
    if (!tabContext?.tabActive || !tabContext.tabVisible) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
          message: "No active visible browser tab available for controlled access",
        },
      };
    }

    const tabDenyCheck = checkHardDenylist(tabContext.tabUrl);
    if (!tabDenyCheck.allowed) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
          message: tabDenyCheck.reason,
        },
      };
    }
    const tabOrigin = tabDenyCheck.origin;

    // 6. Action-specific pre-execution validation (denylist / blind-fill origin lock first)
    if (envelope.action === "local_browser_act") {
      const steps = normalizeActSteps(frame.payload);
      if (steps.length === 0 || steps.length > 12) {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
            message: "Act payload must contain between 1 and 12 steps",
          },
        };
      }
      for (const step of steps) {
        if (step.kind === "navigate") {
          if (typeof step.url !== "string" || !step.url.trim()) {
            return {
              ok: false,
              error: {
                code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
                message: "Navigate step missing target URL",
              },
            };
          }
          const navCheck = checkHardDenylist(step.url);
          if (!navCheck.allowed) {
            return {
              ok: false,
              error: {
                code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
                message: navCheck.reason,
              },
            };
          }
          if (!this.store.isOriginAllowed(navCheck.origin)) {
            return {
              ok: false,
              error: {
                code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
                message: `Navigation target origin ${navCheck.origin} is not in session whitelist`,
              },
            };
          }
        }
      }
    }

    if (envelope.action === "local_browser_blind_fill") {
      const bfPayload = frame.payload as Partial<BlindFillPayload> | null;
      if (!bfPayload || typeof bfPayload.expectedOrigin !== "string") {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH,
            message: "Blind fill payload missing expectedOrigin",
          },
        };
      }
      const expectedDenyCheck = checkHardDenylist(bfPayload.expectedOrigin);
      if (!expectedDenyCheck.allowed) {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
            message: expectedDenyCheck.reason,
          },
        };
      }
      if (expectedDenyCheck.origin !== tabOrigin) {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH,
            message: `Blind fill expectedOrigin (${expectedDenyCheck.origin}) does not match tab origin (${tabOrigin})`,
          },
        };
      }
      if (!this.store.isOriginAllowed(expectedDenyCheck.origin)) {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
            message: `Blind fill origin ${expectedDenyCheck.origin} is not in session whitelist`,
          },
        };
      }
    }

    // 7. Session whitelist & envelope origin binding check
    if (!this.store.isOriginAllowed(tabOrigin)) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
          message: `Origin ${tabOrigin} is not authorized for this session`,
        },
      };
    }

    if (envelope.origin === "*") {
      if (envelope.action !== "local_browser_snapshot") {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
            message: "Wildcard envelope origin is only permitted for read-only snapshot",
          },
        };
      }
    } else {
      const envOriginCheck = checkHardDenylist(envelope.origin);
      if (!envOriginCheck.allowed) {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
            message: envOriginCheck.reason,
          },
        };
      }
      if (!this.store.isOriginAllowed(envOriginCheck.origin)) {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
            message: `Envelope origin ${envOriginCheck.origin} is not authorized`,
          },
        };
      }
      if (envOriginCheck.origin !== tabOrigin) {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
            message: `Active tab origin (${tabOrigin}) does not match signed envelope origin (${envOriginCheck.origin})`,
          },
        };
      }
    }

    return {
      ok: true,
      tabId: tabContext.tabId,
      tabOrigin,
    };
  }

  /**
   * Evaluates tab navigation/redirect events on the controlled tab.
   * Immediately trips E_REDIRECT_ABORTED if redirected to a hard-denied domain,
   * another origin, or any non-whitelisted origin.
   */
  checkRedirect(tabId: number, newUrl: string): RedirectCheckResult {
    const controlledTabId = this.store.getControlledTabId();
    if (controlledTabId === null || tabId !== controlledTabId) {
      return { aborted: false };
    }

    const denyCheck = checkHardDenylist(newUrl);
    if (!denyCheck.allowed) {
      return {
        aborted: true,
        newUrl,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.REDIRECT_ABORTED,
          message: `Controlled tab redirected into hard denylist: ${denyCheck.reason}`,
        },
      };
    }

    const activeOrigin = this.store.getActiveOrigin();
    if (
      (activeOrigin && denyCheck.origin !== activeOrigin) ||
      !this.store.isOriginAllowed(denyCheck.origin)
    ) {
      return {
        aborted: true,
        newUrl,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.REDIRECT_ABORTED,
          message: `Controlled tab redirected cross-origin to ${denyCheck.origin}`,
        },
      };
    }

    return { aborted: false };
  }
}
