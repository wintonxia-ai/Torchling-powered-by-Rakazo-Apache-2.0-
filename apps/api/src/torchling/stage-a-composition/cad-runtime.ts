import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { CadFormat, CadLocation } from "@rakazo/adapters/doc-engine";
import {
  CadFault,
  cadClient,
  cadFormat,
  cadIdentity,
  cadVictims,
  worstCadOutput,
} from "@rakazo/adapters/doc-engine";
import type { CadJobRequest } from "@rakazo/contracts/cad-preview";
import { retry } from "@rakazo/core";
import type { Db, HeldLease } from "@rakazo/db";
import { assertLeaseHeld, LeaseHeldError, withLease } from "@rakazo/db";
import type {
  CadObject,
  CadRow,
  CadSource,
  DocTx,
  Revision,
  TicketRow,
} from "@rakazo/db/doc-engine";
import {
  DocError,
  docLock,
  engineTx,
  evictCad,
  failCad,
  findCad,
  hasCadSchema,
  invalidateCad,
  listCad,
  publishCad,
  quarantineCad,
  queueCad,
  reconcileCad,
  refCad,
  releaseCad,
  renewCad,
  requireDoc,
  stageCad,
  withTicket,
} from "@rakazo/db/doc-engine";
import { getLogger } from "@rakazo/logging";
import type { Docs } from "../../routes/torchling-documents/acl-and-tickets.js";
import type { CadTask } from "../../routes/torchling-documents/cad-queue.js";
import { CadQueue } from "../../routes/torchling-documents/cad-queue.js";
import type { CadAccess, CadService } from "../../routes/torchling-documents/cad-routes.js";
import { mountCad } from "../../routes/torchling-documents/cad-routes.js";
import { readBytes } from "../../routes/torchling-documents/revisions-and-stream.js";
import type { CadFactory } from "./collab-runtime.js";

type Reservation = <T>(
  bytes: number,
  signal: AbortSignal,
  work: (otherBytes: number, signal: AbortSignal) => Promise<T>,
) => Promise<T>;
export type CadOptions = {
  secret: Uint8Array;
  version: number;
  tenants: readonly string[];
  previousKeys?: readonly { secret: Uint8Array; version: number; until: number }[];
  reserve?: Reservation;
  client?: ReturnType<typeof cadClient>;
  alert?: (code: string) => void;
};
// Same trusted guard and ledger for every API instance on this host.
export function cadReservation(
  gate: string,
  live: AbortSignal,
  reserveCad: Parameters<CadFactory>[2],
): Reservation {
  return async (bytes, active, work) => {
    const signal = AbortSignal.any([live, active]);
    signal.throwIfAborted();
    if (bytes !== 4 * 2 ** 30) throw new CadFault("resource_pressure");
    let release: ReturnType<typeof reserveCad>;
    try {
      const { sample } = JSON.parse(readFileSync(gate, "utf8"));
      release = reserveCad(sample.at);
    } catch {
      throw new CadFault("resource_pressure");
    }
    if (!release) throw new CadFault("resource_pressure");
    try {
      signal.throwIfAborted();
      // No live room measurement in the legacy guard. Reserve its full 5 GiB.
      return await work(5 * 2 ** 30, signal);
    } finally {
      release();
    }
  };
}

export function cadFactory(env: NodeJS.ProcessEnv, gate: string): CadFactory | undefined {
  if (env.DOC_CAD_ENABLED !== "1") return;
  const hex = env.DOC_CAD_KEY_HEX ?? "";
  const version = Number(env.DOC_CAD_KEY_VERSION);
  const tenants = (env.DOC_CAD_TENANTS ?? "").split(",").map((t) => t.trim());
  if (
    !/^[a-f0-9]{64}$/i.test(hex) ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    tenants.some((t) => !t || t.length > 160 || t.includes("\0"))
  )
    return;
  return (docs, signal, reserveCad) => {
    const service = createCadRuntime(docs, {
      tenants,
      version,
      secret: Buffer.from(hex, "hex"),
      reserve: cadReservation(gate, signal, reserveCad),
    });
    return {
      get available() {
        return service.available;
      },
      bindLeaseClient: service.bindLeaseClient,
      purgeDerived: service.purgeDerived,
      stop: service.stop,
      mountCad: (app, d) => mountCad(app, d, service),
    };
  };
}

