import type { Pool } from "@rakazo/db";
import { companyWorkspaceOrg, currentDbContext } from "@rakazo/db";
import { closedHosts, requireHost } from "./dispatch.js";
import type { ExecutionCommand, ExecutionResult } from "./model.js";
import { checkedSnapshot, command, id, refuse } from "./model.js";
import { reviewReceipt } from "./receipt.js";

export type { ExecutionCommand, ExecutionResult } from "./model.js";

// No write opcode exists for a child grant, route switch or runtime report.
// These must still lock and reauthorize the original order before a decision.
function parameters(input: ExecutionCommand) {
  const reserve = input.kind === "reserve" ? input : null;
  const local = reserve?.path === "orca_local" ? reserve : null;
  const pin = input.kind === "unknown" || input.kind === "dispatch" ? input : null;
  const write = reserve ?? (pin?.kind === "unknown" ? pin : null);
  return [
    input.workId,
    input.expectedRevision,
    write?.kind ?? (pin ? "preflight" : "read"),
    write?.requestId ?? null,
    reserve?.path ?? null,
    local?.deviceId ?? null,
    local?.bindingId ?? null,
    local?.bindingVersion ?? null,
    pin?.routeId ?? null,
    pin?.generation ?? null,
    pin?.fence ?? null,
    pin?.attemptId ?? null,
  ];
}

export async function recordExecution(
  pool: Pool,
  sessionId: string,
  input: ExecutionCommand,
): Promise<ExecutionResult> {
  if (process.env.NODE_ENV !== "test" || process.env.TORCHLING_ISOLATED_DRAFTS !== "1")
    refuse("FORBIDDEN");
  const org = companyWorkspaceOrg();
  const tenant = currentDbContext();
  if (
    !org?.trim() ||
    tenant?.kind !== "tenant" ||
    !tenant.spaceId ||
    !tenant.userId ||
    !id.safeParse(sessionId).success
  )
    refuse("FORBIDDEN");
  const parsed = command.safeParse(input);
  if (!parsed.success) refuse("INVALID_INPUT");
  const data = parsed.data;
  const { spaceId, userId } = tenant;
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await tx.query("SET LOCAL lock_timeout='1s'");
    const { rows } = await tx.query<{ value: unknown }>(
      "SELECT torchling_governance.execution_record($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) AS value",
      [org, spaceId, userId, sessionId, ...parameters(data)],
    );
    const state = checkedSnapshot(rows[0]?.value, data);
    const { workId, revision, replayed, attemptId, route } = state;
    // T17 still has only a lead. Never infer a child grant from that row.
    if (data.kind === "child") refuse("NO_CHILD_ASSIGNMENT");
    if (data.kind === "dispatch") {
      // K2: preflight reacquired the order and all original authority locks.
      // No independently authenticated host or durable task sink is installed.
      return requireHost(state, closedHosts, null);
    }
    if (data.kind === "receipt") {
      // There is no independent credential or evidence reader yet. Do not
      // resolve an evidence reference against user input or a test fixture.
      reviewReceipt({ ...state, org, spaceId, evidenceId: data.evidenceId }, null);
    }
    const result: ExecutionResult = {
      workId,
      revision,
      replayed,
      attemptId,
      route: route && {
        routeId: route.routeId,
        generation: route.generation,
        fence: route.fence,
        path: route.path,
        state: route.state,
      },
      runtimeEnabled: false,
      receipt: null,
    };
    await tx.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await tx.query("ROLLBACK");
    } catch (rollbackError) {
      discard = true;
      throw new AggregateError([error, rollbackError], "Execution rollback failed");
    }
    if (error instanceof Error && "code" in error) {
      if (error.code === "40001" || error.code === "40P01" || error.code === "55P03")
        refuse("BUSY");
      if (
        error.code === "23505" &&
        "constraint" in error &&
        error.constraint === "execution_route_open_uq"
      )
        refuse("ROUTE_OCCUPIED");
    }
    throw error;
  } finally {
    tx.release(discard);
  }
}
