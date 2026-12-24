import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { Lease, LocalRuntimeProtocol } from "@rakazo/contracts/stage-a";
import {
  currentLeaseFor,
  incompatibleRuntime,
  LocalRuntimeProtocolSchema,
  supportsHarnessEnvelope,
} from "@rakazo/contracts/stage-a";
export type Frame<K extends LocalRuntimeProtocol["kind"]> = Extract<
  LocalRuntimeProtocol,
  { kind: K }
>;
export function negotiated(frame: Frame<"ready">, version: string, digest: string | undefined) {
  return (
    !!digest &&
    frame.capabilitiesDigest === digest &&
    incompatibleRuntime(frame.v, version, frame.policy) === null
  );
}
export type Dispatch = Frame<"dispatch">;
export type Identity = {
  orgId: string;
  spaceId: string;
  botId: string;
  userId: string;
  workspace: string;
  deviceId: string;
  engine: string;
  accountRef: string;
  installationId: string;
  bindingId: string;
  bindingRevision: string;
  version: string;
};
export function writeMode(mode: unknown): mode is "approve_writes" | "workspace_write_approved" {
  return mode === "approve_writes" || mode === "workspace_write_approved";
}
export type WriteGrantV1 = {
  mode: "approve_writes" | "workspace_write_approved";
  writeVersion: 1;
  baseCommit: string;
  policyDigest: string;
  workId: string;
  admissionDigest: string;
};
export function writeGrant(frame: Dispatch) {
  const q: unknown = frame.grant;
  if (!q || typeof q !== "object" || !("mode" in q) || !writeMode(q.mode)) return;
  const grant = q as WriteGrantV1;
  if (
    grant.writeVersion !== 1 ||
    frame.grant?.runtimeVersion !== "3.0.9" ||
    grant.workId !== frame.workId ||
    frame.profile?.agentId !== "codex" ||
    grant.mode !== frame.profile.permissionMode ||
    !/^[a-f0-9]{40}$/.test(grant.baseCommit) ||
    !(/^[a-f0-9]{64}$/.test(grant.policyDigest) && /^[a-f0-9]{64}$/.test(grant.admissionDigest))
  )
    throw Error("write_grant_unavailable");
  return grant;
}
// Wall time can shorten a window, never extend it. Replaying an old permit
// cannot restart the monotonic clock, even after the wall clock goes back.
export class PermitWindow {
  private start: number;
  private origin: number;
  private end: number;
  private until = 0;
  constructor(
    private wall = Date.now,
    private mono = () => performance.now(),
  ) {
    this.start = wall();
    this.origin = mono();
    this.end = this.origin + 4000;
  }
  valid() {
    return this.mono() < this.end && (!this.until || this.wall() < this.until);
  }
  renew(until: number, lease: number) {
    const tick = this.mono(),
      now = Math.max(this.wall(), this.start + tick - this.origin);
    if (!this.valid() || !(until > now && until <= now + 4000 && until <= lease))
      throw Error("permit expired");
    if (until <= this.until) return false;
    this.until = until;
    this.end = tick + Math.min(4000, until - now);
    return true;
  }
  remaining() {
    return Math.max(
      0,
      Math.min(this.end - this.mono(), this.until ? this.until - this.wall() : 4000),
    );
  }
  deadline() {
    return this.valid() ? Math.min(this.until, this.wall() + Math.floor(this.remaining())) : 0;
  }
}
// The wire and local queue receive only the opaque root reference.
export function dispatchIdentity(frame: Dispatch) {
  const { grant: q, profile: p, lease, runId } = frame;
  if (!q || !p || q.mode !== p.permissionMode) throw Error("runtime authority missing");
  const { orgId, spaceId, userId, botId, runtimeVersion: version } = q;
  const { deviceId, installationId, accountRef, bindingId, bindingRevision } = lease;
  const identity = {
    orgId,
    spaceId,
    userId,
    botId,
    version,
    deviceId,
    installationId,
    accountRef,
    bindingId,
    bindingRevision,
    engine: p.agentId,
  } as Identity;
  identity.workspace = q.rootRef;
  if (q.mode === "read_only") return identity;
  const grant = writeGrant(frame);
  if (grant)
    return {
      ...identity,
      domain: "torchling/write/v1",
      runId,
      profileDigest: digest(p),
      mode: grant.mode,
      workId: grant.workId,
      baseCommit: grant.baseCommit,
      policyDigest: grant.policyDigest,
      admissionDigest: grant.admissionDigest,
    };
  return {
    ...identity,
    domain: "torchling/full_access/v1",
    mode: q.mode,
    workId: q.workId,
    runId,
    profileDigest: digest(p),
    fullAccessRef: q.fullAccessRef,
    admissionDigest: q.admissionDigest,
  };
}
export function digest(value: unknown) {
  return createHash("sha256")
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest("hex");
}
// Transport connection IDs change on resume. An immutable dispatch keeps its original lease.
export function dispatchDigest(input: Dispatch) {
  const { connectionId: _connection, digest: _digest, ...stable } = input;
  return digest(stable);
}
export function verify(input: unknown, live: Lease, identity: Identity, now: number) {
  const f = LocalRuntimeProtocolSchema.parse(input);
  currentLeaseFor(live, new Date(now).toISOString()).parse(live);
  if (
    f.deviceId !== identity.deviceId ||
    live.deviceId !== identity.deviceId ||
    live.bindingId !== identity.bindingId ||
    live.bindingRevision !== identity.bindingRevision ||
    live.accountRef !== identity.accountRef ||
    live.installationId !== identity.installationId ||
    live.scopeDigest !== digest(identity)
  )
    throw Error("binding unavailable");
  if ("lease" in f) currentLeaseFor(live, new Date(now).toISOString()).parse(f.lease);
  if ("fence" in f && f.fence !== live.fence) throw Error("stale fence");
  if (
    f.kind === "dispatch" &&
    (f.grant?.mode === "full_access" ||
      (f.grant && supportsHarnessEnvelope(f.grant.runtimeVersion))) &&
    (!f.profile || digest(dispatchIdentity(f)) !== live.scopeDigest)
  )
    throw Error("runtime scope mismatch");
  if (f.kind === "dispatch" && dispatchDigest(f) !== f.digest) throw Error("dispatch digest");
  return f;
}
export type Proof = {
  identity: Identity;
  process: string;
  lock: string;
  session: string;
  turn: string;
  authorized: boolean;
  throughSeq: string;
  fence: string;
};
export function sameAttempt(saved: Proof, current: Proof) {
  return (
    !!saved.process &&
    !!saved.lock &&
    !!saved.session &&
    saved.authorized &&
    current.authorized &&
    digest(saved) === digest(current)
  );
}
