import { decryptBlindFillSecret, utf8Decode } from "../protocol/crypto.ts";
import { checkHardDenylist } from "../protocol/denylist.ts";
import type {
  ActPayload,
  ActResultData,
  BlindFillPayload,
  BlindFillResultData,
  ChromeApiLike,
  LocalBrowserError,
  SnapshotElement,
  SnapshotPayload,
  SnapshotResultData,
  SwToContentMessage,
} from "../protocol/types.ts";
import { LOCAL_BROWSER_ERROR_CODES } from "../protocol/types.ts";
import type { MinimalDocumentLike } from "./overlay.ts";
import { ControlOverlay } from "./overlay.ts";

export const MASKED_VALUE = "[MASKED]";

export const SENSITIVE_AUTOCOMPLETE_TOKENS: ReadonlySet<string> = new Set([
  "cc-number",
  "cc-csc",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
  "cc-name",
  "cc-given-name",
  "cc-family-name",
  "current-password",
  "new-password",
  "one-time-code",
]);

export const HIGH_RISK_KEYWORDS: readonly string[] = Object.freeze([
  "支付",
  "付款",
  "转账",
  "删除",
  "注销",
  "确认提交",
  "发布",
  "导出全部",
]);

const ALLOWED_USERNAME_INPUT_TYPES: ReadonlySet<string> = new Set([
  "text",
  "email",
  "tel",
  "search",
  "url",
]);

const INTERACTIVE_SELECTOR =
  'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="textbox"], [tabindex]';

export interface DomElementLike {
  tagName: string;
  type?: string;
  value?: string;
  placeholder?: string;
  disabled?: boolean;
  textContent: string | null;
  getAttribute(name: string): string | null;
  click?(): void;
  focus?(): void;
  dispatchEvent?(event: Event): boolean;
  closest?(selector: string): unknown;
}

export interface DomDocumentLike extends MinimalDocumentLike {
  title: string;
  querySelectorAll(selector: string): Iterable<DomElementLike>;
  getElementById?(id: string): DomElementLike | null;
}

export interface DomWindowLike {
  location: {
    origin: string;
    href: string;
    assign(url: string): void;
  };
  scrollBy?(options: { top: number; behavior?: string }): void;
  HTMLInputElement?: {
    prototype: object;
  };
  Event?: typeof Event;
}

export function isSensitiveInput(el: DomElementLike): boolean {
  const tag = el.tagName.toUpperCase();
  if (tag !== "INPUT" && tag !== "TEXTAREA") {
    return false;
  }
  const inputType = (el.getAttribute("type") ?? el.type ?? "text").trim().toLowerCase();
  if (inputType === "password") {
    return true;
  }
  const autocomplete = (el.getAttribute("autocomplete") ?? "").trim().toLowerCase();
  if (autocomplete) {
    const tokens = autocomplete.split(/\s+/);
    for (const token of tokens) {
      if (SENSITIVE_AUTOCOMPLETE_TOKENS.has(token)) {
        return true;
      }
    }
  }
  const combinedHints = [
    el.getAttribute("name") ?? "",
    el.getAttribute("id") ?? "",
    el.getAttribute("aria-label") ?? "",
  ]
    .join(" ")
    .toLowerCase();
  if (/\b(cvv|cvc|card.?number|credit.?card|passwd|password|otp)\b/i.test(combinedHints)) {
    return true;
  }
  return false;
}

function getElementLabel(el: DomElementLike): string {
  const ariaLabel = (el.getAttribute("aria-label") ?? "").trim();
  if (ariaLabel) {
    return ariaLabel.slice(0, 120);
  }
  const title = (el.getAttribute("title") ?? "").trim();
  if (title) {
    return title.slice(0, 120);
  }
  const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  if (text) {
    return text.slice(0, 120);
  }
  const placeholder = (el.getAttribute("placeholder") ?? el.placeholder ?? "").trim();
  if (placeholder) {
    return placeholder.slice(0, 120);
  }
  return (el.getAttribute("name") ?? el.getAttribute("id") ?? el.tagName.toLowerCase()).slice(
    0,
    120,
  );
}

