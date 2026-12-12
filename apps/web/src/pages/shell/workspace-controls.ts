import type { SettingsSection } from "./shell-overlay-url";

type SpaceAccess = {
  id: string;
  canRename?: boolean;
  personalVault?: boolean;
  privateBotChats?: boolean;
};

// The roster derives management rights from organization membership or project ownership.
export function workspaceControls(spaces: readonly SpaceAccess[], spaceId?: string | null) {
  const shared = spaces.find(space => space.privateBotChats);
  const governed = Boolean(shared) || import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1";
  const home = spaces.find(space => space.personalVault);
  const canManage = !governed || spaces.some(space => space.id === spaceId && space.canRename);
  const accountAdmin = !governed || shared?.canRename === true;
  function showsSection(id: SettingsSection) {
    if (id === "bot-debug") return import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" && Boolean(home);
    if (id === "enterprise-standards") {
      return import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" && shared?.canRename === true;
    }
    if (!governed) return true;
    if (id === "space" || id === "spaces") return false;
    if (id === "vault") return accountAdmin || Boolean(home);
    return accountAdmin || id === "general" || id === "updates";
  }
  return { governed, home, accountAdmin, canManage, showsSection };
}

export type WorkspaceControls = ReturnType<typeof workspaceControls>;
