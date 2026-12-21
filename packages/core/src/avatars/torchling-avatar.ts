import { resolvePersonaColorDef, shippedHash } from "./bot-avatar-colors.js";
import type { LogoAvatarActivity } from "./logo-avatar-activity.js";
import portraits from "./torchling-portraits.json" with { type: "json" };

// Artwork and colours from Torchling Avatar Assets V1.0. A portrait is an appearance choice.
export const TORCHLING_AVATAR_ROLES = [
  { id: "secretary", name: "秘书", color: "#8A5CFF", legacy: ["violet", "white"] },
  { id: "design", name: "设计", color: "#F04DA6", legacy: ["magenta", "red"] },
  { id: "engineering", name: "工程", color: "#00AFA0", legacy: ["cyan"] },
  { id: "research", name: "研究", color: "#287FE8", legacy: ["blue", "gray"] },
  { id: "planning", name: "策划", color: "#79B82A", legacy: ["green"] },
  { id: "support", name: "支持", color: "#F28A18", legacy: ["orange", "yellow", "brown"] },
] as const;

export function torchlingAvatarRole(value: string, identity = "") {
  const saved = resolvePersonaColorDef(identity, value);
  return (
    TORCHLING_AVATAR_ROLES.find(
      (role) => role.color === saved.hex.toUpperCase() || role.legacy.some((id) => id === saved.id),
    ) ?? TORCHLING_AVATAR_ROLES[shippedHash(identity || value) % TORCHLING_AVATAR_ROLES.length]!
  );
}

type PortraitRole = (typeof TORCHLING_AVATAR_ROLES)[number]["id"];

const expression = {
  idle: null,
  reading: "analyzing",
  writing: "chat",
  thinking: "thinking",
  computer: "focused",
  working: "busy",
  waiting: "waiting",
  error: "confused",
} as const satisfies Record<LogoAvatarActivity, keyof typeof portraits.expressions | null>;

export function torchlingAvatarReaction(activity: LogoAvatarActivity, pressed = false) {
  const face = pressed ? "happy" : expression[activity];
  return face ? portraits.expressions[face] : null;
}

/** Preserve the role's master portrait when the live activity or press reaction changes. */
export function torchlingAvatarXml(
  role: PortraitRole,
  activity: LogoAvatarActivity,
  pressed = false,
): string {
  const face = torchlingAvatarReaction(activity, pressed);
  const reaction = face ? `<image href="${face}" x="86" y="0" width="42" height="42"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="384" height="384" viewBox="0 0 128 128"><image href="${portraits.roles[role]}" width="128" height="128"/>${reaction}</svg>`;
}

export function torchlingAvatarSrc(role: PortraitRole, activity: LogoAvatarActivity): string {
  if (activity === "idle") return portraits.roles[role];
  return `data:image/svg+xml,${encodeURIComponent(torchlingAvatarXml(role, activity))}`;
}
