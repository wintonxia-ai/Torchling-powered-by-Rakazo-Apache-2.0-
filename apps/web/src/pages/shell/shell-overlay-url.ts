import type { CapabilitySection } from "../../components/capability-center/sections";
import {
  capabilitySections,
  isCapabilitySection,
} from "../../components/capability-center/sections";
import { torchlingV3 } from "../../lib/auth/sign-in-next";
import { carryPlanSelection } from "../../lib/billing/plan-selection";

const SETTINGS_SECTIONS = [
  "general",
  "organization",
  "spaces",
  "space",
  "models",
  "memory",
  "voice",
  "confirmations",
  "enterprise-standards",
  "bot-debug",
  "vault",
  "messaging",
  "wallet",
  "usage",
  "computer",
  "billing",
  "updates",
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** The shell overlay a URL opens; the URL is its only source of truth so links and reloads keep it. */
export type ShellOverlay =
  | { kind: "settings"; section: SettingsSection; spaceId: string | null; debugWindow?: true }
  | { kind: "collaboration" }
  | { kind: CapabilitySection; botId?: string; draftId?: string; createTemplate?: boolean }
  | { kind: "import" }
  | { kind: "mcp"; serverId?: string }
  | null;

const OVERLAY_KEYS = [
  "settings",
  "debugWindow",
  "space",
  ...capabilitySections.map((section) => section.key),
  "capability-bot",
  "workflow-draft",
  "role-template-new",
  "collaboration",
  "import",
  "mcp",
  "messaging",
] as const;

function isSettingsSection(value: string): value is SettingsSection {
  return (SETTINGS_SECTIONS as readonly string[]).includes(value);
}

export function readShellOverlay(params: URLSearchParams): ShellOverlay {
  const section = params.get("settings");
  if (section !== null) {
    return {
      kind: "settings",
      section: isSettingsSection(section) ? section : "general",
      spaceId: params.get("space") || null,
      ...(section === "bot-debug" && params.get("debugWindow") === "1"
        ? { debugWindow: true as const }
        : {}),
    };
  }
  if (params.has("collaboration") && import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1")
    return { kind: "collaboration" };
  for (const { key } of capabilitySections) {
    if (params.has(key)) {
      const botId = params.get("capability-bot");
      if (key === "role-library" && params.has("role-template-new"))
        return { kind: key, botId: botId || undefined, createTemplate: true };
      const draftId = params.get("workflow-draft");
      if (key === "workflows" && draftId && /^[a-f0-9-]{36}$/i.test(draftId))
        return { kind: key, draftId };
      return botId ? { kind: key, botId } : { kind: key };
    }
  }
  if (params.has("import")) return { kind: "import" };
  if (params.has("mcp")) {
    const serverId = params.get("mcp");
    return serverId ? { kind: "mcp", serverId } : { kind: "mcp" };
  }
  // Links from before Messaging moved into settings.
  if (params.has("messaging")) return { kind: "settings", section: "messaging", spaceId: null };
  return null;
}

/** `params` with only `overlay` open; every other param is kept. */
export function withShellOverlay(params: URLSearchParams, overlay: ShellOverlay): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of OVERLAY_KEYS) next.delete(key);
  if (overlay?.kind === "settings") {
    next.set("settings", overlay.section);
    if (overlay.section === "bot-debug" && overlay.debugWindow) next.set("debugWindow", "1");
    if (overlay.spaceId) next.set("space", overlay.spaceId);
  } else if (overlay?.kind === "mcp") {
    next.set("mcp", overlay.serverId ?? "");
  } else if (overlay) {
    next.set(overlay.kind, "");
    if (overlay.kind === "role-library" && overlay.createTemplate)
      next.set("role-template-new", "");
    if (overlay.kind === "workflows" && overlay.draftId)
      next.set("workflow-draft", overlay.draftId);
    if (isCapabilitySection(overlay.kind) && "botId" in overlay && overlay.botId)
      next.set("capability-bot", overlay.botId);
  }
  return next;
}

/** A `?search` string that writes flag params bare (`?integrations`, not `?integrations=`). */
export function searchString(params: URLSearchParams): string {
  const query = params.toString().replace(/=(?=&|$)/g, "");
  return query ? `?${query}` : "";
}

/** Only the overlay params, for redirects that change the route but should keep the overlay open. */
export function shellOverlaySearch(params: URLSearchParams): string {
  const next = withShellOverlay(new URLSearchParams(), readShellOverlay(params));
  // The plan choice opens above the shell from its own link, so it survives the redirect too.
  // A roster redirect picks a chat inside the already verified workspace.
  const spaceId = params.get("spaceId");
  if (torchlingV3 && spaceId) next.set("spaceId", spaceId);
  carryPlanSelection(params, next);
  return searchString(next);
}
