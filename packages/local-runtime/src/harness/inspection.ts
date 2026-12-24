import { createHash, createPublicKey, randomUUID, verify as verifySignature } from "node:crypto";
import { existsSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IsolationEvidence } from "@rakazo/contracts/stage-a";
import type { WriteIsolation } from "../platform/win32/write-isolation.js";
import type { Dispatch, Frame } from "../transport/protocol.js";
import { digest, writeGrant } from "../transport/protocol.js";
import { inside } from "../workspace/attempt.js";
import { exactFile } from "../workspace/readonly.js";
import { safeWriteTarget } from "../workspace/repository-policy.js";
import type { WriteWorktree } from "../workspace/write-worktree.js";

type Approval = Frame<"approval">;
export type WriteAuthorityV1 = {
  version: 1;
  git: string;
  origins: readonly string[];
  trustedRules: ReadonlyMap<string, string>;
  // A trusted, previously verified admission. The actual Job is attested again at launch.
  isolation?: IsolationEvidence;
  // Re-read the current restrictive policy, including epoch and engine scope.
  current(frame: Dispatch): string;
  bind(
    run: string,
    evidence: WriteIsolation["evidence"],
    isolationDigest: string,
    policy: WriteWorktree["policy"],
    relay: WriteIsolation["relay"],
  ): void;
  // Detached signature from the paired service over decisionPreimage.
  signature?(answer: Approval): string;
  recover(run: string, ids: { recoveryId: string; cleanupId: string }): void;
  // Only explicit local acceptance permits cleanup. Never forward the recovery record.
  deliver(run: string, receipt: ReturnType<WriteWorktree["receipt"]>): boolean | undefined;
};
export type FileProposal = {
  itemId: string;
  rpcId: string;
  requestDigest: string;
  path: string;
  text: string;
};
export function decisionPreimage(answer: Approval, isolationDigest: string) {
  return Buffer.from("torchling/write-decision/v1\n" + digest({ answer, isolationDigest }));
}
function denied(): never {
  throw Error("inspection_denied");
}
function signed(answer: Approval, isolationDigest: string, signature: string) {
  const spki = process.env.TORCHLING_HARNESS_SPKI;
  if (!spki || !signature || signature.length !== 86) return false;
  const key = createPublicKey({ key: Buffer.from(spki, "base64"), type: "spki", format: "der" });
  const bytes = Buffer.from(signature, "base64url");
  return (
    key.asymmetricKeyType === "ed25519" &&
    bytes.toString("base64url") === signature &&
    verifySignature(null, decisionPreimage(answer, isolationDigest), key, bytes)
  );
}
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
export function inspectWrites(
  frame: Dispatch,
  isolation: WriteIsolation,
  service: WriteAuthorityV1,
  guard: () => void,
) {
  const { tree, isolationDigest, evidence } = isolation;
  const grant = writeGrant(frame);
  if (
    !grant ||
    service.version !== 1 ||
    grant.baseCommit !== tree.baseCommit ||
    frame.grant?.rootRef !== tree.rootRef ||
    evidence.rootRef !== tree.rootRef ||
    evidence.workRef !== tree.tree.ref ||
    evidence.baseCommit !== grant.baseCommit ||
    evidence.mode !== "brokered_write" ||
    evidence.sid !== digest(isolation.task.sid) ||
    !isolation.task.sid ||
    evidence.job !== digest(isolation.task.processRef) ||
    digest(evidence) !== isolationDigest
  )
    denied();
  const policy = grant.policyDigest;
  let frozen = false;
  function check() {
    if (frozen) denied();
    guard();
    isolation.check();
    if (service.current(frame) !== policy || digest(evidence) !== isolationDigest) denied();
  }
  check();
  service.bind(
    frame.runId,
    evidence,
    isolationDigest,
    structuredClone(tree.policy),
    async (target, body) => {
      check();
      const result = await isolation.relay(target, body);
      check();
      return result;
    },
  );
  const initial = new Map<string, string | null>();
  function describe(p: FileProposal) {
    check();
    if (!safeWriteTarget(tree.work, p.path)) denied();
    const file = inside(tree.work, p.path);
    const previous = existsSync(file) ? sha(exactFile(file, 10485760)) : null;
    const bytes = Buffer.from(p.text);
    const target = {
      id: digest([tree.rootRef, p.path]),
      rev: frame.lease.fence,
      digest: digest({ previous, path: p.path, baseCommit: tree.baseCommit, isolationDigest }),
    };
    if (!initial.has(target.id)) initial.set(target.id, previous);
    const contentDigest = digest({
      action: "file",
      item: p.itemId,
      rpc: p.rpcId,
      request: p.requestDigest,
      target,
      count: 1,
      bytes: bytes.length,
      content: sha(bytes),
      policy,
    });
    check();
    return { path: p.path, target, contentDigest, count: 1, bytes: bytes.length };
  }
  let pending:
    | {
        proposal: FileProposal;
        details?: ReturnType<typeof describe>;
        approval?: Approval;
        allowed?: boolean;
        permitUntil?: number;
      }
    | undefined;
  const applied = new Map<string, string>();
  const used = new Set<string>();
  function revalidate() {
    check();
    if (pending?.details && digest(describe(pending.proposal)) !== digest(pending.details))
      denied();
  }
  return {
    isolationDigest,
    check,
    revoke() {
      frozen = true;
      pending = undefined;
      used.clear();
    },
    stage(proposal: FileProposal) {
      check();
      if (
        pending ||
        used.size >= 1024 ||
        used.has(proposal.rpcId) ||
        !/^[a-f0-9]{64}$/.test(proposal.requestDigest) ||
        typeof proposal.text !== "string" ||
        Buffer.byteLength(proposal.text) > 1048576 ||
        /[\0\uD800-\uDFFF]/u.test(proposal.text) ||
        typeof proposal.path !== "string"
      )
        denied();
      used.add(proposal.rpcId);
      pending = { proposal: { ...proposal } };
    },
    async inspect(item: string, requestDigest: string, action: "file" | "command") {
      const p = pending?.proposal;
      if (
        !pending ||
        pending.details ||
        !p ||
        p.itemId !== item ||
        p.requestDigest !== requestDigest ||
        action !== "file"
      )
        return null;
      pending.details = describe(p);
      return structuredClone(pending.details);
    },
    request(request: Approval) {
      check();
      const d = pending?.details,
        e = request.effect;
      if (
        !pending ||
        !d ||
        pending.approval ||
        request.rpcId !== pending.proposal.rpcId ||
        request.decision !== "pending" ||
        request.runId !== frame.runId ||
        request.commandId !== frame.commandId ||
        request.connectionId !== frame.connectionId ||
        request.deviceId !== frame.deviceId ||
        digest(request.lease) !== digest(frame.lease) ||
        e.approvalId !== request.approvalId ||
        e.action !== "file" ||
        digest(e.target) !== digest(d.target) ||
        e.count !== d.count ||
        e.bytes !== d.bytes ||
        e.contentDigest !== d.contentDigest
      )
        denied();
      pending.approval = structuredClone(request);
    },
    decide(
      answer: Approval,
      authority: Pick<WriteAuthorityV1, "signature"> & { permitUntil?: string } = service,
    ) {
      check();
      if (
        !pending?.approval ||
        pending.allowed ||
        digest({ ...answer, decision: "pending" }) !== digest(pending.approval)
      )
        denied();
      if (answer.decision !== "allow") {
        pending = undefined;
        return;
      }
      if (!signed(answer, isolationDigest, authority.signature?.(answer) ?? "")) denied();
      revalidate();
      if (answer.write) {
        const until = Date.parse(authority.permitUntil ?? "");
        if (!(until > Date.now())) denied();
        pending.permitUntil = until;
      }
      pending.allowed = true;
    },
    // Compare a fresh inventory against bytes approved and actually replaced by the broker.
    verifyReceipt(receipt: ReturnType<WriteWorktree["receipt"]>) {
      const { baseCommit, rootRef, changes, patchDigest } = receipt;
      return (
        !frozen &&
        !pending &&
        baseCommit === tree.baseCommit &&
        rootRef === tree.rootRef &&
        patchDigest === digest({ baseCommit, rootRef, changes }) &&
        changes.every(
          ({ target, before, after }) =>
            !!after && applied.get(target) === after && initial.get(target) === (before ?? null),
        ) &&
        [...applied].every(
          ([target, hash]) =>
            hash === initial.get(target) ||
            changes.some((item) => item.target === target && item.after === hash),
        )
      );
    },
    revalidate,
    respond(rpcId: string, allow: boolean) {
      if (!allow) {
        if (pending?.proposal.rpcId === rpcId) pending = undefined;
        return;
      }
      if (!pending?.allowed || !pending.details || pending.proposal.rpcId !== rpcId) denied();
      revalidate();
      const { proposal: p, details, permitUntil } = pending;
      pending = undefined;
      const file = inside(tree.work, p.path);
      // Inherit the RX work ACL. Never follow a client-selected output link.
      const temp = join(tree.work, randomUUID());
      writeFileSync(temp, p.text, { flag: "wx" });
      try {
        check();
        if (permitUntil !== undefined && Date.now() >= permitUntil) denied();
        renameSync(temp, file);
        applied.set(details.target.id, sha(Buffer.from(p.text)));
      } finally {
        if (existsSync(temp)) unlinkSync(temp);
      }
    },
  };
}
export type Inspection = ReturnType<typeof inspectWrites>;
