import type { Scope, StreamFrame } from "@rakazo/contracts/stage-a";
import { IdSchema, StreamFrameSchema } from "@rakazo/contracts/stage-a";
import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
export type StreamAccess = { scope: Scope; epoch: string; messageId: string };
export interface StreamPort {
  origin: string;
  authorize(request: Request, turnId: string): Promise<StreamAccess | null>;
  read(
    grant: StreamAccess,
    turn: string,
    after: string,
    signal: AbortSignal,
  ): AsyncIterable<StreamFrame>;
}
export function mountStream(app: Hono, port: StreamPort) {
  app.get("/api/v1/torchling/stage-a/turns/:turnId/stream", async (c) => {
    c.header("Cache-Control", "private, no-store, no-transform");
    c.header("X-Accel-Buffering", "no");
    const req = c.req.raw,
      turn = c.req.param("turnId");
    if (
      new URL(req.url).search ||
      !IdSchema.safeParse(turn).success ||
      (req.headers.get("origin") && req.headers.get("origin") !== port.origin)
    )
      return c.body(null, 403);
    const initial = await port.authorize(req, turn);
    if (!initial) return c.body(null, 403);
    const last = req.headers.get("last-event-id");
    if (last && (!last.startsWith(turn + ":") || !/^\d{1,20}$/.test(last.slice(turn.length + 1))))
      return c.body(null, 400);
    let seq = last ? BigInt(last.slice(turn.length + 1)) : 0n;
    return streamSSE(c, async (s) => {
      const ac = new AbortController();
      s.onAbort(() => ac.abort());
      try {
        for await (const raw of port.read(initial, turn, String(seq), ac.signal)) {
          const frame = StreamFrameSchema.parse(raw);
          const current = await port.authorize(req, turn);
          if (
            !current ||
            current.epoch !== initial.epoch ||
            current.messageId !== initial.messageId ||
            JSON.stringify(current.scope) !== JSON.stringify(initial.scope) ||
            frame.accessEpoch !== current.epoch ||
            frame.messageId !== initial.messageId ||
            frame.turnId !== turn
          ) {
            await s.writeSSE({ event: "revoked", data: "conversation" });
            return;
          }
          if (BigInt(frame.seq) <= seq) continue;
          if (BigInt(frame.seq) !== seq + 1n) {
            await s.writeSSE({ event: "snapshot", data: "reload" });
            return;
          }
          ac.signal.throwIfAborted();
          await s.writeSSE({
            id: turn + ":" + frame.seq,
            event: frame.kind,
            data: JSON.stringify(frame),
          });
          seq++;
          if (frame.kind !== "delta") return;
        }
      } finally {
        ac.abort();
      }
    });
  });
}
