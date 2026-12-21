import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { loadConfigFromFile } from "vite";
import { expect, it, vi } from "vitest";
import { missingAssetMiddleware } from "./missing-asset.js";
import type { Middleware } from "./preview-middleware.js";
import { attachPreviewMiddleware, webServerSettings } from "./preview-middleware.js";

it.each([
  ["production", undefined, false],
  ["production", "true", false],
  ["production", "1", true],
  ["development", undefined, true],
] as const)("resolves source maps in %s with override %s", async (mode, flag, enabled) => {
  const root = path.resolve(import.meta.dirname, "..");
  vi.stubEnv("VITE_BUILD_SOURCEMAP", flag);
  vi.spyOn(process, "cwd").mockReturnValue(root);
  const loaded = await loadConfigFromFile(
    { command: "build", mode },
    path.join(root, "vite.config.ts"),
  );
  expect(loaded?.config.build?.sourcemap).toBe(enabled);
});

it.each([
  "/root.map",
  "/assets/new.js.map?x",
  "/assets/old.css.map",
  "/assets/a%2EMAP.br",
  "/assets/x.map.gz",
  "/assets/x.map/",
])("blocks %s before checking either asset tree", (url) => {
  const exists = vi.fn(() => true);
  const next = vi.fn();
  const res = { end: vi.fn(), setHeader: vi.fn(), statusCode: 200 };
  missingAssetMiddleware(
    "dist",
    "/assets/",
    "archive",
    exists,
  )({ url, method: "HEAD" } as IncomingMessage, res as unknown as ServerResponse, next);
  expect(res.statusCode).toBe(404);
  expect(res.end).toHaveBeenCalledOnce();
  expect(next).not.toHaveBeenCalled();
  expect(exists).not.toHaveBeenCalled();
});
it("terminates production GET before the preview SPA fallback", () => {
  vi.stubEnv("NODE_ENV", "production");
  const handlers: Middleware[] = [];
  const settings = webServerSettings(() => undefined, { warn: vi.fn() } as unknown as Parameters<
    typeof webServerSettings
  >[1]);
  attachPreviewMiddleware(
    { middlewares: { use: (handler) => handlers.push(handler) }, httpServer: null },
    settings,
    { root: "missing", outDir: "missing", assetsDir: "missing/assets", assetsUrl: "/assets/" },
  );
  const req = { url: "/root.js.map", method: "GET", headers: {} } as IncomingMessage;
  const res = { end: vi.fn(), setHeader: vi.fn(), statusCode: 200 };
  const fallback = vi.fn();
  const next = (): void => {
    const handler = handlers.shift();
    if (handler) handler(req, res as unknown as ServerResponse, next);
    else fallback();
  };
  next();
  expect(res.statusCode).toBe(404);
  expect(res.end).toHaveBeenCalledOnce();
  expect(fallback).not.toHaveBeenCalled();
});
