import { createPrivateKey, sign, verify } from "node:crypto";
import type { TerminalReviewer } from "@rakazo/adapters/stage-a";
import {
  activeSources,
  currentPolicy,
  evaluatePolicy,
  hasPublishedPolicy,
  reviewTerminalWrite,
  sourceBasis,
} from "@rakazo/adapters/stage-a";
import type {
  LocalRuntimeProtocol,
  Scope,
  WriteApproval,
  WriteGrant,
} from "@rakazo/contracts/stage-a";
import {
  approvalPreimage,
  decisionPreimage,
  HarnessKidSchema,
  WriteApprovalSchema,
} from "@rakazo/contracts/stage-a";
import { deadlineSignal, withAbort } from "@rakazo/core";
import type { Pool, PoolClient } from "@rakazo/db";
import { readPolicyEpoch, runtimeDigest, transitionApproval } from "@rakazo/db/stage-a/runtime";
import { transact } from "../stage-a-composition/status.js";

export type ApprovalFrame = Extract<LocalRuntimeProtocol, { kind: "approval" }>;
export async function readRuntimePolicy(
  db: PoolClient,
  s: Scope,
  write: boolean,
  frame?: ApprovalFrame,
) {
  const policyEpoch = await readPolicyEpoch(db, s);
  const sources = await activeSources(db, s);
  const enterprise = currentPolicy(sources);
  if (write && hasPublishedPolicy(sources) && !enterprise) throw Error("uncompiled runtime policy");
  const result = evaluatePolicy({
    layers: enterprise ? { enterprise } : {},
    write,
    action: frame?.effect.action === "command" ? "host_system_exec" : write ? "file" : "read",
    count: frame?.effect.count,
    bytes: frame?.effect.bytes,
    actorId: s.userId,
    now: Date.now(),
  });
  if (result.decision === "deny" || policyEpoch !== (await readPolicyEpoch(db, s)))
    throw Error("runtime policy unavailable");
  const policyDigest = runtimeDigest({
    policyEpoch,
    org: s.orgId,
    user: s.userId,
    space: s.spaceId,
    bot: s.botId,
    basis: sourceBasis(sources),
    effective: result.effectivePolicyDigest,
  });
  return { policyEpoch, policyDigest };
}
export function writeCard(
  f: ApprovalFrame,
  q: WriteGrant,
  review: WriteApproval["review"],
): WriteApproval {
  const w = f.write;
  if (
    f.decision !== "pending" ||
    f.authorization ||
    !w ||
    w.worktreeRef !== q.isolation.worktreeRef ||
    w.policyDigest !== q.policy.policyDigest ||
    w.policyEpoch !== q.policy.policyEpoch ||
    f.effect.count > q.budget.maxCount ||
    f.effect.bytes > q.budget.maxBytes ||
    (f.effect.action === "command" && q.mode !== "approve_writes") ||
    Date.parse(w.expiresAt) <= Date.now() ||
    Date.parse(w.expiresAt) > Math.min(Date.parse(f.lease.expiresAt), Date.parse(q.expiresAt))
  )
    throw Error("invalid write request");
  return WriteApprovalSchema.parse({
    ...w,
    approvalId: f.approvalId,
    runId: f.runId,
    rpcId: f.rpcId,
    commandId: f.commandId,
    fence: f.lease.fence,
    scopeDigest: f.lease.scopeDigest,
    mode: q.mode,
    effect: f.effect,
    decision: f.decision,
    risk:
      f.effect.action === "command"
        ? "command"
        : !f.effect.reversible
          ? "irreversible"
          : f.effect.count >= q.budget.maxCount || f.effect.bytes >= q.budget.maxBytes
            ? "threshold"
            : "file",
    review,
  });
}

