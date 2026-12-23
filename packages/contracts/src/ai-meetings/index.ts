import { z } from "zod";
import { capMicros, meetingRate } from "./currency.js";
import { uniqueEvidence } from "./logic.js";
export const trigger = "ai_meeting" as const;
export const templates = {
  expert_panel: "专家并行论证",
  red_blue_review: "红蓝对抗评审",
  blind_vote: "独立盲投",
} as const;
export const template = z.enum(["expert_panel", "red_blue_review", "blind_vote"]);
const text = (size: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(size)
    .refine((s) => Array.from(s).every((c) => c.charCodeAt(0) >= 32));
const id = text(160);
const positive = z.number().int().positive().safe();
const rounds = positive.max(3);
export const participant = z.strictObject({
  participantKind: z.enum(["user", "bot"]),
  participantId: id,
  role: z.enum(["proposer", "challenger", "expert", "voter", "observer"]),
});
const doc = z.strictObject({ docId: z.uuid(), version: text(64) });
const hash = z
  .string()
  .regex(/^[a-f0-9]{64}$/i)
  .toLowerCase();
export const evidence = z.strictObject({
  sourceKind: id,
  sourceId: id,
  version: text(64),
  excerptSha256: hash,
  label: text(120),
  snippet: z.string().trim().max(480),
  sourceSha256: hash.optional(),
  sourceVersion: text(64).optional(),
});
export type EvidenceSourceRef = z.infer<typeof evidence>;
const source = {
  sourceHostKind: z.enum(["workbench", "service_message"]).default("workbench"),
  sourceThreadId: id,
  linkedWorkId: z.uuid().optional(),
  linkedDocRef: doc.optional(),
};
export const preflight = z.strictObject({
  ...source,
  sourceMessageId: id.optional(),
  spaceId: id,
  topic: text(140),
  templateKind: template.optional(),
});
export const creation = z
  .strictObject({
    ...source,
    sourceMessageId: id,
    title: text(140),
    templateKind: template,
    advisoryOnly: z.boolean().default(true),
    participants: z.array(participant).min(2).max(30),
    decisionOwnerUserId: id,
    maxRounds: rounds.default(2),
    maxCostMicros: positive.optional(),
    maxCostFen: positive.max(1_000_000_000).optional(),
    rateVersion: z.literal(meetingRate.version).optional(),
    forbiddenActions: z.array(id).max(12).default([]),
    allowNestedMeeting: z.literal(false).default(false),
    voteThreshold: positive.max(5).optional(),
    reconsiderId: z.uuid().optional(),
    producerBotId: id.optional(),
  })
  .superRefine((v, c) => {
    if (
      v.maxCostFen === undefined
        ? !v.maxCostMicros || v.rateVersion !== undefined
        : !v.rateVersion || v.maxCostMicros !== undefined
    )
      c.addIssue({ code: "custom", message: "INVALID_COST" });
    const bots = v.participants.filter((p) => p.participantKind === "bot" && p.role !== "observer");
    const bad = () => c.addIssue({ code: "custom", message: "INVALID_PANEL" });
    if (
      bots.length < 2 ||
      bots.length > 5 ||
      new Set(v.participants.map((p) => JSON.stringify([p.participantKind, p.participantId])))
        .size !== v.participants.length ||
      (!v.advisoryOnly && !v.linkedWorkId)
    )
      bad();
    if (v.templateKind === "red_blue_review") {
      if (
        !bots.some((p) => p.role === "proposer") ||
        !bots.some((p) => p.role === "challenger") ||
        bots.some((p) => !["proposer", "challenger"].includes(p.role))
      )
        bad();
    } else if (bots.some((p) => p.role !== (v.templateKind === "blind_vote" ? "voter" : "expert")))
      bad();
    if (
      v.templateKind === "blind_vote"
        ? !v.voteThreshold || v.voteThreshold > bots.length
        : v.voteThreshold !== undefined
    )
      bad();
    if (bots.some((p) => p.participantId === v.producerBotId && p.role !== "proposer")) bad();
  })
  .transform(({ maxCostFen, rateVersion: _version, maxCostMicros, ...rest }) => ({
    ...rest,
    maxCostMicros:
      maxCostFen === undefined ? (maxCostMicros ?? 0) : capMicros(maxCostFen, meetingRate),
  }));
export type Creation = z.infer<typeof creation>;
export const list = z.strictObject({
  view: z.enum(["all", "mine", "running", "pending_me", "closed"]).default("all"),
  q: z.string().trim().max(140).optional(),
  spaceId: id.optional(),
  templateKind: template.optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  sourceThreadId: id.optional(),
  sourceBotId: id.optional(),
});
const expectedVersion = positive;
export const start = z.strictObject({
  expectedVersion,
  mode: z.enum(["autonomous", "interactive"]),
});
export const entry = z.strictObject({
  roundNo: rounds,
  entryKind: z.enum(["human_intervention", "evidence_note"]),
  sourceLabel: text(120).optional(),
  bodyText: z.string().trim().min(1).max(6000),
  evidenceRefs: z.array(evidence).max(24).default([]).transform(uniqueEvidence),
});
export const control = z.strictObject({
  expectedVersion,
  action: z.enum([
    "pause",
    "resume",
    "unseal_round",
    "close",
    "retry_minutes",
    "remove_participant",
  ]),
  payload: z
    .strictObject({
      participantKind: z.enum(["user", "bot"]).optional(),
      participantId: id.optional(),
      reason: text(160).optional(),
    })
    .optional(),
});
export const escalate = z
  .strictObject({
    expectedVersion,
    targetUserId: id,
    question: text(140),
    context: z.string().trim().min(1).max(1200),
    options: z
      .array(z.strictObject({ label: text(80), summary: text(240) }))
      .min(2)
      .max(4),
    recommendedIndex: z.number().int().min(0).max(3),
  })
  .refine(
    (x) =>
      x.recommendedIndex < x.options.length &&
      x.options[0]?.label === "批准" &&
      new Set(x.options.map((o) => o.label.toLowerCase())).size === x.options.length,
  );
export const minutes = z.object({
  summary: z.string(),
  dissent: z.array(z.string()),
  evidence: z.array(evidence),
  gaps: z.array(z.string()),
  actor: z.string(),
});
export type Minutes = z.infer<typeof minutes>;