function setNativeInputValue(win: DomWindowLike, el: DomElementLike, value: string): void {
  const proto = win.HTMLInputElement?.prototype;
  const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, "value") : undefined;
  if (descriptor?.set && el.tagName.toUpperCase() === "INPUT") {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
  const EventCtor = win.Event ?? globalThis.Event;
  if (typeof el.dispatchEvent === "function" && typeof EventCtor === "function") {
    el.dispatchEvent(new EventCtor("input", { bubbles: true }));
    el.dispatchEvent(new EventCtor("change", { bubbles: true }));
  }
}

export function isHighRiskText(text: string): boolean {
  const normalized = text.trim();
  if (!normalized) {
    return false;
  }
  return HIGH_RISK_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

/**
 * Captures a sanitized structured DOM snapshot of interactive elements.
 * Never reads cookies, web storage, IndexedDB, or caches.
 * Password and sensitive card/OTP fields are strictly replaced with "[MASKED]".
 */
export function captureSnapshot(
  doc: DomDocumentLike,
  win: DomWindowLike,
  refMap: Map<string, DomElementLike>,
  payload: SnapshotPayload = {},
): SnapshotResultData {
  refMap.clear();
  const maxElements = Math.min(Math.max(1, payload.maxElements ?? 120), 200);
  const query = typeof payload.query === "string" ? payload.query.trim().toLowerCase() : "";

  const elements: SnapshotElement[] = [];
  let refCounter = 0;

  for (const el of doc.querySelectorAll(INTERACTIVE_SELECTOR)) {
    if (el.getAttribute("data-torchling-host") === "1") {
      continue;
    }
    if (typeof el.closest === "function" && el.closest('[data-torchling-host="1"]')) {
      continue;
    }

    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role") ?? tag;
    const rawType = el.getAttribute("type") ?? el.type;
    const type = typeof rawType === "string" ? rawType.toLowerCase() : undefined;
    const label = getElementLabel(el);
    const placeholder = el.getAttribute("placeholder") ?? el.placeholder ?? undefined;
    const sensitive = isSensitiveInput(el);

    let value: string | undefined;
    if (tag === "input" || tag === "textarea" || tag === "select") {
      if (sensitive) {
        value = MASKED_VALUE;
      } else if (typeof el.value === "string") {
        value = el.value.slice(0, 200);
      }
    }

    const text =
      tag === "input" || tag === "textarea"
        ? undefined
        : (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || undefined;

    if (query) {
      const searchable = `${label} ${placeholder ?? ""} ${text ?? ""} ${role}`.toLowerCase();
      if (!searchable.includes(query)) {
        continue;
      }
    }

    refCounter += 1;
    const ref = `e${refCounter}`;
    refMap.set(ref, el);

    const item: SnapshotElement = {
      ref,
      tag,
      role,
      label,
    };
    if (type) {
      item.type = type;
    }
    if (placeholder) {
      item.placeholder = placeholder;
    }
    if (text) {
      item.text = text;
    }
    if (value !== undefined) {
      item.value = value;
    }
    if (el.disabled) {
      item.disabled = true;
    }

    elements.push(item);
    if (elements.length >= maxElements) {
      break;
    }
  }

  return {
    origin: win.location.origin,
    url: win.location.href,
    title: doc.title,
    elements,
  };
}

export function inspectActPayload(
  win: DomWindowLike,
  refMap: Map<string, DomElementLike>,
  expectedOrigin: string,
  payload: ActPayload,
):
  | {
      ok: true;
      isHighRisk: boolean;
      targetLabel: string;
      actionSummary: string;
    }
  | {
      ok: false;
      error: LocalBrowserError;
    } {
  if (win.location.origin !== expectedOrigin) {
    return {
      ok: false,
      error: {
        code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
        message: `Content script origin (${win.location.origin}) does not match expected (${expectedOrigin})`,
      },
    };
  }

  let isHighRisk = false;
  const labels: string[] = [];
  const kinds: string[] = [];

  for (const step of payload.actions) {
    kinds.push(step.kind);
    if (step.ref) {
      const el = refMap.get(step.ref);
      if (el) {
        const label = getElementLabel(el);
        if (label) {
          labels.push(label);
          if (isHighRiskText(label)) {
            isHighRisk = true;
          }
        }
      }
    }
  }

  return {
    ok: true,
    isHighRisk,
    targetLabel: labels.slice(0, 3).join(" / "),
    actionSummary: kinds.join(" -> "),
  };
}

export function executeAct(
  win: DomWindowLike,
  refMap: Map<string, DomElementLike>,
  expectedOrigin: string,
  payload: ActPayload,
  isAborted: () => boolean,
): { ok: true; data: ActResultData } | { ok: false; error: LocalBrowserError } {
  let completedSteps = 0;

  for (const step of payload.actions) {
    if (isAborted()) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED,
          message: "Act aborted by emergency stop or redirect fuse",
        },
      };
    }

    // Secondary origin check inside Content Script before every step (RT-04)
    if (win.location.origin !== expectedOrigin) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
          message: `Origin mismatch during act: current ${win.location.origin} != expected ${expectedOrigin}`,
        },
      };
    }

    if (step.kind === "scroll") {
      const amount = Math.min(Math.max(10, step.amount ?? 400), 4000);
      const delta = step.direction === "up" ? -amount : amount;
      win.scrollBy?.({ top: delta, behavior: "instant" });
      completedSteps += 1;
      continue;
    }

    if (step.kind === "navigate") {
      const targetUrl = step.url ?? "";
      const denyCheck = checkHardDenylist(targetUrl);
      if (!denyCheck.allowed) {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
            message: denyCheck.reason,
          },
        };
      }
      win.location.assign(targetUrl);
      completedSteps += 1;
      continue;
    }

    if (!step.ref) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
          message: `Act step ${step.kind} missing element ref`,
        },
      };
    }

    const el = refMap.get(step.ref);
    if (!el) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
          message: `Element ref ${step.ref} not found in current snapshot`,
        },
      };
    }

    if (step.kind === "click") {
      el.focus?.();
      el.click?.();
      completedSteps += 1;
    } else if (step.kind === "fill" || step.kind === "type") {
      el.focus?.();
      const text = step.text ?? "";
      const nextVal = step.kind === "type" ? `${el.value ?? ""}${text}` : text;
      setNativeInputValue(win, el, nextVal);
      completedSteps += 1;
    }
  }

  return {
    ok: true,
    data: {
      origin: win.location.origin,
      completedSteps,
      url: win.location.href,
    },
  };
}

