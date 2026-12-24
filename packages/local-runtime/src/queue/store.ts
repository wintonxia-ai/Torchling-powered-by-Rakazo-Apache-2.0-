import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Lease } from "@rakazo/contracts/stage-a";
import { LocalRuntimeProtocolSchema } from "@rakazo/contracts/stage-a";
import type { Frame, Identity, Proof } from "../transport/protocol.js";
import { digest, sameAttempt, verify } from "../transport/protocol.js";

type Row = {
  run_id: string;
  command_id: string;
  operation_id: string;
  digest: string;
  state: string;
  identity: string;
  lease: string;
};
export function queuePath(dir: string, origin: string, deviceId: string) {
  return join(dir, `${createHash("sha256").update(`${origin}\0${deviceId}`).digest("hex")}.sqlite`);
}
export class Queue {
  private db: DatabaseSync;
  private pending = new Map<string, Map<string, string>>();
  // Deliberately volatile. No approval survives reconnection or process restart.
  expectApproval(request: Frame<"approval">) {
    const row = this.row(request.runId);
    const map = this.pending.get(request.runId) ?? new Map<string, string>();
    if (
      row.state !== "running" ||
      row.command_id !== request.commandId ||
      request.decision !== "pending" ||
      digest(JSON.parse(row.lease)) !== digest(request.lease) ||
      map.has(request.approvalId) ||
      map.size >= 32
    )
      throw Error("approval unavailable");
    map.set(request.approvalId, digest(request));
    this.pending.set(request.runId, map);
  }
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS commands(command_id TEXT PRIMARY KEY,digest TEXT NOT NULL,run_id TEXT UNIQUE NOT NULL,state TEXT NOT NULL,operation_id TEXT UNIQUE NOT NULL,identity TEXT NOT NULL,lease TEXT NOT NULL,disposition TEXT UNIQUE);
 CREATE TABLE IF NOT EXISTS outbox(run_id TEXT NOT NULL REFERENCES commands(run_id), seq INTEGER NOT NULL,digest TEXT NOT NULL,event TEXT NOT NULL,event_id TEXT UNIQUE NOT NULL,PRIMARY KEY(run_id,seq));
 CREATE TABLE IF NOT EXISTS checkpoint(run_id TEXT PRIMARY KEY REFERENCES commands(run_id),through_seq INTEGER NOT NULL DEFAULT 0,workspace_ref TEXT,session_ref TEXT,turn_ref TEXT,process_ref TEXT,lock_ref TEXT);`);
  }
  close() {
    this.pending.clear();
    if (this.db.isOpen) this.db.close();
  }
  private atomic<T>(fn: () => T) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  private row(run: string) {
    const row = this.db.prepare("SELECT * FROM commands WHERE run_id=?").get(run) as
      | Row
      | undefined;
    if (!row) throw Error("unknown run");
    return row;
  }
  savedLease(run: string): Lease {
    return JSON.parse(this.row(run).lease);
  }
  status(run: string) {
    return this.row(run).state;
  }
  cursors() {
    return this.db
      .prepare("SELECT run_id as runId, CAST(through_seq AS TEXT) as ack FROM checkpoint")
      .all() as { runId: string; ack: string }[];
  }
  accept(input: unknown, live: Lease, identity: Identity, now = Date.now()) {
    const f = verify(input, live, identity, now);
    if (f.kind !== "dispatch") throw Error("expected dispatch");
    const result = this.atomic(() => {
      const rows = this.db
        .prepare("SELECT * FROM commands WHERE command_id=? OR operation_id=? OR run_id=?")
        .all(f.commandId, f.operationId, f.runId) as Row[];
      if (rows.length) {
        const old = rows[0];
        if (
          rows.length === 1 &&
          old?.digest === f.digest &&
          old.identity === digest(identity) &&
          old.state !== "frozen"
        )
          return "replay";
        this.db
          .prepare(
            "UPDATE commands SET state='frozen' WHERE command_id=? OR operation_id=? OR run_id=?",
          )
          .run(f.commandId, f.operationId, f.runId);
        return "conflict";
      }
      this.db
        .prepare("INSERT INTO commands VALUES(?,?,?,'queued',?,?,?,NULL)")
        .run(f.commandId, f.digest, f.runId, f.operationId, digest(identity), JSON.stringify(live));
      this.db
        .prepare("INSERT INTO checkpoint(run_id,workspace_ref) VALUES(?,?)")
        .run(f.runId, identity.workspace);
      return "new";
    });
    if (result === "conflict") throw Error("operation frozen");
    const accepted: Frame<"accepted"> = {
      kind: "accepted",
      v: 1,
      deviceId: f.deviceId,
      connectionId: f.connectionId,
      runId: f.runId,
      commandId: f.commandId,
      digest: f.digest,
    };
    return { accepted, replay: result === "replay" };
  }
  claim(run: string, now = Date.now()) {
    return this.atomic(() => {
      const row = this.row(run);
      if (Date.parse(JSON.parse(row.lease).expiresAt) <= now) throw Error("expired");
      return (
        this.db
          .prepare("UPDATE commands SET state='running' WHERE run_id=? AND state='queued'")
          .run(run).changes === 1
      );
    });
  }
  active() {
    return this.db
      .prepare(
        "SELECT run_id FROM commands WHERE state IN ('running','unknown','stopping','frozen','queued')",
      )
      .all()
      .map((r) => String(r.run_id));
  }
  stop(run: string) {
    this.pending.delete(run);
    this.db
      .prepare(
        "UPDATE commands SET state=CASE state WHEN 'queued' THEN 'cancelled' ELSE 'stopping' END WHERE run_id=? AND state IN ('queued','running','unknown')",
      )
      .run(run);
  }
  finish(run: string, exited: boolean) {
    this.pending.delete(run);
    this.db
      .prepare(
        "UPDATE commands SET state=? WHERE run_id=? AND state IN ('running','stopping','unknown')",
      )
      .run(exited ? "finished" : "unknown", run);
  }
  checkpoint(run: string, p: Proof) {
    const row = this.row(run);
    if (
      row.identity !== digest(p.identity) ||
      !p.authorized ||
      row.state !== "running" ||
      p.fence !== JSON.parse(row.lease).fence
    )
      throw Error("wrong session");
    this.db
      .prepare(
        "UPDATE checkpoint SET session_ref=?,turn_ref=?,process_ref=?,lock_ref=? WHERE run_id=?",
      )
      .run(p.session, p.turn, p.process, p.lock, run);
  }
  hasTail(run: string, fromSeq: string) {
    const from = BigInt(fromSeq);
    if (from < 1n || from > 9223372036854775807n) throw Error("bad gap");
    this.row(run);
    return !!this.db
      .prepare("SELECT 1 FROM outbox WHERE run_id=? AND seq>=? LIMIT 1")
      .get(run, from);
  }
  reconcile(run: string, p: Proof, live: Lease, now = Date.now(), allowLateReceipt = false) {
    const row = this.row(run);
    const cp = this.db
      .prepare(
        "SELECT session_ref,turn_ref,lock_ref,process_ref,CAST(through_seq AS TEXT) AS cursor FROM checkpoint WHERE run_id=?",
      )
      .get(run);
    const lease: Lease = JSON.parse(row.lease);
    const valid =
      cp &&
      row.identity === digest(p.identity) &&
      digest(lease) === digest(live) &&
      (Date.parse(lease.expiresAt) > now || (allowLateReceipt && row.state === "finished")) &&
      sameAttempt(
        {
          identity: p.identity,
          session: String(cp.session_ref ?? ""),
          turn: String(cp.turn_ref ?? ""),
          process: String(cp.process_ref ?? ""),
          lock: String(cp.lock_ref ?? ""),
          throughSeq: String(cp.cursor),
          authorized: true,
          fence: lease.fence,
        },
        p,
      );
    if (!valid) {
      this.db
        .prepare(
          "UPDATE commands SET state='unknown' WHERE run_id=? AND state IN ('running','queued')",
        )
        .run(run);
      return false;
    }
    return row.state === "running" || row.state === "finished";
  }
  control(input: unknown, live: Lease, identity: Identity, now = Date.now()) {
    const f = verify(input, live, identity, now);
    if (
      f.kind !== "cancel" &&
      f.kind !== "cancel_subagent" &&
      f.kind !== "renew" &&
      f.kind !== "approval"
    )
      throw Error("expected control");
    const row = this.row(f.runId);
    const previous: Lease = JSON.parse(row.lease);
    if (
      digest(identity) !== row.identity ||
      previous.fence !== live.fence ||
      ("commandId" in f && f.commandId !== row.command_id)
    )
      throw Error("wrong attempt");
    if (f.kind === "cancel") {
      this.atomic(() => {
        const changed = this.db
          .prepare(
            "UPDATE commands SET disposition=? WHERE run_id=? AND (disposition IS NULL OR disposition=?)",
          )
          .run(f.dispositionId, f.runId, f.dispositionId);
        if (!changed.changes) throw Error("disposition conflict");
        this.stop(f.runId);
      });
    } else if (f.kind === "renew") {
      if (
        Date.parse(previous.expiresAt) <= now ||
        Date.parse(live.expiresAt) < Date.parse(previous.expiresAt) ||
        !["queued", "running"].includes(row.state)
      )
        throw Error("cannot extend");
      this.db
        .prepare("UPDATE commands SET lease=? WHERE run_id=?")
        .run(JSON.stringify(live), f.runId);
    } else if (
      row.state !== "running" ||
      (f.kind === "approval" && f.decision === "pending") ||
      digest(previous) !== digest(live)
    )
      throw Error("approval unavailable");
    if (f.kind === "approval") {
      const pending = this.pending.get(f.runId);
      const expected = pending?.get(f.approvalId);
      pending?.delete(f.approvalId);
      const { authorization: _authorization, ...body } = f;
      if (!expected || expected !== digest({ ...body, decision: "pending" }))
        throw Error("approval conflict");
    }
    return f;
  }
  append(input: unknown) {
    const f = LocalRuntimeProtocolSchema.parse(input);
    if (f.kind !== "event") throw Error("expected event");
    return this.atomic(() => {
      const row = this.row(f.runId);
      const lease: Lease = JSON.parse(row.lease);
      if (lease.fence !== f.fence || lease.deviceId !== f.deviceId || row.state === "frozen")
        throw Error("wrong event");
      const next = this.db
        .prepare("SELECT CAST(coalesce(max(seq),0)+1 AS TEXT) AS n FROM outbox WHERE run_id=?")
        .get(f.runId);
      if (String(next?.n) !== f.seq) throw Error("event sequence");
      this.db
        .prepare("INSERT INTO outbox VALUES(?,?,?,?,?)")
        .run(f.runId, BigInt(f.seq), digest(f), JSON.stringify(f), f.eventId);
      return f;
    });
  }
  replay(input: unknown) {
    const f = LocalRuntimeProtocolSchema.parse(input);
    if (f.kind !== "ack" && f.kind !== "gap") throw Error("expected cursor");
    const row = this.row(f.runId);
    if (f.deviceId !== JSON.parse(row.lease).deviceId || row.state === "frozen")
      throw Error("wrong cursor");
    if (f.kind === "ack") {
      const n = BigInt(f.throughSeq);
      const updated = this.db
        .prepare(
          "UPDATE checkpoint SET through_seq=max(through_seq,?) WHERE run_id=? AND ?<=(SELECT coalesce(max(seq),0) FROM outbox WHERE run_id=?)",
        )
        .run(n, f.runId, n, f.runId);
      if (!updated.changes) throw Error("future ack");
      return [];
    }
    if (f.fromSeq === "0") throw Error("bad gap");
    return this.db
      .prepare("SELECT event,digest FROM outbox WHERE run_id=? AND seq>=? ORDER BY seq")
      .all(f.runId, BigInt(f.fromSeq))
      .map((r) => {
        const event = JSON.parse(String(r.event));
        if (digest(event) !== r.digest) throw Error("outbox corrupt");
        return LocalRuntimeProtocolSchema.parse({ ...event, connectionId: f.connectionId });
      });
  }
}
