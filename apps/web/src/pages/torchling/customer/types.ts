export interface CustomerMessage {
  id: string;
  role: "assistant" | "customer";
  body: string;
  at: string;
  note?: string;
}

export interface CustomerSession {
  id: string;
  name: string;
}

export interface CustomerProject {
  name: string;
  owner: string;
  scope: string;
}

export interface CustomerChannel {
  expiresAt?: number | null;
  sessions: CustomerSession[];
  activeSessionId: string;
  messages: CustomerMessage[];
  project: CustomerProject;
  platformName: string;
}

export type DenyReason = "replay" | "line1" | "line2" | "takeover" | "day";

export interface ReplayRecord {
  id: string;
  customer: string;
  user: string;
  project: string;
  scenario: string;
  assistant: string;
  at: string;
  authorizedUntil: string | null;
}

export interface DualLineRow {
  id: string;
  at: string;
  user: string;
  bot: string;
  summary: string;
}

export interface DualLineMessage {
  id: string;
  at: string;
  sender: string;
  body: string;
}

export interface ReplayList {
  expiresAt?: number | null;
  records: ReplayRecord[];
  dualLine1: DualLineRow[];
  dualLine2: DualLineMessage[];
  permissions: { canReplay: boolean; canDualLine: boolean };
}