/**
 * Executes end-to-end encrypted Vault blind fill.
 * Enforces origin lock AND input element type lock BEFORE decrypting ciphertext,
 * injects via native HTMLInputElement value setter, immediately wipes local
 * plaintext buffer, and returns strictly masked metadata (zero plaintext echo).
 */
export async function executeBlindFill(
  win: DomWindowLike,
  refMap: Map<string, DomElementLike>,
  params: {
    sessionId: string;
    callId: string;
    payload: BlindFillPayload;
    kFillRawBase64Url: string;
  },
): Promise<{ ok: true; data: BlindFillResultData } | { ok: false; error: LocalBrowserError }> {
  const { payload } = params;

  // 1. Origin Lock (before decrypting)
  if (win.location.origin !== payload.expectedOrigin) {
    return {
      ok: false,
      error: {
        code: LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH,
        message: `Blind fill origin mismatch: page ${win.location.origin} != expected ${payload.expectedOrigin}`,
      },
    };
  }

  // 2. Control Type Lock (before decrypting)
  const el = refMap.get(payload.ref);
  if (el?.tagName.toUpperCase() !== "INPUT") {
    return {
      ok: false,
      error: {
        code: LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH,
        message: `Blind fill target ${payload.ref} is not a valid <input> element`,
      },
    };
  }

  const inputType = (el.getAttribute("type") ?? el.type ?? "text").trim().toLowerCase();
  const isSecretPassword = payload.hidden === true || payload.fieldKind === "password";

  if (isSecretPassword) {
    if (inputType !== "password") {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH,
          message: `Secret blind fill refused on non-password input (type="${inputType}")`,
        },
      };
    }
  } else if (!ALLOWED_USERNAME_INPUT_TYPES.has(inputType)) {
    return {
      ok: false,
      error: {
        code: LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH,
        message: `Username blind fill refused on unsupported input type="${inputType}"`,
      },
    };
  }

  // 3. Decrypt AES-256-GCM with strict AAD binding and inject immediately
  let plainBytes: Uint8Array<ArrayBuffer> | null = null;
  let plainText: string | null = null;
  try {
    plainBytes = await decryptBlindFillSecret(
      params.kFillRawBase64Url,
      {
        ciphertext: payload.ciphertext,
        iv: payload.iv,
        tag: payload.tag,
      },
      {
        sessionId: params.sessionId,
        callId: params.callId,
        expectedOrigin: payload.expectedOrigin,
        ref: payload.ref,
      },
    );
    plainText = utf8Decode(plainBytes);
    el.focus?.();
    setNativeInputValue(win, el, plainText);
  } catch {
    return {
      ok: false,
      error: {
        code: LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH,
        message: "Blind fill AES-GCM decryption or AAD verification failed",
      },
    };
  } finally {
    if (plainBytes) {
      plainBytes.fill(0);
    }
    plainText = null;
  }

  return {
    ok: true,
    data: {
      ok: true,
      filled: true,
      ref: payload.ref,
      maskedPreview: "••••••",
    },
  };
}

