import type { Scope, StatusFrame } from "@rakazo/contracts/stage-a";
import { DecimalSchema, IdSchema, StatusFrameSchema } from "@rakazo/contracts/stage-a";
import { z } from "zod";
export const statusPath = "/api/v1/torchling/stage-a/status";
const request = z.strictObject({
  subscriptionId: IdSchema,
  lastAck: DecimalSchema,
  spaceId: IdSchema.optional(),
});
export interface StatusPort {
  origin: string;
  session(req: Request): Promise<string | null>;
  authorize(session: string, id: string, space?: string): Promise<Scope | null>;
  subscribe(
    scope: Scope,
    id: string,
    lastAck: string,
    signal: AbortSignal,
  ): AsyncIterable<StatusFrame>;
}
export async function subscribe(
  port: StatusPort,
  req: Request,
  payload: unknown,
  signal: AbortSignal,
  send: (frame: StatusFrame) => void,
) {
  const input = request.parse(payload);
  const url = new URL(req.url);
  if (url.pathname !== statusPath || url.search || req.headers.get("origin") !== port.origin)
    throw Error("来源无效");
  const session = await port.session(req);
  const { subscriptionId: id, lastAck, spaceId } = input;
  const scope = session && (await port.authorize(session, id, spaceId));
  if (
    !scope ||
    !session ||
    !scope.orgId ||
    !scope.spaceId ||
    (spaceId && spaceId !== scope.spaceId)
  )
    throw Object.assign(Error("订阅未授权"), { name: "SubscriptionDenied" });
  let ack = BigInt(lastAck),
    epoch = 0n;
  for await (const raw of port.subscribe(scope, id, lastAck, signal)) {
    const frame = StatusFrameSchema.parse(raw);
    if (frame.subscriptionId !== id) throw Error("订阅已切换");
    signal.throwIfAborted();
    if (frame.kind === "revoked") {
      if (BigInt(frame.accessEpoch) > epoch) epoch = BigInt(frame.accessEpoch);
      if (BigInt(frame.seq) > ack) ack = BigInt(frame.seq);
      send(frame);
      if (frame.domain === "conversation") return;
      continue;
    }
    const current =
      (await port.session(req)) === session && (await port.authorize(session, id, spaceId));
    signal.throwIfAborted();
    if (!current || JSON.stringify(scope) !== JSON.stringify(current)) {
      send({
        kind: "revoked",
        subscriptionId: id,
        accessEpoch: String(epoch + 1n),
        seq: String(ack + 1n),
        domain: "conversation",
      });
      return;
    }
    if (BigInt(frame.accessEpoch) < epoch || BigInt(frame.seq) < ack) continue;
    if (frame.kind !== "snapshot") {
      if (BigInt(frame.seq) === ack) continue;
      if (BigInt(frame.seq) !== ack + 1n)
        throw Object.assign(Error("请恢复订阅"), { name: "SubscriptionGap" });
    }
    epoch = BigInt(frame.accessEpoch);
    ack = BigInt(frame.seq);
    send(frame);
  }
}
