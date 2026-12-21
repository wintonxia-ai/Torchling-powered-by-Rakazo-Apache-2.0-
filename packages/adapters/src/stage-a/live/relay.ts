import type { Scope, StatusFrame, StreamFrame } from "@rakazo/contracts/stage-a";
import { StatusFrameSchema, StreamFrameSchema } from "@rakazo/contracts/stage-a";
import { afterCommit } from "./fanout.js";
// Bus keys are server-derived, never selected directly by a remote client.
// Committed history is stored by the owner of the original turn, never here.
export interface CommittedBus {
  listen(key: string, push: (frame: StreamFrame | StatusFrame) => void): () => void;
  publish(key: string, frame: StreamFrame | StatusFrame): Promise<void>;
}
export function audienceKey(scope: Scope, stream: string) {
  return JSON.stringify([
    scope.orgId,
    scope.spaceId,
    scope.userId,
    scope.channel,
    scope.threadId,
    scope.botId,
    stream,
  ]);
}
export function relay(bus: CommittedBus) {
  return {
    publish(scope: Scope, frame: StreamFrame) {
      return bus.publish(audienceKey(scope, frame.turnId), StreamFrameSchema.parse(frame));
    },
    status(scope: Scope, frame: StatusFrame) {
      return bus.publish(audienceKey(scope, frame.subscriptionId), StatusFrameSchema.parse(frame));
    },
    stream(
      scope: Scope,
      id: string,
      signal: AbortSignal,
      snapshot: () => Promise<readonly StreamFrame[]>,
    ) {
      return afterCommit<StreamFrame>(
        signal,
        (push) =>
          bus.listen(audienceKey(scope, id), (v) => {
            if ("turnId" in v && v.turnId === id) push(StreamFrameSchema.parse(v));
          }),
        snapshot,
      );
    },
    subscribe(
      scope: Scope,
      id: string,
      signal: AbortSignal,
      snapshot: () => Promise<readonly StatusFrame[]>,
    ) {
      return afterCommit<StatusFrame>(
        signal,
        (push) =>
          bus.listen(audienceKey(scope, id), (v) => {
            if ("subscriptionId" in v && v.subscriptionId === id) push(StatusFrameSchema.parse(v));
          }),
        snapshot,
      );
    },
  };
}
