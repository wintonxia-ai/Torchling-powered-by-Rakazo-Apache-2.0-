import { dispatch, mountRouter } from "../../stage-a/intent/dispatch.js";
import {
  effectPort,
  external,
  forwardData,
  requireApproval,
} from "../../stage-a/intent/effects.js";
import {
  assertEvidence,
  criteria,
  reviewPort,
  reviseCurrent,
} from "../../stage-a/intent/review.js";
import { routePort } from "../../stage-a/intent/route.js";
import { evidencePacket, skillPort } from "../../stage-a/intent/skill-read.js";
import { windowPort } from "../../stage-a/intent/window.js";

export { roleRequest, roleTurnMain } from "./role-model.js";
export const runTorchlingTurn = Object.assign(dispatch, {
  intent: Object.freeze({
    mountRouter,
    reviewPort,
    reviseOnce: reviseCurrent,
    criteria,
    assertEvidence,
    routePort,
    skillPort,
    windowPort,
    effectPort,
    external,
    forwardData,
    requireApproval,
    evidencePacket,
  }),
});
