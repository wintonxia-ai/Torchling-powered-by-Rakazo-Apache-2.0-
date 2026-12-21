import { check } from "../wave1/acl/local.mjs";
import { loadBundle, sha } from "./bundle.mjs";
import { identity, inspect, installed, lockInputs } from "./controls.mjs";

const stop = "--confirm-stopped=writers-and-consumers";
const source = "--confirm-source=tl3-local-synthetic";
const backup = "--confirm-restore=independently-verified";
const utc = (s) =>
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString() === s;
function field(arg, prefix) {
  check(typeof arg === "string" && arg.startsWith(prefix), "missing required deployment option");
  return arg.slice(prefix.length);
}
function digest(arg, prefix) {
  const value = field(arg, prefix);
  check(/^[a-f0-9]{64}$/.test(value) && new Set(value).size > 1, "expected reviewed SHA256");
  return value;
}

// The offline operator supplies the independently recorded approval and restore receipts.
// Neither the source nor the backup is inferred from the current connection.
export function parse(args) {
  const [
    flag,
    db,
    id,
    begin,
    end,
    approval,
    dump,
    restore,
    action = "--preview",
    stopped,
    approved,
    verified,
  ] = args;
  check(
    flag === "--offline-window" && db === "--target=torchling3" && id === "--oid=16384",
    "fixed offline target required",
  );
  const from = field(begin, "--from=");
  const expires = field(end, "--expires=");
  check(utc(from) && utc(expires) && Date.parse(from) < Date.parse(expires), "invalid UTC window");
  const ticket = digest(approval, "--approval-sha256=");
  const snapshot = digest(dump, "--backup-sha256=");
  const other = field(restore, "--restored-oid=");
  check(
    ticket !== snapshot &&
      /^[1-9][0-9]{4,9}$/.test(other) &&
      Number(other) > 16384 &&
      Number(other) <= 4294967295,
    "independent restore proof required",
  );
  const scope = {
    db: "torchling3",
    oid: 16384,
    profile: "approved-window",
    from,
    expires,
    ticket,
    snapshot,
    restored: Number(other),
  };
  if (action === "--preview") {
    check(args.length === 8 || args.length === 9, "unexpected preview arguments");
    return { scope, mode: "preview" };
  }
  check(
    args.length === 12 && stopped === stop && approved === source && verified === backup,
    "confirm offline status, sources and restore",
  );
  return { scope, mode: "apply", approval: digest(action, "--apply=") };
}

export function fixedWindow(client, args) {
  return processBatch(client, parse(args));
}

// The fixture has no approval ticket, no fixed-target flags and no deployment CLI.
// OID and host checks run on the actual clone connection before any DDL.
export function snapshotRun(client, db, oid, window, mode = "preview", approval) {
  check(
    /^torchling_acl_[0-9a-f]{20}$/.test(db) && Number.isSafeInteger(oid) && oid > 16384,
    "snapshot only",
  );
  check(["preview", "apply", "rollback"].includes(mode), "unknown fixture action");
  const scope = { db, oid, profile: "snapshot-clone", from: window.from, expires: window.expires };
  return processBatch(client, { scope, mode, approval });
}

async function processBatch(c, { scope, mode, approval }) {
  const bundle = loadBundle();
  const write = mode !== "preview";
  await c.query(write ? "BEGIN READ WRITE" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await c.query(
      "SET LOCAL search_path=pg_catalog,pg_temp; SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='30s'; SET LOCAL TIME ZONE 'UTC'",
    );
    check(
      (await c.query("SHOW transaction_read_only")).rows[0].transaction_read_only ===
        (write ? "off" : "on"),
      "transaction mode",
    );
    await identity(c, scope);
    if (write) await lockInputs(c);
    const before = await inspect(c, scope, bundle);
    const confirmation = sha(JSON.stringify({ scope, bundle: bundle.id, before }));
    const result = {
      mode,
      profile: scope.profile,
      target: scope.db,
      oid: scope.oid,
      from: scope.from,
      expires: scope.expires,
      bundle: bundle.id,
      queue: "1-20",
      policies: 4,
      jobs: 0,
      pending: before.count,
      reviewed: before.reviewed,
      before: before.catalog.fingerprint,
      confirmation,
    };
    if (write) {
      check(approval === confirmation, "preview, target, scope or batch changed");
      await c.query(bundle.gate);
      await c.query(
        `INSERT INTO pg_temp.wave1_permit(slot,profile,target_name,target_oid,proof_xid,opens,closes,digests)
      VALUES(true,$1,$2,$3,pg_current_xact_id(),$4,$5,$6)`,
        [scope.profile, scope.db, scope.oid, scope.from, scope.expires, bundle.digests],
      );
      for (const sql of bundle.stages) {
        await identity(c, scope);
        await c.query(sql);
      }
      const {
        rows: [permit],
      } = await c.query("SELECT step FROM pg_temp.wave1_permit WHERE slot");
      check(permit.step === 6, "incomplete migration");
      await c.query("DROP FUNCTION pg_temp.wave1_stage(integer,text)");
      const after = await inspect(c, scope, bundle);
      check(
        after.source === before.source &&
          after.started === before.started &&
          after.catalog.fingerprint === installed,
        "source or resulting catalog mismatch",
      );
      result.after = after.catalog.fingerprint;
      result.steps = permit.step;
    }
    await identity(c, scope);
    await c.query(mode === "rollback" ? "ROLLBACK" : "COMMIT");
    return result;
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  }
}
