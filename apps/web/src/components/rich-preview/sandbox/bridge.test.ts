// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { mountSandbox, protocol, validResult } from "./bridge";

afterEach(() => {
  vi.unstubAllEnvs();
  document.body.replaceChildren();
});
function connect() {
  vi.stubEnv("RAKAZO_PREVIEW_ORIGIN", "https://sandbox.invalid");
  const abort = new AbortController();
  const read = vi.fn(async () => new Uint8Array([4, 5]).buffer);
  const fail = vi.fn(),
    result = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const meta = {
    ext: "zip",
    size: 100,
    label: "https://files.invalid/private",
    mime: "application/zip",
    scopeToken: "forbidden",
  };
  mountSandbox(root, { id: "formats", meta, src: { read }, signal: abort.signal, fail, result });
  const frame = root.querySelector("iframe")!;
  const nonce = frame.src.split("#")[1];
  const postMessage = vi.fn(),
    close = vi.fn();
  const port = { postMessage, close, onmessage: undefined } as unknown as MessagePort;
  function hello(source: Window | null, challenge = nonce) {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: "hello", challenge, protocol },
        source,
        origin: "null",
        ports: [port],
      }),
    );
  }
  function send(data: object) {
    const session = postMessage.mock.calls[0]?.[0].session;
    port.onmessage?.(new MessageEvent("message", { data: { session, protocol, ...data } }));
  }
  return { frame, hello, postMessage, send, abort, read, fail, close, result };
}
it("binds exactly one child window and challenge and transfers only sanitized metadata and the requested segment", async () => {
  const { frame, hello, postMessage, send, abort, read, close, result } = connect();
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  expect(frame.hasAttribute("credentialless")).toBe(true);
  expect(frame.src).not.toContain("private");
  hello(window);
  hello(frame.contentWindow, "wrong");
  expect(postMessage).not.toHaveBeenCalled();
  hello(frame.contentWindow);
  hello(frame.contentWindow);
  expect(postMessage).toHaveBeenCalledOnce();
  expect(postMessage.mock.calls[0]?.[0].meta).toEqual({
    size: 100,
    label: "预览.zip",
    mime: "application/zip",
    ext: "zip",
  });
  send({ seq: 1, type: "read", offset: 98, length: 2 });
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2));
  expect(read).toHaveBeenCalledWith(98, 2, expect.anything());
  const [packet, transfer] = postMessage.mock.calls[1]!;
  expect(transfer[0]).toBe(packet.bytes);
  send({
    seq: 2,
    type: "result",
    value: { kind: "text", text: "line", truncated: false, page: 1 },
  });
  expect(result).toHaveBeenCalledOnce();
  abort.abort();
  expect(close).toHaveBeenCalledOnce();
  expect(frame.isConnected).toBe(false);
});
it("shuts down on a replay and sends no later results", async () => {
  const { frame, hello, send, fail, close } = connect();
  hello(frame.contentWindow);
  send({ seq: 1, type: "ready" });
  send({ seq: 1, type: "ready" });
  await vi.waitFor(() => expect(fail).toHaveBeenCalledOnce());
  expect(frame.isConnected).toBe(false);
  expect(close).toHaveBeenCalledOnce();
});
it("rejects excessive text and files disguised as PNG", () => {
  expect(validResult({ kind: "text", page: 1, text: "汉".repeat(90000), truncated: false })).toBe(
    false,
  );
  expect(validResult({ kind: "png", width: 2, height: 2, bytes: new ArrayBuffer(54) })).toBe(false);
});
