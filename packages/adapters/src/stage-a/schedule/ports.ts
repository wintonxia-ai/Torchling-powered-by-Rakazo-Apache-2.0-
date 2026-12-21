import type {
  A3Ports,
  DebugRecord,
  ExecutionContext,
  InferenceObservation,
  Ref,
  Scope,
  StageATx,
  StepLayers,
  ToolDefinition,
  Trace,
} from "@rakazo/contracts/stage-a";
import {
  DebugRecordSchema,
  ExecutionContextSchema,
  IdListSchema,
  PersonalitySixDimsSchema,
  RefSchema,
  RejectionSchema,
  ScopeSchema,
  StepCandidateSchema,
  TraceSchema,
} from "@rakazo/contracts/stage-a";
import type { WireProof } from "./inference-trace.js";
import { recordInference } from "./inference-trace.js";
import type { PlanState, Work } from "./planner.js";
import { planSteps } from "./planner.js";
import { buildStepRequest } from "./step-request.js";

export interface Services {
  catalogue: (
    ctx: ExecutionContext,
    signal: AbortSignal,
  ) => Promise<{ work: ReadonlyMap<string, Work>; state: PlanState }>;
  // Validates approved skill bodies, provenance and compressed layers against this step.
  allowed: (layers: StepLayers, signal: AbortSignal) => Promise<boolean>;
  registry: ReadonlyMap<string, ToolDefinition>;
  resolveProof: (
    trace: Trace,
    event: InferenceObservation,
    tx: StageATx,
    signal: AbortSignal,
  ) => Promise<WireProof>;
  append: (
    trace: Trace,
    event: InferenceObservation,
    proof: WireProof,
    data: DebugRecord,
    tx: StageATx,
    signal: AbortSignal,
  ) => Promise<Ref>;
  readDebug: A3Ports["readDebug"];
  saveMode: A3Ports["saveMode"];
}
async function guarded<T>(signal: AbortSignal, run: () => Promise<T>) {
  try {
    signal.throwIfAborted();
    const result = await run();
    signal.throwIfAborted();
    return result;
  } catch {
    return RejectionSchema.parse({
      code: "A3_DENIED",
      reason: "未能核验调度或请求证据",
      nextAction: "重新检查权限、档位及证据",
      safeToRetry: false,
    });
  }
}
export function createSchedulePorts(deps: Services): A3Ports {
  return {
    planSteps: (ctx, dims, candidates, capacity, signal) =>
      guarded(signal, async () => {
        const trusted = ExecutionContextSchema.parse(ctx);
        const { state, work } = await deps.catalogue(trusted, signal);
        const rows = candidates.map((c) => {
          const candidate = StepCandidateSchema.parse(c);
          const row = work.get(candidate.id);
          if (
            !row ||
            row.id !== candidate.id ||
            candidate.mandatory !== row.mandatory ||
            JSON.stringify(row.requires) !== JSON.stringify(candidate.requires)
          )
            throw Error("Untrusted step");
          return row;
        });
        if (rows.length !== work.size) throw Error("Incomplete plan");
        return planSteps(trusted, dims, rows, { ceilings: capacity, state });
      }),
    buildStepRequest: (layers, names, signal) =>
      guarded(signal, async () => {
        const result = buildStepRequest(
          layers,
          IdListSchema.parse(names).map((name) => {
            const tool = deps.registry.get(name);
            if (!tool || name !== tool.name) throw Error("Unregistered tool");
            return tool;
          }),
        );
        if (!(await deps.allowed(result.layers, signal))) throw Error("Untrusted layers");
        return result;
      }),
    recordInference: (trace, observed, usage, tx, signal) =>
      guarded(signal, async () => {
        const t = TraceSchema.parse(trace);
        const proof = await deps.resolveProof(t, observed, tx, signal);
        const data = recordInference(t, observed, usage, proof);
        signal.throwIfAborted();
        return RefSchema.parse(await deps.append(t, observed, proof, data, tx, signal));
      }),
    readDebug: (scope: Scope, turn, id, tx, signal) =>
      guarded(signal, async () => {
        const r = await deps.readDebug(ScopeSchema.parse(scope), turn, id, tx, signal);
        if ("code" in r) return RejectionSchema.parse(r);
        if (r.turnId !== turn || r.inferenceId !== id) throw Error("Unrelated request");
        return DebugRecordSchema.parse(r);
      }),
    saveMode: (scope, dims, source, tx, signal) =>
      guarded(signal, async () =>
        deps.saveMode(
          ScopeSchema.parse(scope),
          PersonalitySixDimsSchema.parse(dims),
          RefSchema.parse(source),
          tx,
          signal,
        ),
      ),
  };
}
