// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { rpcTransport } from "../query/rpc";
import { fetchArtifactBytes } from "./artifact-open";

vi.mock("../query/rpc", () => ({ rpcTransport: { fetch: vi.fn() } }));
it("requests binary with cancellation, accepts an old server once and never retries denial", async () => {
  const fetch = vi.mocked(rpcTransport.fetch);
  const ctrl = new AbortController();
  const read = () => fetchArtifactBytes({ botId: "bot" }, "file", ctrl.signal);
  fetch.mockResolvedValueOnce(
    new Response(new Uint8Array([0, 255]), {
      headers: { "content-type": "application/octet-stream" },
    }),
  );
  expect(Array.from(await read())).toEqual([0, 255]);
  const [req, options] = fetch.mock.calls[0]!;
  expect(req.headers.get("accept")).toBe("application/octet-stream");
  expect(await req.json()).toEqual({ json: { botId: "bot", artifactId: "file" } });
  expect(options.signal).toBe(ctrl.signal);
  fetch.mockResolvedValueOnce(Response.json({ json: { contentBase64: "YWJj" } }));
  expect(new TextDecoder().decode(await read())).toBe("abc");
  fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(read()).rejects.toThrow();
  ctrl.abort();
  await expect(read()).rejects.toMatchObject({ name: "AbortError" });
  expect(fetch).toHaveBeenCalledTimes(3);
});
