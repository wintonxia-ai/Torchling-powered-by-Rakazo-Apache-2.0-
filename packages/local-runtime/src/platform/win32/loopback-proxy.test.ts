import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import { loopbackProxy } from "./loopback-proxy.js";

it("validates every hop, prevents DNS drift and never relays bearer credentials", async () => {
  const mock = createServer((req, res) => {
    if (req.headers.authorization) res.writeHead(500);
    else if (req.url === "/redirect")
      res.writeHead(302, { location: "https://other.example/result" });
    else if (req.url === "/bad") res.writeHead(302, { location: "http://169.254.169.254/" });
    res.end("ok");
  }).listen(0, "127.0.0.1");
  await once(mock, "listening");
  const addr = mock.address();
  if (!addr || typeof addr === "string") throw Error();
  const stop = vi.fn(),
    hops: string[] = [];
  let ips = ["93.184.216.34"];
  const proxy = await loopbackProxy(
    {
      runId: "r",
      origins: ["https://engine.example", "https://other.example"],
      expiresAt: Date.now() + 10000,
    },
    stop,
    {
      resolve: async () => ips,
      async send({ url, address, signal }) {
        hops.push(address);
        const res = await fetch("http://127.0.0.1:" + addr.port + url.pathname, {
          redirect: "manual",
          signal,
        });
        return {
          status: res.status,
          location: res.headers.get("location") ?? undefined,
          body: Buffer.from(await res.text()),
        };
      },
    },
  );
  const send = async (target: string, bearer = proxy.token) =>
    (await fetch(proxy.url, { headers: { authorization: "Bearer " + bearer, "x-target": target } }))
      .status;
  try {
    const origin = "https://engine.example";
    expect(await proxy.relay(origin + "/redirect")).toEqual({
      status: 200,
      body: Buffer.from("ok"),
    });
    expect(hops).toEqual([...ips, ...ips]);
    expect(await send(origin + "/bad")).toBe(403);
    expect(await send(origin, "fake")).toBe(403);
    for (const url of [
      "https://localhost",
      "https://127.0.0.1",
      "https://engine.example:8080",
      "https://engine.example.evil",
      "http://engine.example",
      "https://name@engine.example",
      "https://[::1]",
    ])
      expect(await send(url)).toBe(403);
    for (const ip of [
      "127.0.0.1",
      "10.0.0.1",
      "172.16.1.1",
      "169.254.169.254",
      "100.100.100.200",
      "192.168.0.1",
      "168.63.129.16",
      "::ffff:127.0.0.1",
      "fc00::1",
    ]) {
      ips = ["93.184.216.34", ip];
      expect(await send(origin)).toBe(403);
    }
    expect(hops).toHaveLength(3);
  } finally {
    proxy.close();
    mock.close();
  }
  expect(stop).toHaveBeenCalledOnce();
  expect(proxy.signal.aborted).toBe(true);
  expect(proxy.check).toThrow();
});
it("expires a short lease and freezes even without another request", async () => {
  const stop = vi.fn();
  const proxy = await loopbackProxy(
    { runId: "lease", origins: ["https://engine.example"], expiresAt: Date.now() + 100 },
    stop,
  );
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
  expect(proxy.check).toThrow();
});
