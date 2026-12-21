import type { StatusFrame } from "@rakazo/contracts/stage-a/dto";
import { StatusFrameSchema } from "@rakazo/contracts/stage-a/dto";

type Domain = Extract<StatusFrame, { kind: "revoked" }>["domain"];
// Use one fence per subscription and domain. A rejoin starts a new subscription.
export function accessFence(
  subscription: string,
  domain: Domain,
  epoch: string,
  clear: () => void,
) {
  const controller = new AbortController();
  return {
    signal: controller.signal,
    accept: (id: string, version: string) =>
      !controller.signal.aborted && id === subscription && version === epoch,
    observe(input: unknown) {
      const frame = StatusFrameSchema.parse(input);
      if (
        frame.subscriptionId !== subscription ||
        frame.kind !== "revoked" ||
        frame.domain !== domain ||
        BigInt(frame.accessEpoch) < BigInt(epoch) ||
        controller.signal.aborted
      )
        return;
      controller.abort();
      clear();
    },
  };
}
