import type { Lease } from "@rakazo/contracts/stage-a";
import { multiPositionAfterTool } from "@rakazo/contracts/stage-a/fixtures";
import type { Dispatch, Frame, Identity } from "../transport/protocol.js";
import { digest, dispatchDigest } from "../transport/protocol.js";
export const identity: Identity = {
  orgId: "o",
  spaceId: "s",
  userId: "u",
  botId: "b",
  workspace: "w",
  deviceId: "dev",
  installationId: "i",
  engine: "e",
  accountRef: "a",
  bindingId: "bid",
  bindingRevision: "2",
  version: "1",
};
export const live: Lease = {
  bindingId: "bid",
  bindingRevision: "2",
  installationId: "i",
  accountRef: "a",
  deviceId: "dev",
  scopeDigest: digest(identity),
  expiresAt: "2060-01-01T00:00:00Z",
  fence: "9007199254740993",
};
export const header = { runId: "r", deviceId: "dev", connectionId: "cx", v: 1 as const };
export function command(changes: Partial<Dispatch> = {}): Dispatch {
  const frame: Dispatch = {
    ...header,
    kind: "dispatch",
    commandId: "c",
    operationId: "op",
    workId: "w",
    requestId: "req",
    dispatchId: "d",
    step: multiPositionAfterTool.initial,
    lease: live,
    spec: { id: "spec", rev: "1", digest: digest("spec") },
    digest: digest("empty"),
    ...changes,
  };
  return { ...frame, digest: dispatchDigest(frame) };
}
export function event(seq: number): Frame<"event"> {
  return {
    ...header,
    kind: "event",
    code: "ok",
    eventId: `v${seq}`,
    seq: String(seq),
    fence: live.fence,
    payload: { id: "ref", rev: "1", digest: digest(seq) },
  };
}
