import type { PositionSixFields } from "@rakazo/contracts/stage-a";
import { multiPositionAfterTool as ex } from "@rakazo/contracts/stage-a/fixtures";
import { measurePosition } from "@rakazo/db";
import { expect } from "vitest";
import { systemSlot } from "../access/position.prompt.js";
import { guardPosition, recordInference } from "../schedule/inference-trace.js";
import { buildStepRequest, checkModelData } from "../schedule/step-request.js";
import { checkBody, encodeConversation } from "./outbound.js";

export function assertOutbound(
  result: { text: string },
  fields?: PositionSixFields,
  procedure?: string,
) {
  expect(Array.from(result.text).length).toBeLessThanOrEqual(1800);
  const [platform, , original, task, skills, memory, history, latest] = ex.initial.layers;
  const six = fields ?? original;
  if (!six || !ex.before.position) throw Error("缺少岗位夹具");
  const { text: slot, ...measurement } = measurePosition(six, 8192);
  const position = { ...ex.before.position, ...measurement, limit: 8192 };
  checkModelData([result.text, six, procedure], null);
  const step = buildStepRequest(
    [
      platform,
      result.text,
      six,
      { ...task, procedure: procedure ?? task.procedure },
      skills,
      memory,
      history,
      latest,
    ],
    [],
  );
  expect(step.layers[2]).toStrictEqual(six);
  const system = systemSlot({ ...ex.before, position }, step);
  expect(system.split(result.text)).toHaveLength(2);
  const body = JSON.stringify({
    messages: [
      { role: "system", content: system },
      { role: "user", content: encodeConversation(step).prompt },
    ],
  });
  expect(system).not.toMatch(/\d{4}-\d\d-\d\dT\d\d:|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/i);
  if (procedure) expect(system.split(JSON.stringify(procedure).slice(1, -1))).toHaveLength(2);
  expect(checkBody(body, step, { api: "openai-completions", tail: [] })).toBe(step);
  const wire = guardPosition(body, position);
  const { metrics } = recordInference(
    ex.before.trace,
    { phase: "sent", wireDigest: wire.wireDigest },
    null,
    {
      ...wire,
      expected: position,
      beforeCompression: position,
      replyId: "reply",
      ordinal: 1,
      inferenceId: ex.before.trace.inferenceId,
      attempt: "first",
      operationId: "read",
      rootId: ex.before.rootId,
      tokens: null,
    },
  );
  expect(metrics).toMatchObject({ injectedText: slot, duplicateCount: 0, compression: "same" });
}
