import { multiPositionAfterTool as ex } from "@rakazo/contracts/stage-a/fixtures";
import { completeStep, reserveStep } from "./execution.ts";
import { guardPosition, recordInference } from "./inference-trace.ts";
import { planSteps } from "./planner.ts";
import { ample, op, receipt, state, work } from "./samples.ts";
import { buildStepRequest } from "./step-request.ts";

function project(context, input, ordinal) {
  const pin = context.position;
  const model = buildStepRequest(input.layers, input.tools);
  const proof = guardPosition(
    JSON.stringify({ system: JSON.stringify(model.layers[2]), history: model.layers[6] }),
    pin,
  );
  const observed = { phase: "usage", wireDigest: proof.wireDigest };
  const { inferenceId } = context.trace;
  const record = recordInference(context.trace, observed, null, {
    ...proof,
    expected: pin,
    attempt: inferenceId,
    operationId: "op",
    rootId: context.rootId,
    tokens: ex.debug.metrics.positionTokens,
    provider: { attempt: inferenceId, inferenceId, cacheRead: ordinal === 1 ? 0 : null },
    replyId: "R",
    inferenceId,
    ordinal,
  });
  return { record, observed };
}
async function authorize(deny, log) {
  const pin = ex.after.position;
  const step = work("verify");
  const svc = {
    authorize: async () => {
      if (deny) {
        log.push(`deny/${deny}`);
        if (deny === "appointment") log.push("rejudge");
        return false;
      }
      if (!pin?.locked || !ex.after.permission.allowed) return false;
      log.push(`allow/I2/v${pin.primary.rev}`);
      return true;
    },
    reserve: async () => {
      log.push("reserve/I2");
      return ex.after.identity;
    },
    lock: async () => null,
    settle: async () => {
      log.push("receipt/I2");
      return receipt.receiptRef;
    },
    remember: async () => {
      log.push("posted/I2");
    },
  };
  const signal = new AbortController().signal;
  try {
    const reservation = await reserveStep(
      ex.after,
      planSteps(ex.after, {}, [step], ample, state),
      step,
      op,
      {},
      svc,
      signal,
    );
    await completeStep(ex.after, step, op, reservation, receipt, {}, svc, signal);
  } catch (e) {
    if (deny && e instanceof Error && e.message === "Dispatch refused") return false;
    throw e;
  }

  return true;
}
const outcomes = {};
for (const deny of ["", "tool", "data", "disabled", "ban", "appointment"]) {
  const log = [];
  outcomes[deny] = { ok: await authorize(deny, log), log };
}
process.stdout.write(
  JSON.stringify({
    I1: project(ex.before, ex.initial, 1),
    I2: project(ex.after, ex.step, 2),
    outcomes,
  }),
);
