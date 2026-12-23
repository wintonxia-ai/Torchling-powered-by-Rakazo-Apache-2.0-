// Kept outside React so the employee and customer entry chunks are protected too.
const RELOAD_KEY = "rk:preload-recovery";
const STATE_KEY = "rk:preload-recovery-state";
const COOLDOWN = 30_000;
type Snapshot = Record<string, unknown>;
let installed: Window | undefined;
let reloading = false;
let card: HTMLElement | undefined;
let fallback: number | undefined;
let snapshot: (() => Snapshot) | undefined;
let holdsWork: (() => boolean) | undefined;
let edited = new WeakSet<Element>();

// Only the read-only peer panel opts in. Never copy a form, URL or exception into storage.
function readOnly(value: unknown): Snapshot {
  if (!value || typeof value !== "object" || !("peerConversation" in value)) return {};
  const peer = value.peerConversation;
  if (
    !peer ||
    typeof peer !== "object" ||
    !("peerBotId" in peer) ||
    !("peerBotName" in peer) ||
    typeof peer.peerBotId !== "string" ||
    typeof peer.peerBotName !== "string"
  )
    return {};
  return { peerConversation: { peerBotId: peer.peerBotId, peerBotName: peer.peerBotName } };
}

export function connectPreloadSnapshot(current: () => Snapshot, pending?: () => boolean): Snapshot {
  holdsWork = pending;
  snapshot = current;
  try {
    const storage = installed?.sessionStorage;
    const data = storage?.getItem(STATE_KEY);
    if (!data) return {};
    storage?.removeItem(STATE_KEY);
    return readOnly(JSON.parse(data));
  } catch {
    return {};
  }
}

function unsaved(doc: Document) {
  if (holdsWork?.() || doc.querySelector('[data-dirty="true"], [data-unsaved="true"]')) return true;
  for (const el of doc.querySelectorAll(
    "input, textarea, select, [contenteditable=true], [contenteditable='']",
  )) {
    if (el instanceof HTMLInputElement) {
      if (el.type === "hidden" || el.readOnly || el.disabled) continue;
      if (el.type === "checkbox" || el.type === "radio") {
        if (el.checked !== el.defaultChecked || edited.has(el)) return true;
      } else if (el.value !== el.defaultValue || edited.has(el)) return true;
    } else if (el instanceof HTMLTextAreaElement) {
      if (el.value !== el.defaultValue || edited.has(el)) return true;
    } else if (
      edited.has(el) ||
      (el instanceof HTMLSelectElement &&
        [...el.options].some((option) => option.defaultSelected && !option.selected)) ||
      (el instanceof HTMLElement && el.isContentEditable && el.textContent)
    )
      return true;
  }
  return false;
}

function mark(target: Window, manual: boolean) {
  try {
    const storage = target.sessionStorage;
    const now = Date.now();
    const stamp = storage.getItem(RELOAD_KEY);
    const previous = Number(stamp);
    if (!manual && (!Number.isFinite(previous) || (stamp !== null && now - previous <= COOLDOWN)))
      return false;
    storage.setItem(RELOAD_KEY, String(now));
    if (storage.getItem(RELOAD_KEY) !== String(now)) return false;
    try {
      storage.setItem(STATE_KEY, JSON.stringify(readOnly(snapshot?.())));
    } catch {
      // The snapshot is optional. A persisted cooldown is sufficient.
    }
    return true;
  } catch {
    return false;
  }
}

function promptRefresh(target: Window) {
  if (card?.isConnected) return;
  const doc = target.document;
  card = doc.createElement("section");
  card.setAttribute("role", "alert");
  card.dataset.preloadRecovery = "";
  card.className =
    "fixed left-1/2 top-1/2 w-80 max-w-[90vw] -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-card p-6 text-card-foreground shadow-lg";
  card.style.zIndex = "2147483647";
  const title = doc.createElement("h2");
  title.className = "text-body font-semibold";
  title.textContent = "系统已更新，请点击刷新";
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "mt-4 rounded-lg bg-primary px-4 py-2 text-body text-primary-foreground";
  button.textContent = "刷新";
  button.addEventListener("click", () => {
    if (reloading || button.disabled) return;
    button.disabled = true;
    mark(target, true);
    reload(target);
  });
  card.append(title, button);
  doc.body.append(card);
  button.focus();
}

function reload(target: Window) {
  reloading = true;
  const stalled = () => {
    reloading = false;
    promptRefresh(target);
    const button = card?.querySelector("button");
    if (button) button.disabled = false;
  };
  fallback = target.setTimeout(stalled, 2500);
  try {
    target.location.reload();
  } catch {
    target.clearTimeout(fallback);
    stalled();
  }
}

export function recoveringByReload() {
  return reloading;
}

export function recoveryReload() {
  if (
    !installed ||
    reloading ||
    card ||
    !installed.navigator.onLine ||
    unsaved(installed.document) ||
    !mark(installed, false)
  )
    return false;
  reload(installed);
  return true;
}

function recover() {
  if (!installed) return false;
  if (!reloading && !recoveryReload()) promptRefresh(installed);
  return true;
}

export function recoverChunkError(error: unknown) {
  if (!(error instanceof Error)) return false;
  return (
    /^(?:Failed to fetch dynamically imported module\b|error loading dynamically imported module\b|Importing a module script failed\b|Loading (?:CSS )?chunk [\w.-]+ failed\b|Unable to preload CSS for\b)/i.test(
      error.message,
    ) && recover()
  );
}

export function installPreloadGuard(target: Window = window) {
  if (installed) return () => {};
  installed = target;
  const onEdit = (event: Event) => {
    if (event.target instanceof Element) edited.add(event.target);
  };
  const onPreload = (event: Event) => {
    // Vite also reports module evaluation errors. Let unrelated errors propagate.
    if ("payload" in event && event.payload instanceof Error) {
      recoverChunkError(event.payload);
    } else recover();
    // Do not cancel Vite's rejection: its helper would resolve to undefined.
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    if (recoverChunkError(event.reason)) event.preventDefault();
  };
  const onError = (event: ErrorEvent) => {
    if (recoverChunkError(event.error)) event.preventDefault();
  };
  target.addEventListener("input", onEdit, true);
  target.addEventListener("change", onEdit, true);
  target.addEventListener("vite:preloadError", onPreload);
  target.addEventListener("unhandledrejection", onRejection);
  target.addEventListener("error", onError);
  return () => {
    target.removeEventListener("input", onEdit, true);
    target.removeEventListener("change", onEdit, true);
    target.removeEventListener("vite:preloadError", onPreload);
    target.removeEventListener("unhandledrejection", onRejection);
    target.removeEventListener("error", onError);
    target.clearTimeout(fallback);
    installed = undefined;
    snapshot = undefined;
    holdsWork = undefined;
    card?.remove();
    card = undefined;
    edited = new WeakSet();
    reloading = false;
  };
}
