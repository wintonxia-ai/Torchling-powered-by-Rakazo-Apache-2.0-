import { execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  openSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { exact, validId } from "./inventory.mjs";
import { trustedData, verifyRelease } from "./verify-release.mjs";
import { cli, ensure, equal, options, regular, sha256 } from "./web-gate.mjs";

const stages = [
  "freeze-writes-pairing-dispatch-delivery",
  "drain-inflight",
  "capture-watermarks",
  "switch-application-group",
  "probe-ready-heartbeat-login-wss-receipts",
  "resume-in-stages",
];
// The controller (outside both releases) owns the lock, trust anchors and operational
// credentials. Its adapter must enforce the live release fence and idempotency keys.
export function rollback(args, env = process.env) {
  const started = performance.now();
  const id = args.release,
    target = env.TL_TARGET,
    control = env.TL_CONTROL_DIR;
  ensure(
    validId(id) &&
      validId(target) &&
      isAbsolute(control) &&
      realpathSync.native(control) === control,
  );
  ensure(!args.target || args.target === target);
  const apply = args.apply === true,
    ticket = args["change-ticket"];
  if (apply)
    ensure(
      !args["dry-run"] && args.target === target && validId(ticket),
      "explicit target and change ticket required",
    );
  else ensure(!ticket);
  const lock = join(control, "rollback.lock");
  const fd = apply ? openSync(lock, "wx", 0o600) : undefined;
  try {
    const publicKey = join(control, "release.pub");
    function release(name) {
      const dir = join(control, "releases", name);
      const verified = verifyRelease(join(dir, "bundle"), join(dir, "manifest.json"), {
        "public-key": publicKey,
        signature: join(dir, "manifest.sig"),
      });
      ensure(verified.target === target && verified.releaseId === name);
      return verified;
    }
    const live = regular(join(control, "current")).toString().trim();
    ensure(validId(live) && live !== id);
    const current = release(live),
      previous = release(id);
    ensure(current.previous.releaseId === id && equal(current.previous.sha256, previous.sha256));
    const plan = { target, from: live, release: id, sha256: previous.sha256, steps: stages };
    if (!apply) return { ...plan, dryRun: true };
    const approved = trustedData(join(control, "tickets", ticket + ".json"), {
      "public-key": join(control, "change.pub"),
      signature: join(control, "tickets", ticket + ".sig"),
    });
    const binding = JSON.parse(approved.toString("utf8"));
    exact(binding, [
      "ticket",
      "target",
      "from",
      "release",
      "currentSha256",
      "releaseSha256",
      "adapterSha256",
      "expiresAt",
      "compatible",
    ]);
    ensure(
      binding.compatible === true &&
        binding.ticket === ticket &&
        binding.target === target &&
        binding.release === id &&
        binding.from === live &&
        equal(binding.currentSha256, current.sha256) &&
        equal(binding.releaseSha256, previous.sha256),
    );
    const adapter = join(control, "application-switch.mjs");
    const journal = join(control, "state", ticket + ".json");
    const state = existsSync(journal)
      ? JSON.parse(regular(journal).toString("utf8"))
      : { approval: sha256(approved), completed: 0 };
    ensure(
      equal(state.approval, sha256(approved)) &&
        Number.isInteger(state.completed) &&
        state.completed >= 0 &&
        state.completed <= stages.length,
    );
    function execute(step) {
      ensure(
        Date.parse(binding.expiresAt) > Date.now() &&
          equal(sha256(regular(adapter)), binding.adapterSha256),
      );
      const response = execFileSync(
        process.execPath,
        [adapter, step, target, live, id, ticket, previous.sha256],
        {
          env: { SystemRoot: Reflect.get(process.env, "SystemRoot"), PATH: process.env.PATH },
          stdio: "pipe",
          windowsHide: true,
          timeout: 120000,
          killSignal: "SIGKILL",
          cwd: control,
        },
      );
      const receipt = JSON.parse(response.toString("utf8"));
      ensure(
        receipt.ok === true &&
          receipt.step === step &&
          receipt.target === target &&
          receipt.ticket === ticket &&
          equal(receipt.sha256, previous.sha256),
      );
    }
    // Recheck compatibility and live state even when resuming a partially completed ticket.
    execute("check-live-schema-roles-protocol-key-versions");
    for (const step of stages.slice(state.completed)) {
      if (step === "switch-application-group") ensure(equal(release(id).sha256, previous.sha256));
      execute(step);
      state.completed++;
      const tmp = journal + ".next";
      writeFileSync(tmp, JSON.stringify({ ...state, step, time: new Date().toISOString() }), {
        flag: "wx",
        mode: 0o600,
        flush: true,
      });
      renameSync(tmp, journal);
    }
    return {
      ...plan,
      dryRun: false,
      completed: state.completed,
      elapsedMs: Math.ceil(performance.now() - started),
    };
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
      unlinkSync(lock);
    }
  }
}
if (import.meta.main)
  await cli("rollback", () =>
    rollback(options(["release", "target", "change-ticket"], ["dry-run", "apply"])),
  );
