import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { StatusFrame, StreamFrame } from "@rakazo/contracts/stage-a";
import { StatusFrameSchema, StreamFrameSchema } from "@rakazo/contracts/stage-a";
import { WebSocketServer } from "ws";

function rejectUpgrade(socket: Duplex, status: "401 Unauthorized" | "403 Forbidden") {
  socket.once("error", () => socket.destroy());
  socket.end(
    `HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\nCache-Control: no-store\r\n\r\n`,
    () => socket.destroy(),
  );
}
type Handler = (
  req: Request,
  message: unknown,
  signal: AbortSignal,
  send: (frame: StatusFrame) => void,
) => Promise<void>;
export function statusUpgrade(
  origin: string,
  session: (req: Request) => Promise<string | null>,
  handler: Handler,
) {
  const server = new WebSocketServer({
    noServer: true,
    maxPayload: 2048,
    perMessageDeflate: false,
  });
  return async (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = "/api/v1/torchling/stage-a/status";
    if (req.url !== url) return false;
    if (!req.headers.cookie || req.headers.origin !== origin || req.method !== "GET") {
      rejectUpgrade(socket, !req.headers.cookie ? "401 Unauthorized" : "403 Forbidden");
      return true;
    }
    const request = new Request(new URL(url, origin), {
      headers: { origin, cookie: req.headers.cookie ?? "" },
    });
    if (!(await session(request))) {
      rejectUpgrade(socket, "401 Unauthorized");
      return true;
    }
    server.handleUpgrade(req, socket, head, (ws) => {
      const ac = new AbortController();
      ws.once("close", () => ac.abort());
      ws.once("error", () => {
        ac.abort();
        ws.terminate();
      });
      let attached = false;
      ws.on("message", (data, binary) => {
        if (attached || binary) return ws.close(1002);
        attached = true;
        try {
          void handler(request, JSON.parse(data.toString()), ac.signal, (frame) => {
            if (ws.bufferedAmount > 65536) {
              ws.close(1013);
              return;
            }
            if (!ac.signal.aborted) ws.send(JSON.stringify(StatusFrameSchema.parse(frame)));
          }).then(
            () => ws.close(),
            (e: unknown) => {
              const name = e instanceof Error ? e.name : "";
              if (name === "SubscriptionDenied") ws.close(1008, "denied");
              else if (name === "SubscriptionGap") ws.close(1012, "resync");
              else ws.close(1011, "reconnect");
            },
          );
        } catch {
          ws.close(1002);
        }
      });
    });
    return true;
  };
}
// Only subscribe after the server has bound the audience. Listen before snapshot to close the race.
export async function* afterCommit<T extends StreamFrame | StatusFrame>(
  signal: AbortSignal,
  attach: (push: (v: T) => void) => () => void,
  snapshot: () => Promise<readonly T[]>,
) {
  let wake: (() => void) | undefined,
    closed = false;
  const queue: T[] = [];
  const revoked = new Map<string, T>();
  const shift = () => {
    const domain = revoked.has("conversation") ? "conversation" : revoked.keys().next().value;
    if (!domain) return queue.shift();
    const frame = revoked.get(domain);
    revoked.delete(domain);
    return frame;
  };
  const end = () => {
    closed = true;
    wake?.();
  };
  const off = attach((value) => {
    if (closed) return;
    if (value.kind === "revoked") {
      queue.length = 0;
      const last = revoked.get(value.domain);
      if (
        !last ||
        BigInt(value.accessEpoch) > BigInt(last.accessEpoch) ||
        (value.accessEpoch === last.accessEpoch && BigInt(value.seq) > BigInt(last.seq))
      )
        revoked.set(value.domain, value);
    } else if (queue.length < 512) queue.push(value);
    else {
      queue.length = 0;
      end();
    }
    wake?.();
  });
  signal.addEventListener("abort", end, { once: true });
  try {
    const pending = snapshot();
    const first = await Promise.race([
      pending,
      new Promise<readonly T[]>((resolve) => {
        wake = () => {
          if (closed || signal.aborted || revoked.size) resolve([]);
        };
        wake();
      }),
    ]);
    wake = undefined;
    for (const item of first) {
      if (closed || signal.aborted || revoked.size) break;
      yield item;
    }
    while (!signal.aborted && !closed) {
      const next = shift();
      if (next) {
        ("turnId" in next ? StreamFrameSchema : StatusFrameSchema).parse(next);
        yield next;
      } else
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
    }
  } finally {
    revoked.clear();
    off();
    signal.removeEventListener("abort", end);
    queue.length = 0;
  }
}
