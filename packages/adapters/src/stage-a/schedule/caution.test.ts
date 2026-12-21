import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { multiPositionAfterTool as ex } from "@rakazo/contracts/stage-a/fixtures";
import { expect, it } from "vitest";
import { planSteps } from "./planner.js";
import { ample, ctx, group, levels5, state, work } from "./samples.js";
import { buildStepRequest } from "./step-request.js";

const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const candidates = [work("required-1"), ...group("regression")];
const fixed = {
  ctx,
  template: ex.step,
  model: ctx.selectedModel,
  capacity: ample,
  candidates,
  phase: { ...state, phase: "phase1" as const },
};
it.each(levels5)("RT-06 caution %i executes selected local checks", (caution) => {
  const p = planSteps(ctx, { caution }, candidates, ample, fixed.phase);
  const expected = [
    "required-1",
    ...group("regression")
      .slice(0, caution / 25)
      .map((w) => w.id),
  ];
  expect(p.chosen).toEqual(expected);
  const request = buildStepRequest(ex.step.layers, ex.step.tools);
  expect(request).toEqual(ex.step);
  const receipts = p.chosen.map((id) => {
    const command = ["scripts/stage-a/schedule/case.mjs", id];
    const start = performance.now();
    const output = execFileSync(process.execPath, command, {
      encoding: "utf8",
      input: JSON.stringify(request),
      windowsHide: true,
    }).trim();
    expect(output).toEqual(`${id} PASS`);
    return {
      id,
      command: `node ${command.join(" ")}`,
      output,
      elapsedMs: Math.ceil(performance.now() - start),
      calls: 1,
      fixtureCostMicros: "2",
    };
  });
  process.stdout.write(
    "A3_CAUTION " +
      JSON.stringify({
        fixed: hash(fixed),
        wire: hash(request),
        caution,
        mandatory: ["required-1"],
        extra: p.chosen.slice(1),
        receipts,
        elapsedMs: receipts.reduce((n, r) => n + r.elapsedMs, 0),
        fixtureCostMicros: p.reserved.costMicros,
        currency: p.reserved.currency,
        providerCost: null,
      }) +
      "\n",
  );
});