export function approvalSigner(env: Readonly<NodeJS.ProcessEnv>) {
  const kid = HarnessKidSchema.parse(env.STAGE_A_RUNTIME_HARNESS_KID);
  const key = createPrivateKey({
    key: Buffer.from(env.STAGE_A_RUNTIME_HARNESS_PKCS8 ?? "", "base64"),
    type: "pkcs8",
    format: "der",
  });
  if (key.asymmetricKeyType !== "ed25519") throw Error("invalid signer");
  return {
    sign(f: ApprovalFrame, decision: "allow" | "deny", now: number): ApprovalFrame {
      if (!f.write) throw Error("unbound approval");
      const permitUntil = new Date(
        Math.min(Date.parse(f.write.expiresAt), now + 4000),
      ).toISOString();
      const body = { ...f, decision };
      const signature = sign(
        null,
        approvalPreimage(runtimeDigest({ body, kid, permitUntil })),
        key,
      ).toString("base64url");
      const detached = sign(
        null,
        decisionPreimage(runtimeDigest({ answer: body, isolationDigest: f.write.isolationDigest })),
        key,
      ).toString("base64url");
      return { ...body, authorization: { kid, permitUntil, signature, detached } };
    },
    verify(f: ApprovalFrame) {
      const { authorization: a, ...body } = f;
      if (
        !a ||
        !f.write ||
        a.kid !== kid ||
        !verify(
          null,
          decisionPreimage(
            runtimeDigest({ answer: body, isolationDigest: f.write.isolationDigest }),
          ),
          key,
          Buffer.from(a.detached, "base64url"),
        ) ||
        Date.parse(a.permitUntil) <= Date.now() ||
        Date.parse(a.permitUntil) > Math.min(Date.parse(f.write.expiresAt), Date.now() + 4000) ||
        !verify(
          null,
          approvalPreimage(runtimeDigest({ body, kid, permitUntil: a.permitUntil })),
          key,
          Buffer.from(a.signature, "base64url"),
        )
      )
        throw Error("invalid decision");
    },
  };
}
type Pending = { frame: ApprovalFrame; card: WriteApproval; scope: Scope };
export class ApprovalBridge {
  private pending = new Map<string, Pending>();
  constructor(
    private readonly db: Pool,
    readonly signer: ReturnType<typeof approvalSigner>,
    private readonly reviewer: TerminalReviewer,
    private readonly changed: (user: string) => void,
  ) {}
  async review(f: ApprovalFrame, q: WriteGrant, signal: AbortSignal) {
    const card = writeCard(f, q, "ask");
    const limit = deadlineSignal(1800, signal);
    const result = await withAbort(reviewTerminalWrite(card, this.reviewer, limit), limit);
    return { ...card, review: result };
  }
  add(p: Pending) {
    if (this.pending.has(p.card.approvalId)) throw Error("duplicate approval");
    this.pending.set(p.card.approvalId, p);
    this.changed(p.scope.userId);
  }
  clear(run: string) {
    for (const [id, p] of this.pending)
      if (p.card.runId === run) {
        this.pending.delete(id);
        this.changed(p.scope.userId);
      }
  }
  list(home: Scope) {
    return [...this.pending.values()]
      .filter(
        (p) =>
          p.scope.userId === home.userId &&
          p.scope.orgId === home.orgId &&
          Date.parse(p.card.expiresAt) > Date.now(),
      )
      .map((p) => p.card);
  }
  async decide(
    home: Scope,
    id: string,
    digest: string,
    decision: "allow" | "deny",
    validate: (db: PoolClient, p: Pending, f: ApprovalFrame) => Promise<void>,
    deliver: (f: ApprovalFrame) => Promise<void>,
    revoke: (run: string) => void,
  ) {
    const p = this.pending.get(id);
    if (
      !p ||
      home.orgId !== p.scope.orgId ||
      home.userId !== p.scope.userId ||
      runtimeDigest(p.card) !== digest
    )
      throw Error("approval unavailable");
    this.pending.delete(id);
    try {
      const answer = this.signer.sign(p.frame, decision, Date.now());
      await transact(this.db, p.scope, async (db) => {
        await validate(db, p, answer);
        await transitionApproval(db, p.scope, answer, false);
      });
      await deliver(answer);
      if (decision === "deny") revoke(answer.runId);
    } catch (e) {
      revoke(p.card.runId);
      throw e;
    } finally {
      this.changed(home.userId);
    }
  }
}
