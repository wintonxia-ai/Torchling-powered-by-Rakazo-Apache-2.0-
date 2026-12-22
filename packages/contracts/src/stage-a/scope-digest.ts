import type { HarnessTarget, Lease, RuntimeGrant } from "./local-runtime.js";

type Authority = Pick<
  Lease,
  "deviceId" | "installationId" | "accountRef" | "bindingId" | "bindingRevision"
>;
type Digest = (value: unknown) => string;

// Keep the v1 read-only preimage fixed. Never spread an untrusted lease or grant.
export function runtimeScopeInput(
  grant: RuntimeGrant,
  profile: HarnessTarget,
  lease: Authority,
  runId: string,
  digest: Digest,
) {
  const { orgId, spaceId, userId, botId, rootRef: workspace, runtimeVersion: version } = grant;
  const { deviceId, installationId, accountRef, bindingId, bindingRevision } = lease;
  if (profile.permissionMode !== grant.mode) throw Error("permission mismatch");
  const base = {
    orgId,
    spaceId,
    userId,
    botId,
    workspace,
    version,
    deviceId,
    installationId,
    accountRef,
    bindingId,
    bindingRevision,
    engine: profile.agentId,
  };
  if (grant.mode === "read_only") return base;
  const { mode, workId, fullAccessRef, admissionDigest } = grant;
  return {
    ...base,
    domain: "torchling/full_access/v1",
    mode,
    workId,
    runId,
    profileDigest: digest(profile),
    fullAccessRef,
    admissionDigest,
  };
}
export function runtimeScopeDigest(
  grant: RuntimeGrant,
  profile: HarnessTarget,
  lease: Authority,
  runId: string,
  digest: Digest,
) {
  return digest(runtimeScopeInput(grant, profile, lease, runId, digest));
}
