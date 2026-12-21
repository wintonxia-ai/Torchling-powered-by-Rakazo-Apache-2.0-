import { z } from "zod";
import { hash, uuid } from "../../routes/torchling-work/model.js";
import type { Snapshot } from "./model.js";
import { id, refuse } from "./model.js";

export const token = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/)
  .refine(
    (s) =>
      !/^(?:0+|0{8}-0{4}-0{4}-0{4}-0{12}|null|none|unknown|pending|placeholder|undefined|na|n\.a\.?|tbd)$/i.test(
        s,
      ),
  );
const gateway = z.strictObject({ path: z.literal("gateway_remote"), gatewayTaskId: token });
const runtime = z.discriminatedUnion("path", [
  z
    .strictObject({ path: z.literal("orca_local"), localRunId: token, orcaSessionId: token })
    .refine((v) => v.localRunId !== v.orcaSessionId),
  gateway,
]);
// Host vocabulary at the adapter boundary. Do not accept either spelling
// as an alias on the other path, even with null or empty placeholder values.
export const hostRun = z
  .discriminatedUnion("path", [
    z
      .strictObject({ path: z.literal("orca_local"), runId: token, sessionId: token })
      .refine((v) => v.runId !== v.sessionId),
    gateway,
  ])
  .transform((v) =>
    v.path === "orca_local" ? { path: v.path, localRunId: v.runId, orcaSessionId: v.sessionId } : v,
  );
const positive = z.int().positive();
const event = z
  .strictObject({
    org: id,
    spaceId: id,
    workId: uuid,
    attemptId: uuid,
    producer: token,
    instanceId: token,
    kind: token,
    eventKey: token,
    eventSeq: positive,
    revision: z.int32().positive(),
    generation: positive,
    fence: positive,
    occurredAt: positive,
    expiresAt: positive,
    bodyHash: z.string().regex(/^[a-f0-9]{64}$/),
    run: runtime,
  })
  .refine((e) => e.occurredAt < e.expiresAt);
type Event = z.infer<typeof event>;
type Scope = Pick<Snapshot, "workId" | "workState" | "revision" | "route" | "attemptId"> & {
  org: string;
  spaceId: string;
  evidenceId: string;
};
type Stored = Pick<Event, "org" | "producer" | "eventKey" | "attemptId"> & {
  payloadHash: string;
  receipt: "recorded" | "archived";
};

// Inputs from a separately authenticated, locked source only. There is no
// such source in phase one. Neither this type nor the policy grants access to storage.
export type ReceiptFacts = {
  evidenceId: string;
  now: number;
  grantExpiresAt: number;
  producer: string;
  instanceId: string;
  event: Event;
  previous: Stored | null;
  pinned: Event["run"] | null;
  lastSequence: number;
};

export function sameRun(a: Event["run"], b: Event["run"]) {
  if (a.path === "gateway_remote") return b.path === a.path && a.gatewayTaskId === b.gatewayTaskId;
  return b.path === a.path && a.localRunId === b.localRunId && a.orcaSessionId === b.orcaSessionId;
}

// Pure T27 decision under the order lock. Replays cannot pin an identity,
// extend a grant or advance sequence, including replays after the route froze.
export function reviewReceipt(scope: Scope, facts: ReceiptFacts | null) {
  if (!facts || scope.evidenceId !== facts.evidenceId) refuse("UNVERIFIED_RECEIPT");
  const { now, grantExpiresAt, pinned, lastSequence, previous } = facts;
  if (
    !Number.isSafeInteger(now) ||
    now <= 0 ||
    !Number.isSafeInteger(grantExpiresAt) ||
    grantExpiresAt <= now
  )
    refuse("FORBIDDEN");
  const parsed = event.safeParse(facts.event);
  if (!parsed.success) refuse("UNVERIFIED_RECEIPT");
  const e = parsed.data;
  if (
    e.org !== scope.org ||
    e.spaceId !== scope.spaceId ||
    e.workId !== scope.workId ||
    e.attemptId !== scope.attemptId ||
    !scope.route ||
    e.run.path !== scope.route.path ||
    facts.producer !== e.producer ||
    facts.instanceId !== e.instanceId
  )
    refuse("FORBIDDEN");
  if (
    !Number.isSafeInteger(lastSequence) ||
    lastSequence < 0 ||
    (lastSequence === 0) !== (pinned === null)
  )
    refuse("UNVERIFIED_RECEIPT");
  if (pinned && (!runtime.safeParse(pinned).success || !sameRun(pinned, e.run)))
    refuse("RECEIPT_CONFLICT");

  // Hash the complete canonical envelope, including the verifier's digest of
  // the original body. Changing scope or runtime cannot reuse a body digest.
  const payloadHash = hash(e);
  const { org, producer, eventKey, attemptId } = e;
  if (previous) {
    if (
      previous.org !== org ||
      previous.producer !== producer ||
      previous.eventKey !== eventKey ||
      previous.attemptId !== attemptId ||
      previous.payloadHash !== payloadHash
    )
      refuse("RECEIPT_CONFLICT");
    return { record: previous, replayed: true, pinned, lastSequence };
  }
  const r = scope.route;
  if (
    e.generation > r.generation ||
    e.fence > r.fence ||
    e.revision > scope.revision ||
    e.occurredAt > now
  )
    refuse("RECEIPT_CONFLICT");
  const current =
    e.expiresAt > now &&
    e.eventSeq > lastSequence &&
    r.state === "active" &&
    (scope.workState === "open" || scope.workState === "returned") &&
    e.revision === r.workRevision &&
    r.workRevision === scope.revision &&
    e.generation === r.generation &&
    e.fence === r.fence;
  const record: Stored = {
    org,
    producer,
    eventKey,
    attemptId,
    payloadHash,
    receipt: current ? "recorded" : "archived",
  };
  return {
    record,
    replayed: false,
    pinned: current ? e.run : pinned,
    lastSequence: current ? e.eventSeq : lastSequence,
  };
}
