import { once } from "node:events";
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { cadExtension } from "@rakazo/contracts/cad-preview";
import { commitRevision, ticketPermission } from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import {
  attachCad,
  bindLeaseClient,
  configureCad,
  sharedBudget,
  stopCad,
} from "../../torchling/stage-a-composition/collab-runtime.js";
import { mountCadSlot } from "./index.js";
import type { P2Docs } from "./resumable-uploads.js";
import { invalidateDerived } from "./revocation-sync.js";

it("caps an edit grant at read for all thirteen formats, including explicit mode requests", () => {
  for (const ext of cadExtension.options) {
    for (const mode of ["comment", "edit", undefined] as const)
      expect(ticketPermission({ ext } as never, false, "edit", mode)).toBe("read");
  }
  expect(ticketPermission({ ext: "md" } as never, false, "edit")).toBe("edit");
});
it("rejects writes even outside the ticket path for every engineering format", async () => {
  for (const ext of cadExtension.options)
    await expect(
      commitRevision({ asset: { ext } } as never, {} as never, {} as never, "saved"),
    ).rejects.toMatchObject({ code: "READ_ONLY_FORMAT" });
});
it("keeps the cloud off without the factory and until binding the app client, then chains invalidation and shutdown", async () => {
  const path = "/api/v1/torchling/doc-stream/abc/cad/jobs";
  const previous = vi.fn(async () => {}),
    purgeDerived = vi.fn(async () => {}),
    stop = vi.fn(async () => {});
  const d = { org: "test", purgeDerived: previous } as unknown as P2Docs;
  const disabled = new Hono();
  mountCadSlot(disabled, d);
  expect((await disabled.request(path, { method: "POST" })).status).toBe(503);
  const bind = vi.fn();
  configureCad(
    () => ({
      available: true,
      bindLeaseClient: bind,
      purgeDerived,
      stop,
      mountCad(app) {
        app.post(path, (c) => c.body(null, 202));
      },
    }),
    "unavailable",
  );
  try {
    const app = new Hono();
    mountCadSlot(app, d, attachCad(d, new AbortController().signal));
    expect((await app.request(path, { method: "POST" })).status).toBe(503);
    const client = {} as never;
    await bindLeaseClient(client);
    expect(bind).toHaveBeenCalledWith(client);
    expect((await app.request(path, { method: "POST" })).status).toBe(202);
    await invalidateDerived(d, "id", true);
    expect(purgeDerived).toHaveBeenCalledWith("test", "id");
    expect(previous).toHaveBeenCalledOnce();
    purgeDerived.mockRejectedValueOnce(Error("unavailable"));
    await expect(invalidateDerived(d, "id", true)).rejects.toThrow("unavailable");
  } finally {
    await stopCad();
  }
  expect(stop).toHaveBeenCalledOnce();
});
it("fences concurrent admission across independently assembled clients, including stale and reused guard samples", async () => {
  const dir = mkdtempSync(join(tmpdir(), "budget-")),
    gate = join(dir, "guard.json"),
    now = Date.now();
  const publish = (at: number, available = 38) => {
    writeFileSync(
      gate,
      JSON.stringify({
        level: "open",
        at,
        sample: {
          at,
          available: available * 2 ** 30,
          peak: 24 * 2 ** 30,
          psi: 0,
          swap: 0,
          oomKills: 0,
          quota: 2 ** 30,
        },
      }),
    );
  };
  const lock = `${gate}.reservations.lock`;
  // Another event loop releases its own lock while the synchronous caller waits.
  async function collide(attempt: () => void) {
    const source = `
      import {parentPort,workerData} from "node:worker_threads";
      import {writeFileSync,unlinkSync} from "node:fs";
      writeFileSync(workerData,"busy",{flag:"wx"});
      parentPort.postMessage("locked");
      parentPort.once("message",()=>setTimeout(()=>unlinkSync(workerData),40));
    `;
    const other = new Worker(new URL(`data:text/javascript,${encodeURIComponent(source)}`), {
      workerData: lock,
    });
    try {
      await once(other, "message");
      expect(readFileSync(lock, "utf8")).toBe("busy");
      other.postMessage("release");
      attempt();
    } finally {
      await other.terminate();
    }
  }
  try {
    const first = sharedBudget(gate),
      second = sharedBudget(gate);
    expect(first.reserveCad(now)).toBeUndefined();
    publish(now - 15000);
    expect(first.admitRoom()).toBe(false);
    publish(now + 30000);
    expect(first.reserveCad(now + 30000)).toBeUndefined();
    publish(now - 4, 37);
    expect(second.reserveCad(now - 4)).toBeUndefined();
    publish(now - 3);
    await collide(() => expect(first.admitRoom()).toBe(true));
    expect(second.reserveCad(now - 3)).toBeUndefined();
    publish(now - 2);
    const release = second.reserveCad(now - 2);
    expect(release).toBeTypeOf("function");
    expect(first.admitRoom()).toBe(false);
    publish(now - 1);
    expect(first.reserveCad(now - 1)).toBeUndefined();
    await collide(() => release?.());
    expect(JSON.parse(readFileSync(`${gate}.reservations`, "utf8")).token).toBeUndefined();
    expect(first.admitRoom()).toBe(false);
    writeFileSync(lock, "orphan", { flag: "wx" });
    const start = performance.now();
    expect(first.admitRoom()).toBe(false);
    expect(performance.now() - start).toBeGreaterThanOrEqual(150);
    expect(readFileSync(lock, "utf8")).toBe("orphan");
  } finally {
    for (const file of [lock, gate, `${gate}.reservations`]) rmSync(file, { force: true });
    rmdirSync(dir);
  }
});
