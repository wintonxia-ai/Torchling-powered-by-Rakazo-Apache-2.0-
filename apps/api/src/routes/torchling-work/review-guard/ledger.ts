import type { Context, Order, ReviewBlock } from "../model.js";

// Display one stable reason. Every unpaired event remains independently blocking.
export function reviewBlock(flags: { failed: boolean; conflict: boolean }): ReviewBlock | null {
  return flags.failed ? "failed" : flags.conflict ? "conflict" : null;
}

type Entry = {
  event_id: string;
  delivery_id: string;
  kind: ReviewBlock | "recovered";
  resolves: string | null;
  late: boolean;
  expected_revision: number;
  revision: number;
  occurred_at: Date;
  active: boolean;
};

// The caller holds T14 FOR SHARE throughout the detail read. Never expose the
// derived active bit as an immutable fact about an earlier ledger entry.
export async function reviewLedger(ctx: Context, work: Order) {
  const { rows } = await ctx.tx.query<Entry>(
    `SELECT * FROM torchling_governance.work_review_ledger($1,$2,$3) ORDER BY ordinal`,
    [ctx.org, ctx.spaceId, work.id],
  );
  const active = rows.filter((e) => e.delivery_id === work.current_delivery_id && e.active);
  const block = reviewBlock({
    failed: active.some((e) => e.kind === "failed"),
    conflict: active.some((e) => e.kind === "conflict"),
  });
  const reviewEvents = rows.map((e) => ({
    eventId: e.event_id,
    deliveryId: e.delivery_id,
    kind: e.late ? `late_${e.kind}` : e.kind,
    resolves: e.resolves,
    expectedRevision: e.expected_revision,
    revision: e.revision,
    at: e.occurred_at,
    source: "maintenance",
  }));
  return { block, reviewEvents };
}
