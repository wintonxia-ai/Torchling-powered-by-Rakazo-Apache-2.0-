import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import { createServer, request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cli, ensure, options } from "./web-gate.mjs";

const runtime = "/v1/runtime/connect";
const upgrade = {
  Connection: "Upgrade",
  Upgrade: "websocket",
  "Sec-WebSocket-Version": "13",
  "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
};
/** @type {Array<[string, number, Record<string, string>?, string?]>} */
const probes = [
  ["/health", 200],
  ["/internal/health", 404],
  ["/ready", 404],
  ["/", 200],
  ["/root.map", 404],
  ["/assets/old.js.map", 404],
  ["/x.css.map.br", 404],
  ["/assets/old.js.map", 404, {}, "HEAD"],
  ["/.env.local", 404],
  ["/stage-a-boot-plan.json", 404],
  [runtime, 401, upgrade],
  [runtime + "?q=1", 400, upgrade],
  [runtime, 400, { ...upgrade, Origin: "https://invalid.invalid" }],
  [runtime, 400, { ...upgrade, Cookie: "probe=1" }],
  [runtime, 400, { ...upgrade, "Sec-WebSocket-Protocol": "probe" }],
  ["/api/devices/pair-exchange", 400, { Cookie: "probe=1" }, "POST"],
];
export async function edgeSmoke(origin, ca) {
  const site = new URL(origin);
  ensure(site.protocol === "https:" && site.origin === origin && !site.username && !site.password);
  ensure(![53134, 54134, 55434, 56134].includes(Number(site.port)));
  const results = [];
  for (const [path, status, headers = {}, method = "GET"] of probes) {
    const result = await new Promise((ok, fail) => {
      const req = request(
        new URL(path, site),
        { agent: false, ca, method, headers, rejectUnauthorized: true, minVersion: "TLSv1.2" },
        (res) => {
          const h = res.headers;
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            if (body.length < 4096) body += chunk.slice(0, 4096);
          });
          res.on("error", fail);
          res.on("end", () => {
            try {
              ensure(res.statusCode === status && !h.location, "unexpected response");
              ensure(
                /^max-age=[1-9]\d*/i.test(h["strict-transport-security"] ?? "") &&
                  h["x-content-type-options"] === "nosniff" &&
                  h["x-frame-options"] === "SAMEORIGIN",
              );
              if (path === "/health") ensure(JSON.parse(body).ok === true);
              if (path === "/") ensure(h["content-security-policy"]);
              if (path.startsWith(runtime) || path.includes("pair-exchange"))
                ensure(/\bno-store\b/i.test(h["cache-control"] ?? ""));
              ok({ method, path, status, securityHeaders: true });
            } catch {
              fail(Error("probe failed"));
            }
          });
        },
      );
      req.setTimeout(8000, () => req.destroy(Error("timeout")));
      req.on("upgrade", (_, socket) => {
        socket.destroy();
        fail(Error("unexpected upgrade"));
      });
      req.on("error", fail);
      req.end();
    });
    results.push(result);
  }
  return results;
}
// Synthetic origin tests the probe client and certificate validation only.
export async function loopback(broken = false) {
  const folder = mkdtempSync(join(tmpdir(), "edge-tls-")),
    key = join(folder, "key"),
    cert = join(folder, "cert");
  let server;
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stdio: "ignore", windowsHide: true, cwd: folder },
    );
    const ca = readFileSync(cert);
    server = createServer({ key: readFileSync(key), cert: ca }, (req, res) => {
      const path = req.url;
      res.setHeader("Strict-Transport-Security", "max-age=31536000");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("X-Frame-Options", "SAMEORIGIN");
      res.setHeader("Content-Security-Policy", "default-src 'self'");
      res.setHeader("Cache-Control", "no-store");
      if (path.startsWith(runtime))
        res.statusCode =
          path !== runtime ||
          req.headers.cookie ||
          req.headers.origin ||
          req.headers["sec-websocket-protocol"]
            ? 400
            : 401;
      else if (path.includes("pair-exchange")) res.statusCode = 400;
      else if (!broken && !["/", "/health"].includes(path)) res.statusCode = 404;
      res.end('{"ok":true}');
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return await edgeSmoke("https://127.0.0.1:" + server.address().port, ca);
  } finally {
    if (server?.listening) {
      server.close();
      await once(server, "close");
    }
    for (const name of [key, cert]) if (existsSync(name)) unlinkSync(name);
    rmdirSync(folder);
  }
}
if (import.meta.main)
  await cli("edge-smoke", async () => {
    const args = options(["origin", "ca"], ["loopback"]);
    ensure(!args.loopback || (!args.origin && !args.ca));
    return {
      loopback: Boolean(args.loopback),
      checks: args.loopback
        ? await loopback()
        : await edgeSmoke(args.origin, args.ca ? readFileSync(args.ca) : undefined),
    };
  });
