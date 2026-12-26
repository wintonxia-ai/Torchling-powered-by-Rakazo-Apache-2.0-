import type { CompanionSkillSlotId } from "@rakazo/contracts/companion-bridge";
import type { ComponentType } from "react";

export const ALLOWED_COMPANION_SLOTS: ReadonlySet<string> = new Set(["visual-studio"]);

export type CompanionSurface = "pane" | "modal";

export type CompanionRendererProps = {
  skillSlotId: CompanionSkillSlotId;
  sessionId: string;
  scopeType: "bot_thread" | "managed_group";
  scopeId: string;
  spaceId: string;
  orgId: string;
  surface: CompanionSurface;
  onClose: () => void;
};

export type CompanionRendererModule = {
  default: ComponentType<CompanionRendererProps>;
};

export type CompanionRendererLoader = () => Promise<CompanionRendererModule>;

const loaders = new Map<CompanionSkillSlotId, CompanionRendererLoader>();

const DYNAMIC_SLOT = /:\/\/|iframe|javascript:|data:|https?:|www\./i;

export function isAllowedCompanionSlot(slotId: unknown): slotId is CompanionSkillSlotId {
  return (
    typeof slotId === "string" && ALLOWED_COMPANION_SLOTS.has(slotId) && !DYNAMIC_SLOT.test(slotId)
  );
}

export function assertAllowedCompanionSlot(slotId: unknown): CompanionSkillSlotId {
  if (!isAllowedCompanionSlot(slotId)) {
    throw new Error("Companion slot is not allowed");
  }
  return slotId;
}

function assertLoader(loader: unknown): asserts loader is CompanionRendererLoader {
  if (typeof loader !== "function") {
    throw new Error("Companion renderer must be a local loader");
  }
}

export function registerCompanionRenderer(
  slotId: "visual-studio",
  loader: CompanionRendererLoader,
): void {
  assertAllowedCompanionSlot(slotId);
  assertLoader(loader);
  loaders.set(slotId, loader);
}

export function unregisterCompanionRenderer(slotId: string): void {
  if (isAllowedCompanionSlot(slotId)) loaders.delete(slotId);
}

export function getCompanionRenderer(slotId: unknown): CompanionRendererLoader | null {
  if (!isAllowedCompanionSlot(slotId)) return null;
  return loaders.get(slotId) ?? null;
}

export function resetCompanionRegistry(): void {
  loaders.clear();
}