type Sub = CadSource & {
  ticket: string;
  expires: number;
  access: CadAccess;
  format: CadFormat;
  etag: string;
  epoch: string;
  view?: { o: CadObject; ref: string };
};
type Task = CadTask<Sub>;
export type CadRuntime = CadService & {
  bindLeaseClient(client: Db): void;
  purgeDerived(org: string, id: string): Promise<void>;
  stop(): Promise<void>;
};
const globalKey = "torchling:cad:global:v1";
const MiB = 1048576;
export function sourceFormat(ext: string, intent: CadJobRequest["intent"], size: number) {
  if (!Number.isSafeInteger(size) || size <= 0) throw new CadFault("invalid_format");
  if (size > 200 * MiB) throw new CadFault("limit_exceeded");
  const format = cadFormat.safeParse(ext === "stp" ? "step" : ext === "igs" ? "iges" : ext).data;
  if (!format || (intent === "dxf") !== (format === "dwg"))
    throw new CadFault("unsupported_format");
  return format;
}
export function createCadRuntime(d: Docs, options?: CadOptions): CadRuntime {
  let prisma: Db | undefined,
    stopped = false,
    ready = false;
  const queue = new CadQueue<Sub>(),
    client = options?.client ?? cadClient();
  const tenants = new Set(options?.tenants ?? [d.org]),
    shutdown = new AbortController();
  const alert = options?.alert ?? ((code: string) => getLogger().warn("CAD runtime", { code }));
  const pending = new WeakMap<Task, Promise<void>>();
  let urgent = false;
  function readable(o: CadObject) {
    return (
      o.version === options?.version ||
      options?.previousKeys?.some((k) => k.version === o.version && k.until > Date.now())
    );
  }
  async function saveQueued(q: Task, s: Sub) {
    try {
      await authorized(s.access, async (db, t, r) => {
        same(s, t, r);
        q.abort.signal.throwIfAborted();
        await queueCad(db, s, t, q.job.jobId);
      });
    } catch (e) {
      q.abort.abort();
      queue.jobs.delete(q.job.jobId);
      if ((e as { code?: string }).code === "23505") throw new CadFault("queue_full");
      throw e;
    }
  }
  let running: Promise<void> | undefined, maintenance: Promise<void> | undefined;
  const tx = <T>(org: string, f: (db: DocTx) => Promise<T>) => engineTx(d.pool, org, f);
  const configured = () =>
    !!(
      options &&
      options.secret.length >= 32 &&
      options.version > 0 &&
      tenants.has(d.org) &&
      !stopped
    );
  function location(o: CadObject): CadLocation {
    const k =
      options?.version === o.version
        ? options
        : options?.previousKeys?.find((k) => k.version === o.version);
    if (!k) throw new CadFault("capability_disabled");
    const loc = cadIdentity(
      k.secret,
      o.version,
      o.org,
      o.doc,
      o.revision,
      o.sha,
      o.profile,
      o.generation,
    );
    requireDoc(o.key === loc.key);
    return loc;
  }
  async function authorized<T>(
    a: CadAccess,
    work: (db: DocTx, t: TicketRow, r: Revision, ext: string) => Promise<T>,
  ) {
    requireDoc(
      a.d.pool === d.pool && a.proof.org === a.d.org && tenants.has(a.d.org) && "token" in a.proof,
    );
    return withTicket(d.pool, a.proof, a.doc, "read", async (doc, t, r) => {
      requireDoc(
        doc.asset.current_revision_id === r.id && doc.asset.current_etag === r.etag,
        "REVISION_CHANGED",
        409,
      );
      return work(doc.tx, t, r, doc.asset.ext);
    });
  }
  function same(s: Sub, t: TicketRow, r: Revision) {
    requireDoc(
      s.ticket === t.id &&
        s.etag === r.etag &&
        s.revision === r.id &&
        s.sha === r.content_sha256 &&
        s.epoch === `${t.bound_global_epoch}/${t.bound_user_epoch}`,
    );
  }
  async function releaseView(s: Sub) {
    const view = s.view;
    s.view = undefined;
    if (view) await tx(s.org, (db) => releaseCad(db, view.o, view.ref, false));
  }
  async function leave(q: Task, s: Sub) {
    queue.release(q, s.ticket);
    if (q.abort.signal.aborted && q.job.status === "queued") {
      await pending.get(q);
      await record(q, new CadFault("cancelled"));
    }
    await releaseView(s);
  }
  async function recheck(q: Task) {
    for (const s of q.subscriptions.values()) {
      try {
        await authorized(s.access, async (db, t, r) => {
          same(s, t, r);
          if (s.view) {
            requireDoc(readable(s.view.o));
            await renewCad(db, s.view.o, t, s.view.ref);
          }
        });
      } catch {
        await leave(q, s);
      }
    }
  }
  async function first<T>(
    task: Task,
    work: (s: Sub, db: DocTx, t: TicketRow, r: Revision) => Promise<T>,
  ) {
    for (const s of task.subscriptions.values()) {
      try {
        return await authorized(s.access, async (db, t, r) => {
          same(s, t, r);
          task.abort.signal.throwIfAborted();
          return work(s, db, t, r);
        });
      } catch (e) {
        if (!(e instanceof DocError) || e.status === 503) throw e;
        await leave(task, s);
      }
    }
    throw new CadFault("revoked");
  }
  async function remove(row: CadRow, signal: AbortSignal) {
    const op = (action: "claim" | "check" | "finish") =>
      tx(row.org, (db) => evictCad(db, row, action));
    const loc = location(row);
    if (!(await op("claim")) || !(await op("check"))) return;
    signal.throwIfAborted();
    await client.remove(loc);
    requireDoc(await op("finish"));
  }
  async function clean(signal: AbortSignal, forOrg?: string) {
    const health = await client.health();
    if (health.sealed) throw new CadFault("resource_pressure");
    const entries: CadRow[] = [];
    let tenantUsed = 0;
    for (const org of tenants) {
      signal.throwIfAborted();
      const data = await tx(org, async (db) => {
        if (!(await hasCadSchema(db))) throw new CadFault("capability_disabled");
        await reconcileCad(db, org);
        return listCad(db, org);
      });
      if (forOrg === org) tenantUsed = data.used;
      entries.push(...data.rows);
    }
    ready = health.open && Object.keys(health.profiles).length > 0;
    const wanted = forOrg ? worstCadOutput + 8 * MiB : 0;
    const victims = new Set<CadRow>();
    for (const row of entries)
      if (
        (row.invalid || ["quarantined", "evicting"].includes(row.state)) &&
        !row.active &&
        !row.pinned &&
        row.reproducible
      )
        victims.add(row);
    function plan(rows: CadRow[], quota: number, used: number) {
      const candidates = rows
        .filter((r) => r.state === "ready" && !victims.has(r))
        .map((r) => ({ ...r, key: `${r.org}/${r.generation}` }));
      const reclaimed = rows.reduce((sum, r) => sum + (victims.has(r) ? r.bytes : 0), 0);
      const result = cadVictims(
        candidates,
        Date.now(),
        quota,
        Math.max(0, used - reclaimed),
        wanted,
      );
      for (const r of rows) if (result.remove.includes(`${r.org}/${r.generation}`)) victims.add(r);
    }
    if (forOrg)
      plan(
        entries.filter((r) => r.org === forOrg),
        health.tenantQuota,
        tenantUsed,
      );
    plan(entries, health.capacity, health.capacity - health.available);
    for (const row of victims) await remove(row, signal);
    if (forOrg) {
      const { used } = await tx(forOrg, (db) => listCad(db, forOrg));
      if (used + wanted > health.tenantQuota) throw new CadFault("quota_exceeded");
    }
  }
  function scheduleClean() {
    const db = prisma;
    if (stopped || !db || !configured() || maintenance || running) return;
    urgent = false;
    maintenance = withLease(db, globalKey, { ttlMs: 30000, signal: shutdown.signal }, (l) =>
      clean(l.signal),
    )
      .catch((e) => {
        if (!(e instanceof LeaseHeldError)) {
          ready = false;
          alert("cleanup_pending");
        }
      })
      .finally(() => {
        maintenance = undefined;
        if (urgent) scheduleClean();
      });
  }
  async function execute(task: Task, db: Db, lease: HeldLease) {
    const opt = options;
    if (!opt?.reserve) throw new CadFault("capability_disabled");
    const jobId = task.job.jobId;
    const active = AbortSignal.any([task.abort.signal, lease.signal, shutdown.signal]);
    await clean(active, task.org);
    const health = await client.health();
    if (!health.open) throw new CadFault("resource_pressure");
    return opt.reserve(4 * 2 ** 30, active, async (other, budget) => {
      const signal = AbortSignal.any([active, budget]);
      signal.throwIfAborted();
      const { object, revision, access, loc, format } = await first(task, async (s, sql, _t, r) => {
        if (health.profiles[s.format] !== s.profile) throw new CadFault("capability_disabled");
        const loc = cadIdentity(
          opt.secret,
          opt.version,
          s.org,
          s.doc,
          s.revision,
          s.sha,
          s.profile,
          randomUUID(),
        );
        const object: CadObject = {
          org: s.org,
          doc: s.doc,
          revision: s.revision,
          profile: s.profile,
          sha: s.sha,
          intent: s.intent,
          version: loc.version,
          key: loc.key,
          generation: loc.generation,
          jobId,
        };
        const existing = await findCad(sql, s);
        if (existing && readable(existing.object)) throw new CadFault("revision_changed");
        await stageCad(sql, object);
        return { object, revision: r, access: s.access, loc, format: s.format };
      });
      const size = Number(revision.size_bytes);
      const head = await readBytes(access.d, revision, 0, Math.min(size, MiB));
      const version = format === "dwg" ? head.toString("latin1", 0, 6) : undefined;
      if (version && !/^AC\d{4}$/.test(version)) throw new CadFault("invalid_format");
      async function* bytes() {
        const hash = createHash("sha256");
        for (let start = 0; start < size; start += MiB) {
          signal.throwIfAborted();
          const b =
            start === 0
              ? head
              : await readBytes(access.d, revision, start, Math.min(MiB, size - start));
          hash.update(b);
          yield b;
        }
        if (hash.digest("hex") !== object.sha) throw new CadFault("revision_changed");
      }
      const product = await client.convert(
        { loc, format, revision: object.revision, sha: object.sha, size, other, version },
        bytes(),
        signal,
      );
      signal.throwIfAborted();
      await db.$transaction(async (fence) => {
        await assertLeaseHeld(fence, lease);
        await first(task, async (_s, sql) => {
          signal.throwIfAborted();
          await publishCad(sql, object, product);
          signal.throwIfAborted();
        });
      });
      task.job = { jobId, status: "succeeded", manifest: product.manifest };
    });
  }
  async function work(q: Task) {
    const db = prisma,
      signal = q.abort.signal;
    if (!db) return;
    try {
      await pending.get(q);
    } catch {
      return;
    }
    let checking = false;
    const timer = setInterval(() => {
      if (checking) {
        q.abort.abort();
        return;
      }
      checking = true;
      recheck(q)
        .catch(() => q.abort.abort())
        .finally(() => {
          checking = false;
        });
    }, 3000);
    try {
      await retry(
        () =>
          withLease(db, globalKey, { ttlMs: 30000, signal }, async (l) => {
            try {
              await execute(q, db, l);
            } catch (e) {
              await record(q, e);
              throw e;
            }
          }),
        { attempts: 7, signal, retryable: (e) => e instanceof LeaseHeldError },
      );
    } catch (e) {
      if (q.job.status === "running") await record(q, e);
    } finally {
      clearInterval(timer);
    }
  }
  async function record(q: Task, e: unknown) {
    const code = q.abort.signal.aborted
      ? "cancelled"
      : e instanceof CadFault
        ? e.code
        : e instanceof LeaseHeldError
          ? "resource_pressure"
          : "conversion_failed";
    const jobId = q.job.jobId;
    const result =
      code === "timed_out" || code === "cancelled"
        ? ({ jobId, status: code } as const)
        : ({ jobId, status: "failed", reason: code } as const);
    q.job = result;
    try {
      await tx(q.org, (db) => failCad(db, q.org, result));
    } catch {
      alert("reconciliation_required");
    }
  }
  function pump() {
    if (running || stopped) return;
    running = (async () => {
      await maintenance;
      for (let q = queue.next(); q && !stopped; q = queue.next()) await work(q);
    })()
      .catch(() => alert("queue_failure"))
      .finally(() => {
        running = undefined;
        if (urgent) scheduleClean();
        if ([...queue.jobs.values()].some((t) => t.job.status === "queued")) pump();
      });
  }
  async function lookup<T>(
    a: CadAccess,
    id: string,
    work: (q: Task, s: Sub, db: DocTx, t: TicketRow) => Promise<T>,
  ) {
    return authorized(a, async (db, t, r) => {
      const q = queue.jobs.get(id),
        s = q?.subscriptions.get(t.id);
      requireDoc(q && s && q.org === t.org && q.doc === a.doc);
      same(s, t, r);
      return work(q, s, db, t);
    });
  }
  async function open(a: CadAccess, input: CadJobRequest) {
    ready = false;
    const info = await authorized(a, async (db, t, r, ext) => {
      if (!configured() || !prisma || !(await hasCadSchema(db)))
        throw new CadFault("capability_disabled");
      if (r.id !== input.revisionId) throw new CadFault("revision_changed");
      return { format: sourceFormat(ext, input.intent, Number(r.size_bytes)), ticket: t.id };
    });
    const db = prisma;
    if (!db) throw new CadFault("capability_disabled");
    await db.$queryRaw`select 1 from "leases" where false`;
    const health = await client.health();
    const profile = health.profiles[info.format];
    if (!profile) throw new CadFault("capability_disabled");
    ready = health.open;
    const { s, hit } = await authorized(a, async (db, t, r) => {
      requireDoc(t.id === info.ticket && r.id === input.revisionId);
      const s: Sub = {
        access: a,
        ticket: t.id,
        expires: t.expires_at.getTime(),
        epoch: `${t.bound_global_epoch}/${t.bound_user_epoch}`,
        etag: r.etag,
        org: t.org,
        doc: a.doc,
        revision: r.id,
        sha: r.content_sha256,
        intent: input.intent,
        format: info.format,
        profile,
      };
      const hit = await findCad(db, s);
      if (hit && !readable(hit.object)) return { s, hit: undefined };
      if (hit) s.view = { o: hit.object, ref: await refCad(db, hit.object, t, "view") };
      return { s, hit };
    });
    const key = JSON.stringify([s.revision, s.sha, s.profile]);
    try {
      if (hit) {
        const loc = location(hit.object);
        for (const part of hit.product.manifest.parts) {
          const sha = hit.product.digests[part.kind];
          requireDoc(sha);
          await client.read({ loc, kind: part.kind, size: part.size, sha, start: 0, length: 0 });
        }
        await authorized(a, async (db, t, r) => {
          same(s, t, r);
          requireDoc(await findCad(db, s, hit.object.jobId));
        });
      } else {
        if (!options?.reserve) throw new CadFault("capability_disabled");
        if (!health.open) throw new CadFault("resource_pressure");
      }
      const old = hit && queue.jobs.get(hit.object.jobId)?.subscriptions.get(s.ticket);
      if (old) await releaseView(old);
      const q = queue.submit(
        key,
        s,
        Date.now(),
        hit
          ? { status: "succeeded", jobId: hit.object.jobId, manifest: hit.product.manifest }
          : undefined,
      );
      if (!q) throw new CadFault("queue_full");
      const initial = q.job;
      if (!hit && q.job.status === "queued" && !pending.has(q)) {
        const saved = saveQueued(q, s);
        pending.set(q, saved);
        await saved;
      } else await pending.get(q);
      pump();
      return initial;
    } catch (e) {
      await releaseView(s);
      if (hit && e instanceof CadFault && e.code === "invalid_output" && !health.sealed) {
        await tx(s.org, (db) => quarantineCad(db, hit.object));
        scheduleClean();
      }
      throw e;
    }
  }
  async function sweep() {
    for (const q of queue.jobs.values()) {
      if (q.job.status === "queued" && q.until <= Date.now()) {
        q.abort.abort();
        await record(q, new CadFault("cancelled"));
      }
      if (q.job.status !== "running") await recheck(q);
    }
    queue.sweep();
    scheduleClean();
  }
  const interval = setInterval(() => {
    sweep().catch(() => alert("sweep_failed"));
  }, 30000);
  interval.unref();
  return {
    get available() {
      return configured() && !!prisma && ready && !!options?.reserve;
    },
    bindLeaseClient(value) {
      if (stopped || (prisma && prisma !== value)) throw new CadFault("capability_disabled");
      prisma = value;
      scheduleClean();
    },
    open,
    async get(a, id) {
      const data = await lookup(a, id, async (q, s, db, t) => {
        if (q.job.status === "succeeded") {
          const hit = await findCad(db, s, id);
          requireDoc(
            hit && readable(hit.object) && hit.object.generation === q.job.manifest.generation,
          );
          if (!s.view) s.view = { o: hit.object, ref: await refCad(db, hit.object, t, "view") };
          return { jobId: id, status: "succeeded" as const, manifest: hit.product.manifest };
        }
        return q.job;
      });
      if (data.status === "succeeded") {
        const health = await client.health();
        await lookup(a, id, async (_q, s) =>
          requireDoc(health.profiles[s.format] === s.profile, "STALE_PROFILE", 409),
        );
      }
      return data;
    },
    async part(a, id, kind, start, length, signal) {
      const data = await lookup(a, id, async (q, s, db, t) => {
        const hit = await findCad(db, s, id);
        const p = hit?.product.manifest.parts.find((p) => p.kind === kind),
          sha = hit?.product.digests[kind];
        requireDoc(
          q.job.status === "succeeded" &&
            hit &&
            p &&
            sha &&
            readable(hit.object) &&
            hit.object.generation === q.job.manifest.generation &&
            length > 0 &&
            length <= MiB &&
            start >= 0 &&
            start + length <= p.size,
        );
        return { o: hit.object, ref: await refCad(db, hit.object, t, "read"), size: p.size, sha };
      });
      let touch = false;
      try {
        const bytes = await client.read(
          { loc: location(data.o), kind, size: data.size, sha: data.sha, start, length },
          signal,
        );
        const health = await client.health();
        await lookup(a, id, async (_q, s, db) => {
          requireDoc(
            health.profiles[s.format] === s.profile && readable(data.o),
            "STALE_PROFILE",
            409,
          );
          requireDoc((await findCad(db, s, id))?.object.generation === data.o.generation);
        });
        touch = health.open;
        return bytes;
      } catch (e) {
        if (
          e instanceof CadFault &&
          e.code === "invalid_output" &&
          !(await client.health()).sealed
        ) {
          await tx(data.o.org, (db) => quarantineCad(db, data.o));
        }
        throw e;
      } finally {
        await tx(data.o.org, (db) => releaseCad(db, data.o, data.ref, touch));
      }
    },
    async release(a, id) {
      const { q, s } = await lookup(a, id, async (q, s) => ({ q, s }));
      await leave(q, s);
    },
    async purgeDerived(org, id) {
      requireDoc(tenants.has(org));
      await tx(org, async (db) => {
        if (await hasCadSchema(db)) {
          await docLock(db, org, id);
          await invalidateCad(db, org, id);
        }
      });
      for (const q of queue.jobs.values())
        if (q.org === org && q.doc === id)
          for (const s of q.subscriptions.values()) await leave(q, s);
      urgent = true;
      scheduleClean();
    },
    async stop() {
      stopped = true;
      clearInterval(interval);
      shutdown.abort();
      const views = [...queue.jobs.values()].flatMap((q) =>
        [...q.subscriptions.values()].map((s) => leave(q, s)),
      );
      await Promise.all([maintenance, running, ...views]);
    },
  };
}
export function bindLeaseClient(runtime: CadRuntime, client: Db) {
  runtime.bindLeaseClient(client);
}
export function purgeDerived(runtime: CadRuntime, org: string, id: string) {
  return runtime.purgeDerived(org, id);
}
export function stop(runtime: CadRuntime) {
  return runtime.stop();
}
