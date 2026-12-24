import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { once } from "node:events";
import { createServer, request as requestLocal } from "node:http";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { performance } from "node:perf_hooks";
import { digest } from "../../transport/protocol.js";

const excluded = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
  ["168.63.129.16", 32],
] as const)
  excluded.addSubnet(address, bits);

function denied(): never {
  throw Error("egress_denied");
}
function destination(text: string) {
  const url = new URL(text);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    url.port ||
    isIP(url.hostname) ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) ||
    /(^|\.)(localhost|local|internal|home|arpa|lan|metadata)$/.test(url.hostname)
  )
    denied();
  return url;
}
type Hop = { url: URL; address: string; method: "GET" | "POST"; body: Buffer; signal: AbortSignal };
type Reply = { status: number; location?: string; body: Buffer };
type Transport = {
  resolve(host: string): Promise<string[]>;
  send(hop: Hop): Promise<Reply>;
};
const tls: Transport = {
  async resolve(host) {
    return (await lookup(host, { all: true })).map((a) => a.address);
  },
  send({ url, address, method, body, signal }) {
    // Pin the validated IP. Keep the hostname for SNI, certificate and Host verification.
    return new Promise<Reply>((resolve, reject) => {
      const req = request(
        {
          hostname: address,
          port: 443,
          servername: url.hostname,
          rejectUnauthorized: true,
          agent: false,
          path: url.pathname + url.search,
          method,
          signal,
          headers: {
            host: url.hostname,
            "content-type": "application/json",
            "content-length": body.length,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > 4194304) res.destroy(Error("response_limit"));
            else chunks.push(chunk);
          });
          res.once("error", reject);
          res.once("end", () =>
            resolve({
              status: res.statusCode ?? 502,
              location: res.headers.location,
              body: Buffer.concat(chunks),
            }),
          );
        },
      );
      req.once("error", reject);
      req.end(body);
    });
  },
};
export type EgressGrant = { runId: string; origins: readonly string[]; expiresAt: number };
// Broker protocol, not a CONNECT tunnel. The AppContainer has zero network
// capabilities. Only the host owns this short-lived bearer and calls the relay.
export async function loopbackProxy(
  grant: EgressGrant,
  stop: () => void,
  transport: Transport = tls,
) {
  const origins = new Set(grant.origins);
  const ttl = grant.expiresAt - Date.now(),
    end = performance.now() + ttl,
    expires = grant.expiresAt;
  if (
    !grant.runId ||
    !Number.isSafeInteger(ttl) ||
    ttl <= 0 ||
    ttl > 120000 ||
    !origins.size ||
    origins.size > 16
  )
    denied();
  for (const origin of origins) if (destination(origin).origin !== origin) denied();
  const token = randomBytes(32).toString("base64url"),
    controller = new AbortController();
  const { signal } = controller;
  const server = createServer({ maxHeaderSize: 4096 }, async (req, res) => {
    try {
      check();
      const method = req.method;
      if (
        req.url !== "/relay" ||
        req.headers.authorization !== "Bearer " + token ||
        req.headers.origin ||
        typeof req.headers["x-target"] !== "string" ||
        (method !== "GET" && method !== "POST")
      )
        denied();
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 1048576) denied();
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      if (method === "GET" && body.length) denied();
      let url = destination(req.headers["x-target"]);
      for (let i = 0; i < 5; i++) {
        check();
        if (!origins.has(url.origin)) denied();
        const answers = await transport.resolve(url.hostname);
        const address = answers[0];
        if (!address || answers.some((ip) => isIP(ip) !== 4 || excluded.check(ip))) denied();
        check();
        const reply = await transport.send({ url, address, method, body, signal });
        check();
        if (reply.status >= 300 && reply.status < 400) {
          if (!reply.location || method !== "GET") denied();
          url = destination(new URL(reply.location, url).href);
          continue;
        }
        res.writeHead(reply.status, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        res.end(reply.body);
        return;
      }
      denied();
    } catch {
      res.writeHead(403);
      res.end();
    }
  });
  function check() {
    if (signal.aborted || !server.listening || Date.now() >= expires || performance.now() >= end) {
      close();
      denied();
    }
  }
  function close() {
    if (signal.aborted) return;
    clearTimeout(timer);
    controller.abort();
    server.close();
    server.closeAllConnections();
    stop();
  }
  const timer = setTimeout(close, ttl);
  timer.unref();
  server.on("connect", (_, socket) => socket.destroy());
  server.on("upgrade", (_, socket) => socket.destroy());
  server.on("close", close);
  server.on("error", close);
  server.listen({ host: "127.0.0.1", port: 0, exclusive: true });
  await once(server, "listening");
  check();
  const address = server.address();
  if (!address || typeof address === "string") {
    close();
    denied();
  }
  const url = "http://127.0.0.1:" + address.port + "/relay";
  function relay(target: string, body?: Buffer) {
    check();
    if (body && body.length > 1048576) denied();
    return new Promise<Reply>((resolve, reject) => {
      const local = requestLocal(
        url,
        {
          signal,
          agent: false,
          method: body ? "POST" : "GET",
          headers: {
            authorization: "Bearer " + token,
            "x-target": target,
            "content-length": body?.length ?? 0,
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.once("error", reject);
          response.once("end", () =>
            resolve({ status: response.statusCode ?? 502, body: Buffer.concat(chunks) }),
          );
        },
      );
      local.once("error", reject);
      local.end(body);
    });
  }
  return {
    url,
    relay,
    token,
    check,
    close,
    signal,
    policyDigest: digest([grant.runId, [...origins].sort(), expires]),
  };
}
export type EgressProxy = Awaited<ReturnType<typeof loopbackProxy>>;