export class ContentScriptController {
  private readonly doc: DomDocumentLike;
  private readonly win: DomWindowLike;
  private readonly refMap = new Map<string, DomElementLike>();
  private readonly overlay: ControlOverlay;
  private aborted = false;

  constructor(
    doc: DomDocumentLike,
    win: DomWindowLike,
    callbacks: { onEmergencyStop: () => void; onPauseControl: () => void },
  ) {
    this.doc = doc;
    this.win = win;
    this.overlay = new ControlOverlay(doc, {
      onEmergencyStop: () => {
        this.aborted = true;
        this.overlay.unmount();
        callbacks.onEmergencyStop();
      },
      onPauseControl: () => {
        this.aborted = true;
        this.overlay.unmount();
        callbacks.onPauseControl();
      },
    });
  }

  getOverlay(): ControlOverlay {
    return this.overlay;
  }

  getRefMap(): Map<string, DomElementLike> {
    return this.refMap;
  }

  async handleMessage(msg: SwToContentMessage): Promise<unknown> {
    switch (msg.type) {
      case "TORCHLING_SHOW_OVERLAY":
        this.aborted = false;
        this.overlay.mount(msg.origin);
        return { ok: true };

      case "TORCHLING_ABORT_NOW":
        this.aborted = true;
        this.overlay.unmount();
        return { ok: true };

      case "TORCHLING_SNAPSHOT": {
        if (this.win.location.origin !== msg.expectedOrigin) {
          return {
            ok: false,
            error: {
              code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
              message: `Snapshot origin mismatch: ${this.win.location.origin} != ${msg.expectedOrigin}`,
            },
          };
        }
        const data = captureSnapshot(this.doc, this.win, this.refMap, msg.payload);
        return { ok: true, data };
      }

      case "TORCHLING_INSPECT_ACT":
        return inspectActPayload(this.win, this.refMap, msg.expectedOrigin, msg.payload);

      case "TORCHLING_CONFIRM_WRITE":
        return this.overlay.requestWriteConfirmation({
          origin: msg.origin,
          actionSummary: msg.actionSummary,
          targetLabel: msg.targetLabel,
          isHighRisk: msg.isHighRisk,
          timeoutMs: msg.timeoutMs,
        });

      case "TORCHLING_ACT":
        return executeAct(
          this.win,
          this.refMap,
          msg.expectedOrigin,
          msg.payload,
          () => this.aborted,
        );

      case "TORCHLING_BLIND_FILL":
        return executeBlindFill(this.win, this.refMap, {
          sessionId: msg.sessionId,
          callId: msg.callId,
          payload: msg.payload,
          kFillRawBase64Url: msg.kFillRawBase64Url,
        });
    }
  }
}

// Auto-bootstrap when injected into a real Chrome page tab.
const maybeChrome = (globalThis as unknown as { chrome?: ChromeApiLike }).chrome;
if (
  typeof document !== "undefined" &&
  typeof window !== "undefined" &&
  maybeChrome?.runtime?.onMessage
) {
  const controller = new ContentScriptController(
    document as unknown as DomDocumentLike,
    window as unknown as DomWindowLike,
    {
      onEmergencyStop: () => {
        void maybeChrome.runtime.sendMessage({ type: "CONTENT_EMERGENCY_STOP" });
      },
      onPauseControl: () => {
        void maybeChrome.runtime.sendMessage({ type: "CONTENT_PAUSE_CONTROL" });
      },
    },
  );

  maybeChrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const msg = message as SwToContentMessage | null;
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") {
      return undefined;
    }
    if (!msg.type.startsWith("TORCHLING_")) {
      return undefined;
    }
    void controller
      .handleMessage(msg)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
            message: err instanceof Error ? err.message : "Content script error",
          },
        });
      });
    return true;
  });
}
