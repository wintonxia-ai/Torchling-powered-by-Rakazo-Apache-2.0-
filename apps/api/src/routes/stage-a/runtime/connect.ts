import type { Gateway } from "../../../torchling/stage-a-gateway/gateway.js";
import { connectPath } from "../../../torchling/stage-a-gateway/gateway.js";

interface Socket {
  on(event: "message", callback: (text: string) => void): void;
  on(event: "close", callback: () => void): void;
  close(code: number): void;
}
// The TLS upgrade handler authenticates the paired device credential and binds a new
// Gateway to this socket. No page session or identity from the body is trusted.
export function attachRuntime(
  path: string,
  tls: boolean,
  socket: Socket,
  gateway: Gateway,
  online?: () => void,
) {
  if (!tls || path !== connectPath) {
    socket.close(1008);
    return;
  }
  let closed = false,
    chain = Promise.resolve();
  socket.on("close", () => {
    closed = true;
    gateway.disconnect();
  });
  socket.on("message", (text) => {
    chain = chain
      .then(async () => {
        if (closed) return;
        if (typeof text !== "string" || Buffer.byteLength(text) > 1048576)
          throw Error("invalid frame");
        const before = gateway.online();
        await gateway.receive(JSON.parse(text));
        if (!closed && !before && gateway.online()) online?.();
        if (closed) gateway.disconnect();
      })
      .catch(() => {
        closed = true;
        gateway.disconnect();
        socket.close(1008);
      });
  });
}
