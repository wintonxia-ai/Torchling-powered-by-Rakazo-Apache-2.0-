import { t } from "@lingui/core/macro";
import type { ConversationEntry, MessageFilter } from "./types";

/** Human and group conversations plus public and project bots: never private bots. */
export function messageEntries(entries: readonly ConversationEntry[]): ConversationEntry[] {
  return entries.filter(
    (entry) =>
      entry.audience !== "bot" || entry.botScope === "public" || entry.botScope === "project",
  );
}

/** Private assistant and private Bot sessions only: never public or project bots. */
export function workbenchSessions(entries: readonly ConversationEntry[]): ConversationEntry[] {
  return entries.filter(
    (entry) =>
      entry.audience === "bot" &&
      (entry.botScope === "private" || entry.botScope === "private-assistant"),
  );
}

export function filterBy(
  filter: MessageFilter,
  entries: readonly ConversationEntry[],
): ConversationEntry[] {
  if (filter === "all") return [...entries];
  const audience = filter === "human" ? "human" : filter === "group" ? "group" : "bot";
  return entries.filter((entry) => entry.audience === audience);
}

export function entryPreview(entry: ConversationEntry): string {
  return entry.hasHistory ? entry.preview : t`尚无历史，可直接打开`;
}

export function timeLabel(time: string | null): string {
  return time || "—";
}
