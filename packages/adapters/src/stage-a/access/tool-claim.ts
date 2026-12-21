import { isDeepStrictEqual } from "node:util";
import type { PermissionFourLayerCheck, StageATx } from "@rakazo/contracts/stage-a";
import { assertRunCanWriteHistory } from "@rakazo/db";
import { claimApprovedEffect, claimIntendedEffect } from "../../approvals/approval-effect.js";
import type { RunContext } from "../../runs/assembly/run-context.js";
import { runLeaseFor } from "../../runs/assembly/run-messages.js";
import type { ToolCall } from "../../runs/tools/run-tool-gate.js";
import type { AuthorizedTurn } from "./dispatch-guard.js";
import { toolDecision } from "./dispatch-guard.js";

// Keep this closure on the call. Deferred claims (including secret entry) must not
// fall back to the legacy claim path after leaving the turn's async scope.
export function toolCommitGuard(
  ctx: RunContext,
  access: AuthorizedTurn,
  initial: PermissionFourLayerCheck,
) {
  const authorized = async (call: ToolCall, handle?: StageATx) => {
    const last = await toolDecision(
      access,
      call.name,
      call.args,
      call.executionId,
      "commit",
      handle,
    );
    ctx.context.signal.throwIfAborted();
    return (
      last?.allowed === true &&
      last.actorMode === initial.actorMode &&
      isDeepStrictEqual(last.action, initial.action)
    );
  };
  const claim = async (call: ToolCall, id: string, from: "intended" | "approved") => {
    const { deps, runId } = ctx;
    const lease = runLeaseFor(deps, runId);
    const update = from === "approved" ? claimApprovedEffect : claimIntendedEffect;
    return deps.prisma.$transaction(
      async (client) => {
        if (lease) await assertRunCanWriteHistory(client, runId, { lease });
        // The composition root must bind the opaque handle to this client. Facts
        // and revocations synchronize on the same authorization rows.
        const handle = access.bindClaimTransaction?.(client);
        if (!handle) return "denied" as const;
        try {
          if (!(await authorized(call, handle))) return "denied" as const;
          const changed = await update(client, id);
          access.signal.throwIfAborted();
          ctx.context.signal.throwIfAborted();
          return changed;
        } finally {
          access.releaseClaimTransaction?.(handle);
        }
      },
      { isolationLevel: "Serializable" },
    );
  };
  return { authorized, claim };
}
