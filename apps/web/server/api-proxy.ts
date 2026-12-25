import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import type { Duplex } from "node:stream";
import {
  BOT_MCP_ISSUER_METADATA_PATH,
  BOT_MCP_RESOURCE_METADATA_PATH,
} from "@rakazo/contracts/mcp-paths";
import { USER_DEVICE_CONNECT_PATH } from "@rakazo/contracts/user-devices";
import type { ProxyOptions } from "vite";
import { appendForwardedFor } from "./forwarded-for.js";
import { novncRequestPath } from "./screen-proxy.js";

/** Vite treats a proxy key starting with `^` as a pattern for the request's path and query. */
export const DEVICE_SOCKET = `^${USER_DEVICE_CONNECT_PATH}$`;

/**
 * What the web server forwards to the API, keyed the way Vite's proxy matches: a prefix, or a
 * pattern when the key starts with `^`. Only exact socket paths accept upgrades. Stage A forbids query strings.
 */
export const RUNTIME_SOCKET = "^/v1/runtime/connect$";
export const STATUS_SOCKET = "^/api/v1/torchling/stage-a/status$";
const yjsPath = "/api/v1/torchling/documents/collab/yjs";
// Keep local dev and preview upgrades closed until the native sidecar is explicitly enabled.
function nativePreviewEnabled() {
  return process.env.TORCHLING_COLLAB_YJS === "1";
}
export const API_ROUTES: Readonly<Record<string, boolean>> = {
  "^/api/v1/torchling/documents/ws$": true,
  "^/api/v1/torchling/local-browser/ws$": true,
  [`^${yjsPath}$`]: true,
  [DEVICE_SOCKET]: true,
  [STATUS_SOCKET]: true,
  [RUNTIME_SOCKET]: true,
  "/api": false,
  "/rpc": false,
  // Native app domain association, served by the API from deployment settings.
  "/.well-known/apple-app-site-association": false,
  "/.well-known/assetlinks.json": false,
  [BOT_MCP_ISSUER_METADATA_PATH]: false,
  [BOT_MCP_RESOURCE_METADATA_PATH]: false,
};

/** Whether the API takes this request, or with `upgrade`, this upgrade; matched as Vite does. */
export function forwardsToApi(url: string | undefined, upgrade = false): boolean {
  if (url === undefined) return false;
  return Object.entries(API_ROUTES).some(
    ([key, upgrades]) =>
      (!upgrade || upgrades) &&
      (key.startsWith("^") ? new RegExp(key).test(url) : url.startsWith(key)),
  );
}

/**
 * The API routes as Vite proxy options, for development and `vite preview` deployments.
 * `allowedHosts` reads the running server's own list: Vite checks it for plain requests but not
 * for the upgrades its proxy forwards.
 */
export function apiProxy(
  target: string,
  allowedHosts: () => readonly string[] | true,
): Record<string, ProxyOptions> {
  const options = (upgrades: boolean): ProxyOptions => ({
    target,
    changeOrigin: true,
    ws: upgrades,
    ...(upgrades
      ? {
          bypass: (req) => {
            if (req.url === yjsPath) {
              const host = req.headers.host;
              if (
                !host ||
                !req.headers.origin ||
                ![`https://${host}`, `http://${host}`].includes(req.headers.origin)
              )
                return false;
            }
            const hosts = allowedHosts();
            return hosts === true || hostAllowed(req.headers.host, hosts) ? undefined : false;
          },
        }
      : {}),
    // Append the hop this proxy saw, so the API never mistakes a caller's own header for its
    // address. The API reads past this hop only when it is listed in TRUSTED_PROXIES.
    configure: (proxy) => {
      proxy.on("proxyReq", (proxyReq, req) => {
        proxyReq.setHeader("x-forwarded-for", appendForwardedFor(req));
      });
      if (upgrades) {
        proxy.on("proxyReqWs", (proxyReq, req) => {
          if (
            req.url === "/v1/runtime/connect" &&
            !("encrypted" in req.socket && req.socket.encrypted)
          )
            proxyReq.removeHeader("authorization");
          proxyReq.setHeader("x-forwarded-for", appendForwardedFor(req));
        });
      }
    },
  });
  return Object.fromEntries(
    Object.entries(API_ROUTES)
      .filter(([route]) => route !== `^${yjsPath}$` || nativePreviewEnabled())
      .map(([route, upgrades]) => [route, options(upgrades)]),
  );
}

// Preview has no HMR listener. Leave the screen tunnel and explicit API
// paths to their owners. An unclaimed Upgrade never reaches the HTTP fallback.
export function rejectUnknownUpgrade(req: IncomingMessage, socket: Duplex) {
  if (req.url === yjsPath && !nativePreviewEnabled()) return endUnknownUpgrade(socket);
  if (forwardsToApi(req.url, true) || novncRequestPath(req.url)) return;
  endUnknownUpgrade(socket);
}

export function endUnknownUpgrade(socket: Duplex) {
  if (socket.destroyed || socket.writableEnded) return;
  socket.once("error", () => socket.destroy());
  socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
}

/** Vite's own Host check for plain requests (isHostAllowedInternal), which it doesn't export. */
export function hostAllowed(host: string | undefined, allowedHosts: readonly string[]): boolean {
  if (host === undefined) return true;
  if (/^(?:file|.+-extension):/i.test(host)) return true;
  const trimmed = host.trim();
  if (trimmed[0] === "[") {
    const end = trimmed.indexOf("]");
    return end >= 0 && isIP(trimmed.slice(1, end)) === 6;
  }
  const colon = trimmed.indexOf(":");
  const hostname = colon === -1 ? trimmed : trimmed.slice(0, colon);
  if (isIP(hostname) === 4) return true;
  if (hostname === "localhost" || hostname.endsWith(".localhost")) return true;
  return allowedHosts.some(
    (allowed) =>
      allowed === hostname ||
      (allowed[0] === "." && (allowed.slice(1) === hostname || hostname.endsWith(allowed))),
  );
}
