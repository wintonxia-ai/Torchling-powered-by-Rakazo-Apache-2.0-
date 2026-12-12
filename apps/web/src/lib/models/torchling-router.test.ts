import { afterEach, expect, it, vi } from "vitest";
import { callRouter } from "./torchling-router";

afterEach(() => { vi.unstubAllGlobals(); });

it("reports the save failure even when the server returned plain text", async () => {
  vi.stubGlobal("fetch", async () => new Response("Internal Server Error", {status:500}));
  await expect(callRouter("space", {})).rejects.toThrow("保存路由设置失败（HTTP 500）");
});
