// @vitest-environment jsdom
import { createCadPreviewVectors } from "@rakazo/contracts/cad-preview";
import { afterEach, expect, it, vi } from "vitest";
import { inventory } from "../rich-preview/sandbox/cad-resources";
import { cloudSource, localGeometry, mountCad, requestCloud } from "./cad-preview";
import type { Ticket } from "./types";

const vectors = createCadPreviewVectors();
const device = { mobile: false, memory: 8, webgl: true, wasm: true, worker: true };
const ticket = {
  docId: vectors.succeeded.jobId,
  ext: "step",
  sizeBytes: 5,
  detectedMime: "model/step",
  fileName: "a.step",
  scopeToken: "t".repeat(43),
  revisionId: vectors.request.revisionId,
  derivedPerm: "read",
  security_state: "verified",
  expiresAt: new Date(Date.now() + 600000).toISOString(),
  contentUrl: `/api/v1/torchling/doc-stream/${vectors.succeeded.jobId}/content?rev=${vectors.request.revisionId}`,
} as Ticket;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
it("keeps desktop geometry at the inclusive 15 MiB boundary and diverts unknown or mobile hardware", () => {
  const bound = 15 * 1048576;
  expect(localGeometry(bound, device)).toBe(true);
  expect(localGeometry(bound + 1, device)).toBe(false);
  for (const changes of [
    { mobile: true },
    { memory: undefined },
    { memory: 4 },
    { worker: false },
    { webgl: false },
    { wasm: false },
  ])
    expect(localGeometry(1, { ...device, ...changes })).toBe(false);
});
it("waits outside the frame and cancels a pending subscription without sending credentials in the URL", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ status: "queued", jobId: vectors.succeeded.jobId }, { status: 202 }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  const abort = new AbortController(),
    status = vi.fn();
  const promise = requestCloud(ticket, abort.signal, status);
  await vi.waitFor(() => expect(status).toHaveBeenCalledWith("queued"));
  abort.abort();
  await expect(promise).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0]![0]).not.toContain(ticket.scopeToken);
  expect(fetcher.mock.calls[0]![1].headers.get("Authorization")).toBe(
    `Bearer ${ticket.scopeToken}`,
  );
  expect(fetcher.mock.calls[1]![1].method).toBe("DELETE");
});
it("does not serialize cloud identifiers and fetches auxiliary data in authorized exact ranges", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(vectors.succeeded))
    .mockResolvedValueOnce(
      new Response("xy", {
        status: 206,
        headers: { "content-type": "image/png", "content-range": "bytes 1-2/256" },
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  const signal = new AbortController().signal;
  const job = await requestCloud(ticket, signal, vi.fn());
  const data = cloudSource(ticket, job.base, job.manifest);
  expect(JSON.stringify(data.tools.summary)).not.toMatch(/jobId|generation|scope|url/i);
  const view = await data.tools.part("front", signal);
  expect(new TextDecoder().decode(await view.source.read(1, 2, signal))).toBe("xy");
  expect(fetcher.mock.calls[1]![1].headers.get("range")).toBe("bytes=1-2");
  await expect(data.tools.part("thumb", signal)).rejects.toThrow();
  job.close();
  job.close();
  expect(fetcher).toHaveBeenCalledTimes(3);
});
it("fails closed before any access when absent or unverified", () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const error = vi.fn();
  const parent = new AbortController();
  const original = inventory.pages;
  inventory.pages = [];
  try {
    mountCad(document.createElement("div"), ticket, { onError: error } as never, parent.signal);
  } finally {
    inventory.pages = original;
    parent.abort();
  }
  expect(() =>
    mountCad(
      document.createElement("div"),
      { ...ticket, security_state: "bad" },
      {} as never,
      new AbortController().signal,
    ),
  ).toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});

it("starts at most one cloud subscription after a local timeout and never mounts the queue in an iframe", async () => {
  const controller = new AbortController(),
    root = document.body.appendChild(document.createElement("div"));
  const previous = { ...inventory };
  const asset = { size: 1, sha256: "0".repeat(64), mime: "text/javascript" };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ status: "queued", jobId: vectors.succeeded.jobId }, { status: 202 }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal("navigator", { deviceMemory: 8, userAgent: "desktop", platform: "Linux" });
  vi.stubEnv("RAKAZO_PREVIEW_ORIGIN", "https://sandbox.invalid");
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    getExtension: () => null,
  } as never);
  vi.useFakeTimers();
  inventory.pages = ["cad3d", "cadcloud"];
  inventory.manifest = { "step-worker": asset, "occt-js": asset, "occt-wasm": asset };
  try {
    const error = vi.fn();
    mountCad(root, ticket, { onError: error } as never, controller.signal);
    expect(root.querySelector("iframe")?.src).toContain("/cad3d.html");
    await vi.advanceTimersByTimeAsync(19999);
    expect(fetcher).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    expect(root.querySelector("iframe")).toBeNull();
    expect(root.textContent).toContain("排队");
    controller.abort();
    expect(root.childElementCount).toBe(0);
    expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(["POST", "DELETE"]);
  } finally {
    controller.abort();
    Object.assign(inventory, previous);
    root.remove();
  }
});
