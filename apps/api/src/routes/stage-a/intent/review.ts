import type { A2Ports, Ref, StageATx } from "@rakazo/contracts/stage-a";
import {
  ClientCommandSchema,
  IntentReviewDecisionSchema,
  sameRef,
} from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";

type Current = {
  draft: Ref;
  changes: readonly Ref[];
  basis: readonly Ref[];
  parent?: Ref;
  tx: StageATx;
};
export function reviewHandlers(
  ports: Pick<A2Ports, "reviewDraft">,
  resolve: (
    command: ReturnType<typeof ClientCommandSchema.parse>,
    confirm: boolean,
  ) => Promise<Current>,
  commit: (
    review: ReturnType<typeof IntentReviewDecisionSchema.parse>,
    tx: StageATx,
  ) => Promise<boolean>,
) {
  async function handle(body: unknown, signal: AbortSignal, confirm: boolean) {
    const command = ClientCommandSchema.parse(body);
    const { draft, changes, basis, parent, tx } = await resolve(command, confirm);
    if (!sameRef(command.target, draft)) throw new ClientError("CONFLICT", "原稿或审查依据已变化");
    const result = await ports.reviewDraft(draft, changes, basis, tx, signal, parent);
    if ("code" in result) throw new ClientError("CONFLICT", result.reason);
    const review = IntentReviewDecisionSchema.parse(result);
    if (
      !sameRef(review.subject, draft) ||
      review.basis.length !== basis.length ||
      !basis.every((b) => review.basis.some((r) => sameRef(b, r)))
    )
      throw new ClientError("CONFLICT", "审查版本已变化");
    signal.throwIfAborted();
    const allowed = review.status === "pass" || (review.status === "exempt" && !!review.reusedFrom);
    if (confirm && allowed && review.constraints.length && !(await commit(review, tx)))
      throw new ClientError("CONFLICT", "请重新核对预览");
    return {
      status: review.status,
      summary: review.status === "exempt" ? undefined : review.findings,
      conditions: review.constraints.map((c) => c.passWhen),
      pending: review.status === "conflict" && !review.responsible,
      options: review.status === "conflict" ? review.options : undefined,
    };
  }
  return {
    preview: (body: unknown, signal: AbortSignal) => handle(body, signal, false),
    confirm: (body: unknown, signal: AbortSignal) => handle(body, signal, true),
  };
}
