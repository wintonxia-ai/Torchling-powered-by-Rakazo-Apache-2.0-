import type {
  A2Ports,
  IntentReviewDecision,
  Ref,
  StageATx,
  Trigger,
} from "@rakazo/contracts/stage-a";
import { IntentReviewDecisionSchema, RefSchema, sameRef } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PoolClient } from "pg";
import { transfer } from "./delegation.js";

export type Entry = {
  kind: "task" | "workflow" | "goal" | "skill" | "delegation";
  trigger: Trigger;
  phase: "preview" | "confirm" | "execute" | "deliver" | "return";
  org: string;
  actor?: string;
  space?: string;
  data: unknown;
  tx?: unknown;
  delivery?: {
    original: () => Promise<Record<string, string>>;
    confirmId: string;
    revision: string;
    manifest: string;
    evidence: string;
  };
  orderTx?: Pick<PoolClient, "query">;
  version?: string;
  targetBot?: string;
  fromBot?: string;
};
type Resolution = {
  tx: StageATx;
  subject: Ref;
  basis: readonly Ref[];
  changes: readonly Ref[];
  parent?: Ref;
  signal: AbortSignal;
  authorize: () => Promise<boolean>;
  reserve: () => Promise<Ref>;
  ancestors?: readonly string[];
  confirm: (decision: IntentReviewDecision) => Promise<boolean>;
  project: (decision: IntentReviewDecision, version: string) => Promise<void>;
  proofs: () => Promise<
    readonly { id: string; kind: string; version: string; verified: boolean; source: Ref }[]
  >;
};
type Service = {
  ports: Pick<A2Ports, "reviewDraft">;
  resolve: (entry: Entry) => Promise<Resolution>;
};
let service: Service | undefined;
export function mountIntent(servicePorts: Service) {
  if (service) throw Error("重复挂载审查服务");
  service = Object.freeze(servicePorts);
}
export async function checkEntry(e: Entry, mounted = service) {
  if (!mounted) throw new ClientError("CONFLICT", "审查服务尚未接通，当前操作已暂停");
  const s = await mounted.resolve(e);
  s.signal.throwIfAborted();
  if (!(await s.authorize())) throw new ClientError("FORBIDDEN", "当前资源授权已变化");
  if (e.kind === "delegation") {
    if (!e.fromBot || !e.targetBot || !s.ancestors) throw Error("缺少原始委派链");
    const hop = transfer(
      s.ancestors,
      e.fromBot,
      e.targetBot,
      e.phase === "return" ? "return" : "delegate",
    );
    if (!hop.dispatch) return;
  }
  const review = await mounted.ports.reviewDraft(
    s.subject,
    s.changes,
    s.basis,
    s.tx,
    s.signal,
    s.parent,
  );
  if ("code" in review) throw new ClientError("CONFLICT", review.reason);
  const decision = IntentReviewDecisionSchema.parse(review);
  if (
    !sameRef(decision.subject, s.subject) ||
    decision.basis.length !== s.basis.length ||
    !decision.reasons.includes(e.trigger) ||
    !s.basis.every((b) => decision.basis.some((a) => sameRef(a, b)))
  )
    throw new ClientError("CONFLICT", "审查依据或版本不匹配");
  if (e.phase === "preview") return decision;
  if (
    (e.trigger === "03" ||
      e.trigger === "05" ||
      e.trigger === "06" ||
      e.trigger === "07" ||
      e.trigger === "08") &&
    decision.status === "exempt"
  )
    throw new ClientError("CONFLICT", "此操作必须重新审查");
  if (decision.status === "conflict")
    throw new ClientError(
      "CONFLICT",
      decision.responsible ? "等待有权负责人裁决" : "负责人未明确，操作已暂停",
    );
  if (decision.status === "revise")
    throw new ClientError("CONFLICT", "请保留原目标并按差异调整后重审");
  if (
    !decision.constraints.length ||
    (decision.status === "exempt" && !decision.reusedFrom) ||
    !(await s.confirm(decision))
  )
    throw new ClientError("CONFLICT", "须重新确认当前版本与约束");
  const version = e.version ?? s.subject.rev;
  if (e.phase === "deliver") {
    const proofs = await s.proofs();
    if (
      decision.constraints.some(
        (c) =>
          !proofs.some(
            (p) =>
              p.verified &&
              p.version === version &&
              p.id === c.id &&
              p.kind === c.evidenceKind &&
              RefSchema.safeParse(p.source).success,
          ),
      )
    )
      throw new ClientError("CONFLICT", "请补齐当前验收版本的必需证据");
  } else {
    if (e.phase === "execute") RefSchema.parse(await s.reserve());
    await s.project(decision, version);
  }
  s.signal.throwIfAborted();
  return decision;
}
