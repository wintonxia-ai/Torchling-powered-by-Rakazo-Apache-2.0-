import { createHash } from "node:crypto";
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
// Reconstruct the local identity independently of server code. Assign the
// workspace reference separately, as the standalone bundle rejects workspace:
// dependency markers. Never persist the local directory here.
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
