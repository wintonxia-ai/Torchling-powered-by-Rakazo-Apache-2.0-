/** Lightweight desktop IME input bridge for the chrome-less noVNC embed. */

export const UNICODE_KEYSYM_OFFSET: number;
export const XK_RETURN: number;
export const XK_TAB: number;
export const DESKTOP_IME_TOGGLE_MESSAGE: "torchling:desktop-ime-toggle";
export const DESKTOP_IME_STATE_MESSAGE: "torchling:desktop-ime-state";
export const DESKTOP_IME_COMMIT_MESSAGE: "torchling:desktop-ime-commit";
export const DESKTOP_IME_COMMIT_ACK_MESSAGE: "torchling:desktop-ime-commit-ack";

export function isTrustedImeOrigin(origin: unknown, expectedOrigin: unknown): boolean;
export function resolveTrustedImeOrigin(
  windowTarget: { location?: { origin?: unknown; href?: unknown } } | null | undefined,
  explicitOrigin?: unknown,
): string | null;

export function codePointToKeysym(
  codePoint: number,
  lookupKeysym?: (cp: number) => number | undefined,
): number | null;

export function encodeTextToKeysyms(
  text: string,
  options?: { lookupKeysym?: (cp: number) => number | undefined },
): Array<{ keysym: number; code: string | undefined }>;

export function sendUnicodeText(
  rfb: {
    viewOnly?: boolean;
    sendKey?: (keysym: number, code?: string, down?: boolean) => void;
    _rfbConnectionState?: string;
  },
  text: string,
  options?: { lookupKeysym?: (cp: number) => number | undefined },
): number;

export function isDesktopImeShortcut(
  event:
    | {
        altKey?: boolean;
        ctrlKey?: boolean;
        metaKey?: boolean;
        shiftKey?: boolean;
        code?: string;
        key?: string;
      }
    | null
    | undefined,
): boolean;

export function isDesktopImeTarget(target: unknown): boolean;

export function attachDesktopIme(
  rfb: {
    viewOnly?: boolean;
    sendKey?: (keysym: number, code?: string, down?: boolean) => void;
    focus?: () => void;
    _rfbConnectionState?: string;
  },
  options?: {
    mount?: HTMLElement | null;
    lookupKeysym?: (cp: number) => number | undefined;
    documentTarget?: Document;
    windowTarget?: Window;
    expectedOrigin?: string;
    showOverlay?: boolean;
  },
): () => void;
