export type Template = "expert_panel" | "red_blue_review" | "blind_vote";
export type EvidenceSourceRef = {
  sourceKind: string;
  sourceId: string;
  version: string;
  excerptSha256: string;
  label: string;
  snippet: string;
  sourceSha256?: string;
  sourceVersion?: string;
};
export type Minutes = {
  summary: string;
  dissent: string[];
  evidence: EvidenceSourceRef[];
  gaps: string[];
  actor: string;
};
export type Doc = { docId: string; version: string };
export type Source = {
  sourceHostKind: "workbench" | "service_message";
  sourceThreadId: string;
  linkedDocRef?: Doc;
  linkedWorkId?: string;
};
export type PreflightInput = Source & {
  sourceMessageId?: string;
  topic: string;
  spaceId: string;
  templateKind?: Template;
};
export type Creation = Source & {
  sourceMessageId: string;
  title: string;
  templateKind: Template;
  advisoryOnly: boolean;
  participants: { participantKind: "user" | "bot"; participantId: string; role: string }[];
  decisionOwnerUserId: string;
  maxRounds: number;
  maxCostMicros: number;
  forbiddenActions: string[];
  voteThreshold?: number;
  reconsiderId?: string;
  producerBotId?: string;
};
export type ListInput = {
  view: "all" | "mine" | "running" | "closed" | "pending_me";
  q?: string;
  spaceId?: string;
  templateKind?: Template;
  cursor?: string;
  limit: number;
  sourceThreadId?: string;
  sourceBotId?: string;
};
export type EntryInput = {
  roundNo: number;
  entryKind: string;
  sourceLabel?: string;
  bodyText: string;
  evidenceRefs: EvidenceSourceRef[];
};
export type Escalation = {
  expectedVersion: number;
  targetUserId: string;
  question: string;
  context: string;
  options: { label: string; summary: string }[];
  recommendedIndex: number;
};
export type Meeting = {
  meeting_id: string;
  space_id: string;
  title: string;
  topic_key: string;
  template_kind: Template;
  status: "draft" | "scheduled" | "running" | "paused" | "closed" | "canceled";
  current_round: number;
  unsealed_round: number;
  run_epoch: number;
  mode: "interactive" | "autonomous" | null;
  host_user_id: string;
  decision_owner_user_id: string;
  max_rounds: number;
  max_cost_micros: string;
  spent_cost_micros: string;
  pause_state: string | null;
  advisory_only: boolean;
  version: number;
  vote_threshold: number | null;
  linked_work_id: string | null;
  implementation_state: string | null;
  source_thread_id: string;
  source_message_id: string;
  source_host_kind: string;
  minutes_jsonb: Minutes | null;
  minutes_status: string;
  minutes_revision: number;
  linked_doc_ref_jsonb: Doc | null;
  version_stale: boolean;
  reconsider_id: string | null;
  forbidden_actions_jsonb: string[];
};
export type Seat = {
  participant_kind: "user" | "bot";
  participant_id: string;
  role: string;
  name: string;
  status: string;
  exposed_at_round: number | null;
};
export type Statement = {
  entry_id: string;
  author_kind: string;
  author_id: string;
  round_no: number;
  body_text: string;
  entry_kind: string;
  visibility: string;
  evidence_refs_jsonb: EvidenceSourceRef[];
};
export type Decision = {
  meeting_id: string;
  meeting_decision_id: string;
  decision_no: number;
  summary: string;
  status: string;
  work_decision_id: string | null;
  dissent_jsonb: string[];
  doc_version_locked: string | null;
  supersedes_decision_id: string | null;
};
export type Detail = {
  rate: import("./currency.js").MeetingRate;
  meeting: Meeting;
  participants: Seat[];
  entries: Statement[];
  decisions: Decision[];
  evidenceSummary: EvidenceSourceRef[];
};
export type Listing = {
  anchor?: { thread: string; message: string; bot: string };
  items: (Meeting & { decisions: Decision[] })[];
  nextCursor: string | null;
  counts: { runningMeetings: number; pendingMeMeetings: number; pendingMyDecisions: number };
};
export type Preflight = {
  rate: import("./currency.js").MeetingRate;
  similarDecisions: Decision[];
  suggestedTemplate: Meeting["template_kind"];
  eligibleOwners: { id: string; name: string }[];
  suggestedParticipants: { id: string; name: string; kind: string }[];
  estimatedCostMicros: number | null;
  warnings: string[];
};
