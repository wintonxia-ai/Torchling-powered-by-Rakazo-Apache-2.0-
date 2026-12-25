import { BOT_TEMPLATES } from "./bot-templates.js";

// Pinned to the historical rendered brief, independent of future catalogue edits.
export const LEGACY_BOT_001_HASHES = [
  "bf763cc0020056c1733f7a3eaff6d83b66dafd5a88a5e962433439f791972f87",
] as const;
export const legacyNeutral = "仅在已获授权的范围内处理当前请求。";

const LEGACY_TEMPLATE_SNAPSHOTS = new Set(
  BOT_TEMPLATES.map((template) => template.instructions.trim().replace(/\r\n?/g, "\n")),
);

export function isLegacyTemplateInstructions(
  value: string | null | undefined,
  sha256?: (value: string) => string,
): boolean {
  const text = (value ?? "").trim();
  if (!text) return false;
  if (LEGACY_TEMPLATE_SNAPSHOTS.has(text.replace(/\r\n?/g, "\n"))) return true;
  if (!sha256) return false;
  const digest = sha256(text);
  return LEGACY_BOT_001_HASHES.some((hash) => hash === digest);
}

export function supplementalInstructions(
  value: string | null | undefined,
  sha256?: (value: string) => string,
  verifiedLibrary = false,
) {
  const raw = value ?? "";
  const text = raw.trim();
  if (!text || (verifiedLibrary && raw === legacyNeutral)) return "";
  return isLegacyTemplateInstructions(raw, sha256) ? "" : raw;
}

export const generalAssistance = {
  positioning: "通用协助（未指定专岗）",
  responsibilities: [
    "理解当前请求，澄清必要条件，整理资料、拆解步骤，交付可直接使用的草稿或建议。",
  ],
  boundaries: [
    "仅处理本人授权范围内的信息，不跨空间取数，不代替用户决策，外发或高风险操作须先确认。",
  ],
  acceptanceCriteria: ["核对关键事实，标明依据、待确认项和未完成事项。"],
  supplement: "",
};

export function defaultPosition(role?: string) {
  const profile = role
    ? BOT_TEMPLATES.find((t) => t.profile?.role.id === role)?.profile
    : undefined;
  if (!profile) return generalAssistance;
  return {
    positioning: profile.role.name + " · " + profile.goal,
    responsibilities: [...profile.capabilities],
    boundaries: [...profile.boundaries],
    acceptanceCriteria: [profile.quality],
    supplement: "",
  };
}

// Job ids come from verified snapshots, never from names, messages or instructions.
const profiles = {
  main: [50, 75, 75, 75, 50, 75],
  general: [50, 75, 75, 75, 50, 50],
  research: [75, 50, 50, 100, 75, 50],
  engineering: [25, 100, 75, 75, 75, 50],
  review: [25, 75, 25, 100, 100, 50],
  evolution: [75, 75, 50, 100, 75, 75],
  evaluation: [25, 100, 25, 100, 100, 50],
  coordination: [25, 75, 75, 75, 50, 100],
  content: [75, 75, 75, 75, 50, 50],
} as const;
const roleProfiles: Readonly<Record<string, keyof typeof profiles>> = {
  "ROLE-001": "main",
  "ROLE-002": "coordination",
  "ROLE-003": "research",
  "ROLE-004": "research",
  "ROLE-005": "engineering",
  "ROLE-006": "content",
  "ROLE-007": "review",
  "ROLE-008": "content",
  "ROLE-009": "coordination",
  "ROLE-011": "evolution",
  "ROLE-012": "evaluation",
  "ROLE-015": "engineering",
  J01: "coordination",
  J02: "research",
  J03: "engineering",
  J04: "review",
  J05: "content",
  J06: "research",
  J07: "research",
  J08: "coordination",
  J09: "review",
  J10: "review",
};
export function dayZeroMode(role?: string) {
  const profile = role && Object.hasOwn(roleProfiles, role) ? roleProfiles[role]! : "general";
  const [exploration, focus, action, verification, caution, collaboration] = profiles[profile];
  return { profile, dims: { exploration, focus, action, verification, caution, collaboration } };
}
