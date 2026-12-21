import { ClientError } from "@rakazo/core";
import type { PoolClient } from "@rakazo/db";
import { probeLocalOrca } from "../../torchling/execution/local-orca-adapter.js";
import { localOrcaHostEnabled } from "../../torchling/execution/local-orca-policy.js";
// Legacy device list remains compatible with its literal-false decoder.
export async function getDeviceRuntime() {
  if (!localOrcaHostEnabled()) return runtime;
  try {
    await probeLocalOrca();
    return { enabled: true } as const;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return runtime;
  }
}
export const runtime = { enabled: false, reason: "UNVERIFIED_RUNTIME" } as const;

type Assignment = {
  org: string;
  spaceId: string;
  sessionId: string;
  botId: string;
  deviceId: string;
  bindingId: string;
  bindingVersion: number;
  rootRef: string;
  action: "search" | "read" | "send_model" | "send_group" | "execute_local";
};

type Mapping = { instance_key: string | null; orca_bot_key: string | null };

// Backend evidence only. There is deliberately no HTTP decoder or host adapter
// for either proof. Native DeviceGrant is account-wide and cannot stand in for T24.
type Host = { deviceId: string; instanceKey: string; orcaBotKey: string };
type Directory = {
  spaceId: string;
  bindingId: string;
  rootRef: string;
  actions: readonly Assignment["action"][];
  expiresAt: Date;
  revokedAt: Date | null;
};

function refuse(code: string): never {
  throw new ClientError("FORBIDDEN", "本机执行授权未通过", code);
}

/**
 * Inside the execution transaction after locking the assignment. This checks
 * necessary conditions only. Even complete records cannot authorize dispatch
 * without the trusted host and a live, independently verified T24 grant source.
 */
export async function assertLocalStart(
  tx: PoolClient,
  target: Assignment,
  host: Host | null = null,
  directory: Directory | null = null,
) {
  const { org, spaceId, sessionId, botId, deviceId, bindingId, bindingVersion, rootRef, action } =
    target;
  const {
    rows: [mapping],
  } = await tx.query<Mapping>(
    "SELECT * FROM torchling_governance.device_current_binding($1,$2,$3,$4,$5,$6,$7)",
    [org, spaceId, sessionId, botId, deviceId, bindingId, bindingVersion],
  );
  if (!mapping) refuse("STALE_BINDING");
  if (!mapping.instance_key?.trim()) refuse("MISSING_INSTANCE");
  if (!mapping.orca_bot_key?.trim()) refuse("MISSING_ORCA_BOT");
  if (!host || host.deviceId !== deviceId) refuse("UNVERIFIED_DEVICE");
  if (host.instanceKey !== mapping.instance_key) refuse("INSTANCE_MISMATCH");
  if (host.orcaBotKey !== mapping.orca_bot_key) refuse("ORCA_BOT_MISMATCH");
  if (
    !directory ||
    directory.spaceId !== spaceId ||
    directory.bindingId !== bindingId ||
    !rootRef.trim() ||
    directory.rootRef !== rootRef ||
    directory.revokedAt !== null ||
    !(directory.expiresAt.getTime() > Date.now()) ||
    !directory.actions.includes(action)
  )
    refuse("DIRECTORY_FORBIDDEN");
  if (!localOrcaHostEnabled() || action !== "execute_local") refuse(runtime.reason);
  return { ok: true, host, directory } as const;
}
