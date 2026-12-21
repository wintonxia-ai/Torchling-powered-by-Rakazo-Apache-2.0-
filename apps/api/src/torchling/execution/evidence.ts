import { z } from "zod";
import { hash, uuid } from "../../routes/torchling-work/model.js";
import type { HostAuthorization } from "./dispatch.js";
import type { Snapshot } from "./model.js";
import { id, refuse } from "./model.js";
import type { ReceiptFacts } from "./receipt.js";
import { hostRun, reviewReceipt, sameRun } from "./receipt.js";

const question = z.strictObject({ questionId: uuid, conversationId: id });
const answer = question.extend({
  workId: uuid,
  attemptId: uuid,
  assignmentId: uuid,
  receiptId: uuid,
  run: hostRun,
  text: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .refine((s) => !/[\0\p{Surrogate}]/u.test(s)),
});
export type Answer = z.input<typeof answer>;

// Only an independent verifier may resolve an evidence reference. These
// fields are never read from the user's command or an unverified callback.
export type VerifiedEvidence = {
  receiptId: string;
  evidenceId: string;
  event: Omit<ReceiptFacts["event"], "run"> & { run: z.input<typeof hostRun> };
  question: z.infer<typeof question> | null;
};
type Recorded = ReturnType<typeof reviewReceipt>["record"];
type Run = NonNullable<ReceiptFacts["pinned"]>;
type Question = z.infer<typeof question> & {
  receiptId: string;
  workId: string;
  attemptId: string;
  assignmentId: string;
  run: Run;
  answerHash?: string;
};

// A ledger belongs to one org and space. Unique event keys are checked
// across attempts, including exact replays submitted under a different work.
export class ExecutionEvidence {
  readonly #sequence = new Map<string, { pinned: Run; lastSequence: number }>();
  readonly #events = new Map<string, Recorded>();
  readonly #receipts = new Map<string, string>();
  readonly #references = new Map<string, string>();
  readonly #owners = new Map<string, string>();
  readonly #questions = new Map<string, Question>();

  record(
    state: Snapshot,
    grant: HostAuthorization,
    now: number,
    evidenceId: string,
    evidence: VerifiedEvidence | null,
  ) {
    if (
      !evidence ||
      !uuid.safeParse(evidence.receiptId).success ||
      evidence.evidenceId !== evidenceId ||
      !evidence.event
    )
      refuse("UNVERIFIED_RECEIPT");
    const { receiptId, event, question: body } = evidence;
    const run = hostRun.safeParse(event.run);
    if (!run.success) refuse("UNVERIFIED_RECEIPT");
    const parsed = question.nullable().safeParse(body);
    if (
      !parsed.success ||
      (event.kind === "clarification") !== (parsed.data !== null) ||
      (parsed.data && hash(parsed.data) !== event.bodyHash)
    )
      refuse("UNVERIFIED_RECEIPT");
    const { task, producer, instanceId, expiresAt } = grant;
    const { org, spaceId, attemptId, assignmentId, workId } = task;
    const key = hash(org, producer, event.eventKey);
    const previous = this.#events.get(key) ?? null;
    const recorded = reviewReceipt(
      { ...state, org, spaceId, evidenceId },
      {
        evidenceId,
        producer,
        instanceId,
        now,
        grantExpiresAt: expiresAt,
        event: { ...event, run: run.data },
        previous,
        ...(this.#sequence.get(attemptId) ?? { pinned: null, lastSequence: 0 }),
      },
    );
    const receiptKey = this.#receipts.get(receiptId);
    const evidenceKey = this.#references.get(evidenceId);
    if (recorded.replayed) {
      if (receiptKey !== key || evidenceKey !== key) refuse("RECEIPT_CONFLICT");
      return recorded.record.receipt;
    }
    if (receiptKey || evidenceKey) refuse("RECEIPT_CONFLICT");
    const identity = hash(org, producer, instanceId, run.data);
    const owner = this.#owners.get(identity);
    if (owner && owner !== attemptId) refuse("RECEIPT_CONFLICT");
    if (parsed.data && recorded.record.receipt === "recorded") {
      const q = parsed.data;
      if (this.#questions.has(q.questionId)) refuse("CLARIFICATION_CONFLICT");
      this.#questions.set(q.questionId, {
        ...q,
        workId,
        attemptId,
        assignmentId,
        receiptId,
        run: run.data,
      });
    }
    this.#events.set(key, recorded.record);
    this.#receipts.set(receiptId, key);
    this.#references.set(evidenceId, key);
    if (recorded.record.receipt === "recorded") this.#owners.set(identity, attemptId);
    if (recorded.pinned) {
      this.#sequence.set(attemptId, {
        pinned: recorded.pinned,
        lastSequence: recorded.lastSequence,
      });
    }
    return recorded.record.receipt;
  }

  answer(
    value: Answer,
    grant: HostAuthorization,
    now: number,
    mayAnswer: (userId: string, conversationId: string) => boolean,
  ) {
    const parsed = answer.safeParse(value);
    if (!parsed.success) refuse("INVALID_INPUT");
    const a = parsed.data;
    const q = this.#questions.get(a.questionId);
    const t = grant.task;
    if (
      !q ||
      q.answerHash ||
      q.workId !== a.workId ||
      q.workId !== t.workId ||
      q.attemptId !== a.attemptId ||
      q.attemptId !== t.attemptId ||
      q.assignmentId !== a.assignmentId ||
      q.assignmentId !== t.assignmentId ||
      q.receiptId !== a.receiptId ||
      q.conversationId !== a.conversationId ||
      !sameRun(q.run, a.run)
    )
      refuse("CLARIFICATION_CONFLICT");
    if (grant.expiresAt <= now || mayAnswer(t.userId, q.conversationId) !== true)
      refuse("FORBIDDEN");
    q.answerHash = hash(t.userId, a.text);
    return { questionId: q.questionId, receiptId: q.receiptId };
  }
}
