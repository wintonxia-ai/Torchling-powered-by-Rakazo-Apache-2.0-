import type { SettingsSection } from "./shell-overlay-url";

type SpaceAccess = {
  id: string;
  canRename?: boolean;
  personalVault?: boolean;
  privateBotChats?: boolean;
};

// The roster derives management rights from organization membership or project ownership.
export function workspaceControls(spaces: readonly SpaceAccess[], spaceId?: string | null) {
  const shared = spaces.find((space) => space.privateBotChats);
  const governed =
    Boolean(shared) ||
    import.meta.env.VITE_TORCHLING_V3 === "1" ||
    import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1";
  const home = spaces.find((space) => space.personalVault);
  const canManage = !governed || spaces.some((space) => space.id === spaceId && space.canRename);
  const accountAdmin = !governed || shared?.canRename === true;
  function showsSection(id: SettingsSection) {
    if (id === "usage" || id === "voice" || id === "memory") return true;
    if (id === "bot-debug") return import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1";
    if (id === "enterprise-standards") {
      return (
        import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" && shared?.canRename === true
      );
    }
    if (!governed) return true;
    if (id === "space" || id === "spaces") return false;
    if (id === "vault") return accountAdmin || Boolean(home);
    return accountAdmin || id === "general" || id === "updates";
  }
  // A company roster is a directory, even when no public Bot is visible.
  const canStartOnboarding = canManage && !governed;
  return { governed, home, accountAdmin, canManage, showsSection, canStartOnboarding };
}

export type WorkspaceControls = ReturnType<typeof workspaceControls>;
