import { createHash } from "node:crypto";
import type { ExecutionContext, Resources, StepRequest } from "@rakazo/contracts/stage-a";
import { StepRequestSchema, sameRef } from "@rakazo/contracts/stage-a";
import { measurePosition } from "@rakazo/db";
import { append } from "@rakazo/db/stage-a";
import { reference } from "../intent/digest.js";
import type { Work } from "../schedule/planner.js";
import { planSteps } from "../schedule/planner.js";
import { buildStepRequest } from "../schedule/step-request.js";
import type { context, Runtime } from "./tenant.js";
import { transaction } from "./tenant.js";

type Mode = Awaited<ReturnType<typeof context>>["mode"];
// The planner only schedules additional checks. The mandatory wire guard runs for every request.
export async function regression(
  r: Runtime,
  ctx: ExecutionContext,
  step: StepRequest,
  mode: Mode,
  bounds: Resources,
  standardRevision?: string,
) {
  if (!mode) return;
  const bytes = JSON.stringify(step);
  const checks = new Map<string, () => boolean>([
    ["schema", () => JSON.stringify(StepRequestSchema.parse(JSON.parse(bytes))) === bytes],
    [
      "position",
      () =>
        ctx.position
          ? measurePosition(ctx.position.six, ctx.position.limit).contentDigest ===
              ctx.position.contentDigest &&
            JSON.stringify(step.layers[2]) === JSON.stringify(ctx.position.six)
          : step.layers[2] === null,
    ],
    [
      "routing",
      () =>
        !!ctx.selectedModel &&
        ctx.eligibleModels.some((x) => ctx.selectedModel && sameRef(x, ctx.selectedModel)) &&
        new Set(step.tools.map((t) => t.name)).size === step.tools.length,
    ],
    ["roundtrip", () => JSON.stringify(buildStepRequest(step.layers, step.tools)) === bytes],
  ]);
  const catalogue: Work[] = [...checks.keys()].map((id, order) => ({
    id,
    order,
    action: "verify",
    target: id,
    proof: "local",
    source: "runtime",
    priority: 1,
    eligible: true,
    kind: "regression",
    requires: [],
    mandatory: false,
    cases: [id],
    demand: {
      steps: 1,
      slots: 1,
      calls: 0,
      tokens: 0,
      costMicros: "0",
      currency: bounds.currency,
      elapsedMs: 1,
    },
  }));
  const snapshot = planSteps(ctx, mode.dims, catalogue, bounds, {
    revision: mode.revision,
    deadline: ctx.permission.validUntil,
    evidence: [],
    completed: [],
    covered: [],
    prepared: true,
    parallel: true,
    observable: true,
    phase: "phase1",
  });
  const passed: string[] = [];
  for (const id of snapshot.chosen) {
    if (!checks.get(id)?.()) throw Error("附加请求复核未通过");
    passed.push(id);
  }
  const detail = {
    revision: mode.revision,
    standardRevision: standardRevision ?? null,
    platformBytes: Buffer.byteLength(step.layers[0]),
    caution: mode.dims.caution,
    passed,
    groups: passed.length,
    stepSHA256: createHash("sha256").update(bytes).digest("hex"),
    bytes: Buffer.byteLength(bytes),
  };
  await transaction(r.pool, ctx.scope, (db) =>
    append(
      db,
      ctx.scope,
      ctx.trace.runId,
      ctx.trace.inferenceId,
      "step-checked",
      reference(ctx.scope.botId, mode.revision, detail),
      JSON.stringify(detail),
    ),
  );
}
