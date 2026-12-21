/**
 * What the read-only mail and calendar entries may show for a connection row. The section split
 * and the state mapping live here, on the server, so the client never decides what a row is.
 */
export type Section = "mail" | "calendar";

export type AccountState = "connected" | "pending" | "expired" | "revoked";

export type ConnectionRow = {
  id: string;
  provider: string;
  displayName: string;
  status: string;
};

/** Only what the view shows: never the provider slug, secret reference or owner ids. */
export type ConnectedAccount = {
  id: string;
  displayName: string;
  providerLabel: string;
  state: AccountState;
};

/**
 * Which provider belongs to a section. Calendar slugs carry "calendar" ("googlecalendar"),
 * while mail is Gmail, Outlook or a generic mail app. An Outlook calendar slug therefore only
 * ever lands in the calendar entry.
 */
export function matchesSection(provider: string, section: Section): boolean {
  const slug = provider.trim().toLowerCase();
  if (slug.includes("calendar")) return section === "calendar";
  return section === "mail" && /gmail|outlook|imap|mail/.test(slug);
}

const providerLabels: Record<string, string> = {
  gmail: "Gmail",
  outlook: "Outlook",
  googlecalendar: "Google 日历",
  google_calendar: "Google 日历",
  "google-calendar": "Google 日历",
  outlookcalendar: "Outlook 日历",
  outlook_calendar: "Outlook 日历",
};

export function providerLabel(provider: string): string {
  return providerLabels[provider.trim().toLowerCase()] ?? "已连接应用";
}

/**
 * A stored "error" means the provider refused the stored authorization when it was last checked,
 * so the read-only view treats it as expired. An unknown stored value is refused, not trusted.
 */
export function accountState(status: string): AccountState {
  if (status === "connected") return "connected";
  if (status === "pending") return "pending";
  if (status === "error") return "expired";
  return "revoked";
}

export function connectedAccount(row: ConnectionRow): ConnectedAccount {
  return {
    id: row.id,
    displayName: row.displayName,
    providerLabel: providerLabel(row.provider),
    state: accountState(row.status),
  };
}

const stateOrder: Record<AccountState, number> = {
  connected: 0,
  pending: 1,
  expired: 2,
  revoked: 3,
};

/** The section's accounts, usable ones first, already reduced to display data. */
export function sectionAccounts(
  rows: readonly ConnectionRow[],
  section: Section,
): ConnectedAccount[] {
  return rows
    .filter((row) => matchesSection(row.provider, section))
    .map(connectedAccount)
    .sort(
      (left, right) =>
        stateOrder[left.state] - stateOrder[right.state] ||
        left.displayName.localeCompare(right.displayName),
    );
}

/**
 * No safe channel exists yet for reading a provider's mail or calendar with a stored connection
 * from this server: tool execution lives inside agent runs, and no route-level read adapter or
 * local index exists. Until one does, the entry says content is unavailable and serves none.
 */
export const contentUnavailable = {
  available: false,
  reason: "no_safe_read_channel",
} as const;
