import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import type { RealtimeFanout } from "@rakazo/adapter-kit";
import type { Scope, StreamFrame } from "@rakazo/contracts/stage-a";
import { StreamFrameSchema } from "@rakazo/contracts/stage-a";
import { audienceKey } from "../live/relay.js";
// Route by a digest, authenticate the audience, and keep text out of notification payloads.
export function streamChannel(bus: RealtimeFanout, key: string) {
  const derive = (label: string) =>
    createHmac("sha256", key)
      .update("stage-a/v1/" + label)
      .digest();
  const route = (scope: Scope, id: string) =>
    derive("topic/" + audienceKey(scope, id)).toString("hex");
  return {
    async publish(scope: Scope, frame: StreamFrame) {
      const topic = route(scope, frame.turnId);
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", derive("frame/" + topic), nonce);
      const body = Buffer.concat([
        cipher.update(JSON.stringify(StreamFrameSchema.parse(frame))),
        cipher.final(),
      ]);
      await bus.publish(
        topic,
        Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64"),
      );
    },
    listen(scope: Scope, id: string, accept: (f: StreamFrame) => void) {
      const topic = route(scope, id);
      return bus.subscribe(topic, (value) => {
        try {
          const b = Buffer.from(value, "base64");
          const cipher = createDecipheriv(
            "aes-256-gcm",
            derive("frame/" + topic),
            b.subarray(0, 12),
          );
          cipher.setAuthTag(b.subarray(12, 28));
          const text = Buffer.concat([cipher.update(b.subarray(28)), cipher.final()]).toString();
          const frame = StreamFrameSchema.parse(JSON.parse(text));
          if (frame.turnId === id) accept(frame);
        } catch {
          return;
        }
      });
    },
  };
}
