import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { USER_DEVICE_CONNECT_PATH } from "@rakazo/contracts";
import type { ProxyOptions, UserConfig } from "vite";
import { createServer, loadConfigFromFile, preview } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEVICE_SOCKET, RUNTIME_SOCKET, STATUS_SOCKET } from "./api-proxy.js";
import { previewPages } from "./preview-middleware.js";

const configFile = path.resolve(import.meta.dirname, "../vite.config.ts");
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  try {
    await Promise.all(cleanup.splice(0).map((close) => close()));
  } finally {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  }
});

function upgrade(port: number, host: string, path: string = USER_DEVICE_CONNECT_PATH) {
  return new Promise<number | undefined>((resolve, reject) => {
    const request = http.request({
      host: "127.0.0.1",
      port,
      path,
      headers: {
        Host: host,
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
      },
    });
    request.on("upgrade", (response, socket) => {
      socket.destroy();
      resolve(response.statusCode);
    });
    request.on("response", (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on("error", reject);
    request.setTimeout(3_000, () => request.destroy(new Error("upgrade was never answered")));
    request.end();
  });
}

/** Points the config's API proxy at a stand-in API that accepts every upgrade. */
async function useStandInApi() {
  const api = http.createServer((_req, res) => res.end());
  api.on("upgrade", (_req, socket) => {
    socket.end(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n",
    );
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => new Promise((resolve) => api.close(() => resolve())));
  vi.stubEnv("API_PROXY_TARGET", `http://127.0.0.1:${(api.address() as AddressInfo).port}`);
  vi.stubEnv("RAKAZO_HOST", "app.example.test");
  vi.stubEnv("RAKAZO_ALLOWED_HOSTS", ".team.example.test");
  vi.stubEnv("SCREEN_PROXY_SECRET", "test-screen-proxy-secret-0123456789abcdef");
  // Lingui's plugin finds its config from the working directory, as `vite` runs it.
  vi.spyOn(process, "cwd").mockReturnValue(path.dirname(configFile));
}

describe("vite.config", () => {
  it("omits only redundant single-module preload hints and preserves HTML and parallel imports", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(path.dirname(configFile));
    const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, configFile);
    const preload = loaded?.config.build?.modulePreload;
    if (!preload || typeof preload !== "object" || !preload.resolveDependencies)
      throw Error("missing preload resolver");
    const resolve = preload.resolveDependencies,
      host = { hostId: "main.js", hostType: "js" as const };
    expect(resolve("a.js", ["a.js"], host)).toEqual([]);
    expect(resolve("a.js", ["a.js", "b.js"], host)).toEqual(["a.js", "b.js"]);
    expect(resolve("a.js", ["a.js"], { ...host, hostType: "html" })).toEqual(["a.js"]);
  });
  it.each([undefined, "6300"])(
    "reads the root environment port, with shell override %s",
    async (shellPort) => {
      const mode = `port-test-${randomUUID()}`;
      const envFile = path.resolve(path.dirname(configFile), `../../.env.${mode}`);
      cleanup.push(() => rm(envFile, { force: true }));
      await writeFile(envFile, "WEB_PORT=6200\n", { flag: "wx" });
      vi.stubEnv("WEB_PORT", shellPort);
      vi.spyOn(process, "cwd").mockReturnValue(path.dirname(configFile));

      const loaded = await loadConfigFromFile({ command: "serve", mode }, configFile);
      expect(loaded?.config.server?.port).toBe(shellPort ? 6300 : 6200);
      expect(loaded?.config.preview?.port).toBe(shellPort ? 6300 : 6200);
    },
  );

  it("loads and forwards only document, device, status and runtime socket upgrades", async () => {
    const loaded = await loadConfigFromFile({ command: "serve", mode: "production" }, configFile);
    const config = loaded?.config as UserConfig;
    for (const proxy of [config.server?.proxy, config.preview?.proxy]) {
      const upgrades = Object.entries(proxy ?? {})
        .filter(([, options]) => (options as ProxyOptions).ws)
        .map(([context]) => context);
      expect(upgrades).toEqual([
        "^/api/v1/torchling/documents/ws$",
        DEVICE_SOCKET,
        STATUS_SOCKET,
        RUNTIME_SOCKET,
      ]);
      expect(proxy?.["/api"]).toMatchObject({ ws: false });
      expect(proxy).toHaveProperty("/api");
    }
  });

  it("lets the device socket through for the hosts the preview server serves", async () => {
    await useStandInApi();
    const outDir = await mkdtemp(path.join(tmpdir(), "rakazo-vite-config-"));
    cleanup.push(() => rm(outDir, { recursive: true, force: true }));
    await writeFile(path.join(outDir, "index.html"), "<!doctype html>");

    // Hosts given here reach only the preview server's list, not the dev server's.
    const server = await preview({
      configFile,
      root: path.dirname(configFile),
      mode: "production",
      logLevel: "silent",
      build: { outDir },
      preview: { host: "127.0.0.1", port: 0, allowedHosts: ["preview.example.test"] },
    });
    cleanup.push(() => server.close());
    const { port } = server.httpServer.address() as AddressInfo;

    await expect(upgrade(port, "app.example.test")).resolves.toBe(101);
    await expect(upgrade(port, "a.team.example.test:443")).resolves.toBe(101);
    await expect(upgrade(port, "preview.example.test")).resolves.toBe(101);
    await expect(
      upgrade(port, "app.example.test", "/api/v1/torchling/stage-a/status"),
    ).resolves.toBe(101);
    await expect(upgrade(port, "app.example.test", "/v1/runtime/connect")).resolves.toBe(101);
    await expect(upgrade(port, "app.example.test", "/api/v1/torchling/documents/ws")).resolves.toBe(
      101,
    );
    for (const path of [
      "/api/v1/torchling/documents/ws/",
      "/api/v1/torchling/documents/ws?x=1",
      "/v1/runtime/connect/",
      "/api/qa82-unknown",
    ]) {
      await expect(upgrade(port, "app.example.test", path)).resolves.toBe(404);
    }
    await expect(upgrade(port, "evil.example")).resolves.toBe(404);
  });

  it("lets the device socket through for the hosts the dev server serves", async () => {
    await useStandInApi();

    // Hosts given here reach only the dev server's list, not the preview server's.
    const server = await createServer({
      configFile,
      root: path.dirname(configFile),
      mode: "development",
      logLevel: "silent",
      server: { host: "127.0.0.1", port: 0, hmr: false, allowedHosts: ["dev.example.test"] },
    });
    cleanup.push(() => server.close());
    await server.listen();
    const { port } = server.httpServer!.address() as AddressInfo;

    await expect(upgrade(port, "app.example.test")).resolves.toBe(101);
    await expect(upgrade(port, "dev.example.test")).resolves.toBe(101);
    await expect(
      upgrade(port, "app.example.test", "/api/v1/torchling/stage-a/status"),
    ).resolves.toBe(101);
    await expect(upgrade(port, "evil.example")).resolves.toBe(404);
  });
});

it("limits WASM permission to the two opaque geometry pages and refuses ambient credentials", async () => {
  const page = previewPages(
    { sandboxOrigin: undefined, sandboxParent: undefined },
    async () => "void 0",
  );
  async function load(url: string, headers: Record<string, string> = {}) {
    const out = new http.ServerResponse(
      new http.IncomingMessage(new (await import("node:net")).Socket()),
    );
    await page({ url, method: "GET", headers } as http.IncomingMessage, out, () => {
      throw Error("escaped sandbox route");
    });
    return out;
  }
  for (const id of ["formats", "model", "cad2d", "cad3d", "bim", "extra", "cadcloud"]) {
    const url = `/file-preview/${id}.html`,
      r = await load(url);
    expect(r.statusCode).toBe(200);
    const csp = String(r.getHeader("Content-Security-Policy"));
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("script-src 'sha256-");
    expect(csp).not.toMatch(/script-src[^;]*blob:/);
    expect(csp.includes("'wasm-unsafe-eval'")).toBe(["cad3d", "bim"].includes(id));
    expect(csp).not.toMatch(/'unsafe-eval'|allow-same-origin|https:/);
    const forbidden: Record<string, string>[] = [{ cookie: "x" }, { authorization: "x" }];
    for (const headers of forbidden) expect((await load(url, headers)).statusCode).toBe(403);
    expect((await load(`${url}?q`)).statusCode).toBe(403);
  }
});
