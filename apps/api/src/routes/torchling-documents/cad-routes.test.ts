import { createCadPreviewVectors } from "@rakazo/contracts/cad-preview";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import type { Docs } from "./acl-and-tickets.js";
import type { CadService } from "./cad-routes.js";
import { cadRange, mountCad } from "./cad-routes.js";

const x = createCadPreviewVectors();
const url = `/api/v1/torchling/doc-stream/${x.request.revisionId}/cad/jobs`,
  headers = { authorization: `Bearer ${"a".repeat(43)}` };
const docs = { org: "a" } as Docs;
let revoked = false;
vi.mock("@rakazo/db/doc-engine", async (load) => {
  const original = await load<typeof import("@rakazo/db/doc-engine")>();
  return {
    ...original,
    withTicket: async (
      _pool: unknown,
      _proof: unknown,
      _id: string,
      _need: string,
      fn: CallableFunction,
    ) => {
      if (revoked) throw new original.DocError("REVOKED");
      return fn(
        { asset: { current_revision_id: "id", current_etag: "same" } },
        { bound_etag: "same" },
        { id: "id" },
      );
    },
  };
});
function setup() {
  const app = new Hono();
  const service: CadService = {
    available: true,
    open: async () => ({ status: "queued", jobId: x.succeeded.jobId }),
    get: async () => x.succeeded,
    part: async (_a, _id, _k, _start, n) => Buffer.alloc(n),
    release: async () => {},
  };
  mountCad(app, docs, service);
  return { app, service };
}
it("strictly parses supported single byte ranges at the 1 MiB boundary", () => {
  expect(cadRange("bytes=1-1048576", 1048577)?.length).toBe(1048576);
  for (const range of [
    undefined,
    "bytes=0-1048576",
    "bytes=1-0",
    "bytes=0-1,3-5",
    "bytes=-1",
    "bytes=0-1048577",
  ])
    expect(cadRange(range, 1048577)).toBeUndefined();
});
it("refuses URL credentials, client-specified org, and missing service", async () => {
  const { app } = setup();
  expect((await app.request(`${url}?token=bad`, { method: "POST", headers })).status).toBe(404);
  expect(
    (
      await app.request(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ ...x.request, org: "b" }),
      })
    ).status,
  ).toBe(415);
  const empty = new Hono();
  mountCad(empty, docs);
  expect((await empty.request(url, { method: "POST", headers })).status).toBe(503);
});
it("reports queue and completion, then releases only the current subscription", async () => {
  const { app } = setup(),
    id = `${url}/${x.succeeded.jobId}`;
  const response = await app.request(url, {
    method: "POST",
    headers,
    body: JSON.stringify(x.request),
  });
  expect(response.status).toBe(202);
  expect(response.headers.get("retry-after")).toBe("3");
  expect(await (await app.request(id, { headers })).json()).toEqual(x.succeeded);
  expect((await app.request(id, { method: "DELETE", headers })).status).toBe(200);
});
it("checks authorization again before emitting exact no-store 206 or 416", async () => {
  const { app, service } = setup(),
    path = `${url}/${x.succeeded.jobId}/parts/glb`;
  const read = (range: string) => app.request(path, { headers: { ...headers, range } });
  const r = await read("bytes=2-6");
  expect(r.status).toBe(206);
  expect(r.headers.get("content-range")).toBe("bytes 2-6/512");
  expect(r.headers.get("cache-control")).toContain("no-store");
  expect((await r.arrayBuffer()).byteLength).toBe(5);
  const bad = await read("bytes=512-513");
  expect(bad.status).toBe(416);
  expect(bad.headers.get("content-range")).toBe("bytes */512");
  service.part = async () => {
    revoked = true;
    return Buffer.alloc(5);
  };
  try {
    expect((await read("bytes=2-6")).status).toBe(404);
  } finally {
    revoked = false;
  }
});
