import { ORPCError, os } from "@orpc/server";
import type { AdapterContext, ArtifactStore } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { mountRpcRoute } from "../http/rpc-route.js";
import type { BinaryArtifact } from "./artifact-stream.js";
import { getOwnedArtifact } from "./artifacts.js";

function setup() {
  const owner = {
    userId: "user",
    spaceId: "space",
    email: "owner@example.invalid",
    isDeploymentOwner: false,
  };
  const row = {
    id: "file",
    name: "file",
    botId: "bot",
    groupId: null,
    spaceId: "space",
    storageKey: "key",
    mimeType: "application/octet-stream",
    size: 6,
    createdAt: new Date(),
    version: 1,
  };
  const get = vi.fn(async () => Buffer.from("abcdef"));
  const released = vi.fn();
  const stream = vi.fn(async function* (_key: string, ctx: AdapterContext) {
    try {
      yield Buffer.from("abc");
      yield Buffer.from("def");
    } finally {
      released(ctx.signal.aborted);
    }
  });
  const deps = {
    artifacts: { stream, get } as unknown as ArtifactStore,
    prisma: { artifact: { findFirst: vi.fn(async () => row) } } as unknown as PrismaClient,
  };
  const procedure = os
    .$context<{ actor: Actor | null; binaryArtifact?: (file: BinaryArtifact) => void }>()
    .handler(({ context }) => {
      if (!context.actor) throw new ORPCError("UNAUTHORIZED");
      return getOwnedArtifact(deps, context.actor, {
        artifactId: row.id,
        botId: row.botId,
        binaryArtifact: context.binaryArtifact,
      });
    });
  const app = new Hono();
  mountRpcRoute(
    app,
    { artifacts: { get: procedure } } as never,
    async (req) =>
      req.headers.get("x-rakazo-space-id") === "space"
        ? { actor: owner, sessionId: "session" }
        : null,
    {
      webOrigin: "https://app.invalid",
      apiUrl: "https://api.invalid",
      authUrl: "https://app.invalid",
      maxUploadSizeBytes: 1024,
    },
  );
  const request = (
    range?: string,
    signal?: AbortSignal,
    space = "space",
    accept = "application/octet-stream",
  ) =>
    app.request("/rpc/artifacts/get", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-rakazo-space-id": space,
        accept,
        ...(range ? { range } : {}),
      },
      body: JSON.stringify({ json: { artifactId: "file", botId: "bot" } }),
      signal,
    });
  return { request, stream, released, get, row };
}
it("negotiates binary and legacy JSON through the same authenticated artifacts.get", async () => {
  const { request, get, stream, row } = setup();
  expect((await request(undefined, undefined, "other")).status).toBe(401);
  expect(stream).not.toHaveBeenCalled();
  const invalid = await request("bytes=9-");
  expect(invalid.status).toBe(416);
  expect(invalid.headers.get("content-range")).toBe("bytes */6");
  expect((await request("bytes=0-1,3-4")).status).toBe(416);
  expect(stream).not.toHaveBeenCalled();
  const response = await request("bytes=2-4");
  expect(response.status).toBe(206);
  expect(response.headers.get("content-range")).toBe("bytes 2-4/6");
  expect(response.headers.get("accept-ranges")).toBe("bytes");
  expect(response.headers.get("content-length")).toBe("3");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await response.text()).toBe("cde");
  expect(await (await request("bytes=-2")).text()).toBe("ef");
  expect(await (await request()).text()).toBe("abcdef");
  expect(get).not.toHaveBeenCalled();
  const legacy = await request(undefined, undefined, "space", "application/json");
  expect(await legacy.json()).toMatchObject({ json: { contentBase64: "YWJjZGVm" } });
  expect(get).toHaveBeenCalledOnce();
  row.mimeType = "image/png;profile=step-screenshot";
  expect((await request()).ok).toBe(false);
  expect(stream).toHaveBeenCalledTimes(3);
});
it.each(["abort", "cancel"])("releases storage on %s after the first chunk", async (method) => {
  const { request, released } = setup();
  const ctrl = new AbortController();
  const reader = (await request(undefined, ctrl.signal)).body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toBe("abc");
  if (method === "abort") {
    ctrl.abort();
    await expect(reader.read()).rejects.toMatchObject({ name: "AbortError" });
  } else await reader.cancel();
  await vi.waitFor(() => expect(released).toHaveBeenCalledWith(true));
});
