import type { BotAvatarSet } from "@rakazo/contracts";
import { supportsGoalsAndMeetings } from "@rakazo/contracts";

export type Person = {
  externalBot?: { id: string; name: string; identityClass: "personal_external" } | null;
  id: string;
  name: string;
  image?: string | null;
  pinned?: boolean;
  unread?: number;
  createdAt?: string;
  summary?: string;
};
export type PublicBot = Person & {
  scope?: string;
  audience?: string;
  projectId?: string;
  allMembers?: boolean;
  recipients?: string[] | null;
  color?: string;
  avatarSet?: BotAvatarSet;
};
export type Space = Person & { kind: string; manager?: boolean; nativeManager?: boolean };
export type Directory = {
  visualStudioOrg?: string;
  visualStudioHybrid?: boolean;
  uid: string;
  admin: boolean;
  evolutionEnabled?: boolean;
  canReviewBots?: boolean;
  posts?: {
    id: string;
    applicant: string;
    recipients?: string[] | null;
    inactive?: "retired" | "suspended" | null;
  }[];
  people: Person[];
  publicBots: PublicBot[];
  bots: (Person & { isMain: boolean })[];
  spaces: Space[];
};
// Visibility in the directory includes targeted recipients. A null audience
// from another author's post may be redacted, so only use our own posts.
export function publicAudience(data: Directory, bot: PublicBot) {
  if (
    bot.projectId ||
    (bot.scope !== undefined && bot.scope !== "public") ||
    data.bots.some((personal) => personal.id === bot.id)
  )
    return "restricted";
  const owned = data.posts?.find((p) => p.id === bot.id && p.applicant === data.uid);
  if (
    bot.recipients != null ||
    owned?.recipients != null ||
    bot.allMembers === false ||
    (bot.audience !== undefined && bot.audience !== "all")
  )
    return "restricted";
  if (bot.allMembers === true || bot.audience === "all" || owned?.recipients === null) return "all";
  return "unknown";
}

export function allMemberBots(data: Directory) {
  return data.publicBots.filter((bot) => publicAudience(data, bot) === "all");
}

export function workingSpaces(data: Directory) {
  return data.spaces.filter(
    (s) => s.kind === "private" || s.kind === "project" || s.kind === "ai-organization",
  );
}

export function overviewSpaces(data: Directory) {
  return data.spaces.filter(supportsGoalsAndMeetings);
}
export function nativeManager(space: Pick<Space, "nativeManager" | "manager">) {
  return (space.nativeManager ?? space.manager) === true;
}
