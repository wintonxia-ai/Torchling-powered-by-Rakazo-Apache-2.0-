import { z } from "zod";
import {
  DecimalSchema,
  DigestSchema,
  IdListSchema,
  IdSchema,
  RefSchema,
  RevisionSchema,
  StageAVersionSchema,
  TextSchema,
  UtcSchema,
  unique,
} from "./common.js";
import { HarnessEnvelopeV1Schema } from "./harness-envelope.js";
import { EffectSchema } from "./permission.js";
import { StepRequestSchema } from "./prompt.js";
import {
  IsolationEvidenceSchema,
  isWriteMode,
  PolicyHeadSchema,
  RenewPolicyDecisionSchema,
  WorktreeReceiptSchema,
  WriteBudgetSchema,
  WriteModeSchema,
  WriteRequestSchema,
} from "./write-approval.js";
export const MIN_RUNTIME_CLIENT_VERSION = "3.0.1-stage-a";
export const RuntimeClientVersionSchema = z
  .string()
  .max(80)
  .regex(
    /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})(?:-(?:0|[1-9]\d*|[\da-zA-Z-]*[a-zA-Z-][\da-zA-Z-]*)(?:\.(?:0|[1-9]\d*|[\da-zA-Z-]*[a-zA-Z-][\da-zA-Z-]*))*)?$/,
  );
export const RuntimePolicySchema = z.strictObject({
  protocolVersion: StageAVersionSchema,
  minClientVersion: RuntimeClientVersionSchema,
  withdrawnVersions: z.array(RuntimeClientVersionSchema).max(128).refine(unique),
});
export type RuntimePolicy = z.infer<typeof RuntimePolicySchema>;
export const RuntimeIncompatibilitySchema = z.enum([
  "protocol_incompatible",
  "client_too_old",
  "client_withdrawn",
]);
export function runtimePolicy(
  withdrawnVersions: string[] = [],
  minClientVersion = MIN_RUNTIME_CLIENT_VERSION,
): RuntimePolicy {
  return RuntimePolicySchema.parse({
    protocolVersion: StageAVersionSchema.value,
    minClientVersion,
    withdrawnVersions,
  });
}
// Compare semantic versions, including numeric prerelease identifiers without precision loss.
function older(a: string, b: string) {
  const parts = (v: string) => v.replace("-", ".").split(".");
  const x = parts(a),
    y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const l = x[i],
      r = y[i];
    if (l === r) continue;
    if (l === undefined) return i !== 3;
    if (r === undefined) return i === 3;
    const ln = /^\d+$/.test(l),
      rn = /^\d+$/.test(r);
    if (ln !== rn) return ln;
    return ln ? BigInt(l) < BigInt(r) : l < r;
  }
  return false;
}
export function incompatibleRuntime(
  protocol: unknown,
  version: unknown,
  policy = runtimePolicy(),
): z.infer<typeof RuntimeIncompatibilitySchema> | null {
  const client = RuntimeClientVersionSchema.safeParse(version);
  if (protocol !== policy.protocolVersion || !client.success) return "protocol_incompatible";
  if (policy.withdrawnVersions.includes(client.data)) return "client_withdrawn";
  return older(client.data, policy.minClientVersion) ? "client_too_old" : null;
}
export function localRuntimeLoopback(value: string, scheme: "http" | "ws", enabled: boolean) {
  if (
    !enabled ||
    !value.startsWith(`${scheme}://127.0.0.1:`) ||
    !/^(?:http|ws):\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(value)
  )
    return false;
  try {
    const url = new URL(value);
    return url.origin === value && Number(url.port) >= 1024;
  } catch {
    return false;
  }
}
export const RuntimePlatformSchema = z.enum(["win32", "darwin", "linux"]);
export const AgentIdSchema = z.enum([
  "codex",
  "claude_code",
  "gemini_cli",
  "cursor",
  "dsh",
  "xiaomi",
]);
export const RuntimeProtocolSchema = z.enum([
  "app-server/stdio",
  "acp-v1",
  "acp-v2",
  "dsh-headless-jsonl/v1",
]);
export const RuntimeEngineSchema = z.enum(["codex", "xiaomi", "cursor", "dsh"]);
export const engineNames = {
  codex: "Codex",
  cursor: "Cursor Agent",
  dsh: "DeepSeek Harness",
  xiaomi: "小米 MiMo",
  claude_code: "Claude Code",
  gemini_cli: "Gemini CLI",
} as const satisfies Record<z.infer<typeof AgentIdSchema>, string>;
export function supportsProtocol(id: z.infer<typeof AgentIdSchema>, protocol: string | null) {
  if (id === "codex") return protocol === "app-server/stdio";
  if (id === "dsh" && protocol === "dsh-headless-jsonl/v1") return true;
  return (
    (id === "cursor" || id === "dsh" || id === "xiaomi") &&
    (protocol === "acp-v1" || protocol === "acp-v2")
  );
}
export const ReasoningEffortSchema = z.enum(["low", "medium", "high", "xhigh", "default"]);
export const PermissionModeSchema = z.enum([
  "read_only",
  "approve_writes",
  "workspace_write_approved",
  "full_access",
]);
export type PermissionMode = z.infer<typeof PermissionModeSchema>;
export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;
export const HarnessTargetSchema = z.strictObject({
  deviceId: IdSchema,
  agentId: AgentIdSchema,
  modelId: IdSchema.max(160),
  reasoningEffort: ReasoningEffortSchema,
  permissionMode: PermissionModeSchema,
});
export type HarnessTarget = z.infer<typeof HarnessTargetSchema>;
const fact = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}]+$/u);
export const RuntimeModelSchema = z
  .strictObject({
    modelId: IdSchema.max(160),
    label: fact,
    supportedReasoningEfforts: z.array(ReasoningEffortSchema).min(1).max(5).refine(unique),
    defaultReasoningEffort: ReasoningEffortSchema,
  })
  .refine((m) => m.supportedReasoningEfforts.includes(m.defaultReasoningEffort));
export const RuntimeAdmissionSchema = z.strictObject({
  rootRef: DigestSchema,
  binaryDigest: DigestSchema,
  bundleDigest: DigestSchema.optional(),
  hostDigest: DigestSchema,
});
export const ReadonlyAdmissionSchema = RuntimeAdmissionSchema;
export const InstallationKindSchema = z.enum(["native", "cursor-node", "dsh-electron"]);
export const FullAccessAdmissionSchema = RuntimeAdmissionSchema.extend({
  companionDigest: DigestSchema.optional(),
  installationKind: InstallationKindSchema,
  jobVerified: z.literal(true),
  nativeAuthVerified: z.literal(true),
  capabilityVersion: z.literal(1),
}).refine((p) => p.installationKind === "native" || !!p.bundleDigest);
export type FullAccessAdmission = z.infer<typeof FullAccessAdmissionSchema>;
export function validInstallation(
  agent: string,
  protocol: string | null,
  p: Pick<FullAccessAdmission, "installationKind" | "bundleDigest" | "companionDigest">,
) {
  if (agent === "codex" ? !p.companionDigest : !!p.companionDigest) return false;
  if (p.installationKind === "native") return protocol !== "dsh-headless-jsonl/v1";
  return (
    !!p.bundleDigest &&
    (p.installationKind === "cursor-node"
      ? agent === "cursor"
      : agent === "dsh" && protocol === "dsh-headless-jsonl/v1")
  );
}
export const ReadonlyGrantSchema = z.strictObject({
  orgId: IdSchema,
  spaceId: IdSchema,
  userId: IdSchema,
  botId: IdSchema,
  rootRef: DigestSchema,
  runtimeVersion: RuntimeClientVersionSchema,
  expiresAt: UtcSchema,
  mode: z.literal("read_only"),
});
export type ReadonlyGrant = z.infer<typeof ReadonlyGrantSchema>;
export const FullAccessGrantSchema = ReadonlyGrantSchema.extend({
  mode: z.literal("full_access"),
  workId: IdSchema,
  fullAccessRef: DigestSchema,
  admissionDigest: DigestSchema,
});
export type FullAccessGrant = z.infer<typeof FullAccessGrantSchema>;
export const WriteGrantSchema = ReadonlyGrantSchema.extend({
  mode: WriteModeSchema,
  writeVersion: z.literal(1),
  baseCommit: z.string().regex(/^[a-f0-9]{40}$/),
  policyDigest: DigestSchema,
  workId: IdSchema,
  policy: PolicyHeadSchema,
  admissionDigest: DigestSchema,
  // Keep the frozen v1 scope encoder compatible without accepting a native credential.
  fullAccessRef: z.never().optional(),
  isolation: IsolationEvidenceSchema,
  budget: WriteBudgetSchema,
  bindingProof: DigestSchema,
}).refine(
  (q) =>
    q.mode === q.isolation.mode &&
    q.runtimeVersion === q.isolation.runtimeVersion &&
    q.rootRef === q.isolation.sourceRootRef &&
    q.baseCommit === q.isolation.baseCommit &&
    q.policyDigest === q.policy.policyDigest &&
    Date.parse(q.expiresAt) <= Date.parse(q.isolation.expiresAt),
);
export type WriteGrant = z.infer<typeof WriteGrantSchema>;
export const RuntimeGrantSchema = z.discriminatedUnion("mode", [
  ReadonlyGrantSchema,
  FullAccessGrantSchema,
  WriteGrantSchema,
]);
export type RuntimeGrant = z.infer<typeof RuntimeGrantSchema>;
export const AgentProbeSchema = z
  .strictObject({
    agentId: AgentIdSchema,
    status: z.enum([
      "available",
      "not_installed",
      "not_logged_in",
      "no_models",
      "probe_failed",
      "protocol_incompatible",
      "experimental_blocked",
      "unsupported_platform",
      "unavailable",
    ]),
    admission: RuntimeAdmissionSchema.optional(),
    isolation: IsolationEvidenceSchema.optional(),
    fullAccessAdmission: FullAccessAdmissionSchema.optional(),
    binaryVersion: fact.nullable(),
    protocolVersion: fact.nullable(),
    reason: fact.nullable(),
    models: z
      .array(RuntimeModelSchema)
      .max(64)
      .refine((rows) => unique(rows.map((x) => x.modelId))),
    supportedPermissionModes: z.array(PermissionModeSchema).max(3).refine(unique),
  })
  .refine((a) => {
    const p = a.fullAccessAdmission;
    if (a.isolation)
      return (
        !p &&
        !!a.admission &&
        a.supportedPermissionModes.length === 1 &&
        a.supportedPermissionModes[0] === a.isolation.mode &&
        a.isolation.agentId === a.agentId &&
        a.isolation.protocolVersion === a.protocolVersion &&
        a.isolation.binaryVersion === a.binaryVersion &&
        a.isolation.sourceRootRef === a.admission.rootRef
      );
    if (!p) return !a.supportedPermissionModes.includes("full_access");
    return (
      !a.admission &&
      a.supportedPermissionModes.length === 1 &&
      a.supportedPermissionModes[0] === "full_access" &&
      supportsProtocol(a.agentId, a.protocolVersion) &&
      validInstallation(a.agentId, a.protocolVersion, p)
    );
  });
export type AgentProbe = z.infer<typeof AgentProbeSchema>;
export const RuntimeFactsSchema = z
  .strictObject({
    os: z.strictObject({ platform: RuntimePlatformSchema, release: fact, arch: fact }),
    runtimeVersion: fact,
    isolationVerified: z.boolean(),
    agents: z
      .array(AgentProbeSchema)
      .max(8)
      .refine((rows) => unique(rows.map((x) => x.agentId))),
  })
  .refine(
    (f) =>
      !f.agents.some((a) => a.fullAccessAdmission) ||
      (!f.isolationVerified && !f.agents.some((a) => a.admission)),
  );
export type RuntimeFacts = z.infer<typeof RuntimeFactsSchema>;
export type RuntimeDiscovery = RuntimeFacts & { nodeKind: "local" | "remote"; hostname: string };
export const pairCodePattern =
  /^TLP-[0-9A-HJKMNP-TV-Z]{7}-[0-9A-HJKMNP-TV-Z]{7}-[0-9A-HJKMNP-TV-Z]{6}-[0-9A-HJKMNP-TV-Z]{6}$/;
export const PairExchangeSchema = z.strictObject({
  code: z.string().regex(pairCodePattern),
  name: fact.max(128),
  platform: RuntimePlatformSchema,
  osVersion: fact.optional(),
  runtimeVersion: fact.optional(),
});
export const LeaseSchema = z
  .object({
    bindingId: IdSchema,
    bindingRevision: RevisionSchema,
    installationId: IdSchema,
    deviceId: IdSchema,
    accountRef: IdSchema,
    fence: DecimalSchema,
    expiresAt: UtcSchema,
    scopeDigest: DigestSchema,
  })
  .strict()
  .readonly();
export type Lease = z.infer<typeof LeaseSchema>;
const header = { v: StageAVersionSchema, connectionId: IdSchema, deviceId: IdSchema };
export const inventoryLifetimeMs = 60000;
export function requiresInventoryChallenge(version: string) {
  return !older(version, "3.0.7");
}
export function supportsHarnessEnvelope(version: string | undefined) {
  return (
    !!version &&
    RuntimeClientVersionSchema.safeParse(version).success &&
    !version.includes("-") &&
    !older(version, "3.0.8")
  );
}
export function protectedChannel(id: string, protocol: string | null, mode: PermissionMode) {
  // No native job currently enforces per-action approval. The other protocols
  // have no verified system instruction receipt on these pinned builds.
  return (
    (mode === "read_only" || isWriteMode(mode)) && id === "codex" && protocol === "app-server/stdio"
  );
}
export const InventoryRejectionSchema = z.enum([
  "inventory_stale",
  "inventory_clock_skew",
  "inventory_out_of_order",
  "inventory_challenge_invalid",
  "inventory_digest_invalid",
  "inventory_version_mismatch",
  "inventory_invalid",
  "inventory_unavailable",
]);
export type InventoryRejection = z.infer<typeof InventoryRejectionSchema>;
const sequence = z.int().positive();
const observation = {
  challenge: z.uuid().optional(),
  sequence: sequence.optional(),
  probeMs: z.int().nonnegative().optional(),
  clockSkewMs: z.int().optional(),
  ...header,
  probeRequestId: z.uuid().optional(),
  probedAt: UtcSchema,
  capabilitiesDigest: DigestSchema,
};
const run = { ...header, runId: IdSchema },
  command = { ...run, commandId: IdSchema };
export const SubagentStatusSchema = z.enum(["running", "completed", "failed", "stopped"]);
export const SubagentStepSchema = z.strictObject({
  stepId: IdSchema,
  category: fact.max(80),
  detail: TextSchema.max(1024),
  status: SubagentStatusSchema,
});
export const SubagentProgressSchema = z.strictObject({
  subagentId: IdSchema,
  parentSubagentId: IdSchema.optional(),
  name: fact.max(100),
  task: TextSchema.max(2048),
  model: IdSchema.optional(),
  canCancel: z.boolean(),
  status: SubagentStatusSchema,
  summary: TextSchema.max(4096).optional(),
  error: TextSchema.max(512).optional(),
  steps: z.array(SubagentStepSchema).max(32),
});
export type SubagentProgress = z.infer<typeof SubagentProgressSchema>;
const update = { ...command, fence: DecimalSchema };
const subagent = { ...update, subagentId: IdSchema };
const cursor = z.object({ runId: IdSchema, ack: DecimalSchema }).strict().readonly();
export const LocalRuntimeProtocolSchema = z
  .discriminatedUnion("kind", [
    z
      .object({
        ...header,
        kind: z.enum(["hello", "resume"]),
        installationId: IdSchema,
        cursors: z
          .array(cursor)
          .refine((rows) => unique(rows.map((r) => r.runId)))
          .readonly(),
      })
      .strict(),
    z.strictObject({
      ...header,
      kind: z.literal("inventory_challenge"),
      challenge: z.uuid(),
      sequence,
      serverNow: UtcSchema,
      probeRequestId: z.uuid().optional(),
    }),
    z.strictObject({
      ...header,
      kind: z.literal("inventory_rejected"),
      reason: InventoryRejectionSchema,
    }),
    z.strictObject({
      ...header,
      kind: z.literal("ready"),
      policy: RuntimePolicySchema,
      capabilitiesDigest: DigestSchema,
    }),
    z.strictObject({ ...header, kind: z.literal("probe_request"), probeRequestId: z.uuid() }),
    z.strictObject({
      ...observation,
      kind: z.literal("inventory"),
      nodeKind: z.enum(["local", "remote"]),
      hostname: fact,
      ...RuntimeFactsSchema.shape,
    }),
    z.strictObject({ ...observation, kind: z.literal("inventory_ack") }),
    z.object({ ...header, kind: z.literal("heartbeat"), active: IdListSchema }).strict(),
    z.object({ ...command, kind: z.literal("accepted"), digest: DigestSchema }).strict(),
    z
      .object({
        ...command,
        kind: z.literal("dispatch"),
        grant: RuntimeGrantSchema.optional(),
        harnessEnvelopeV1: HarnessEnvelopeV1Schema.optional(),
        profile: HarnessTargetSchema.optional(),
        workId: IdSchema,
        dispatchId: IdSchema,
        operationId: IdSchema,
        requestId: IdSchema,
        lease: LeaseSchema,
        step: StepRequestSchema,
        spec: RefSchema,
        digest: DigestSchema,
      })
      .strict(),
    z
      .object({
        ...run,
        kind: z.literal("renew"),
        lease: LeaseSchema,
        permitUntil: UtcSchema.optional(),
        policy: RenewPolicyDecisionSchema.optional(),
      })
      .strict(),
    z.strictObject({ ...run, kind: z.literal("revoked"), fence: DecimalSchema }),
    z
      .object({
        ...command,
        kind: z.literal("approval"),
        approvalId: IdSchema,
        rpcId: IdSchema,
        effect: EffectSchema,
        write: WriteRequestSchema.optional(),
        authorization: z
          .strictObject({
            kid: IdSchema,
            permitUntil: UtcSchema,
            detached: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
            signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
          })
          .optional(),
        decision: z.enum(["pending", "allow", "deny"]),
        lease: LeaseSchema,
      })
      .strict(),
    z
      .object({
        ...command,
        kind: z.literal("cancel"),
        dispositionId: IdSchema,
        fence: DecimalSchema,
      })
      .strict(),
    z
      .object({
        ...run,
        kind: z.literal("event"),
        seq: DecimalSchema,
        fence: DecimalSchema,
        eventId: IdSchema,
        code: IdSchema,
        payload: RefSchema,
        receipt: WorktreeReceiptSchema.optional(),
      })
      .strict(),
    z.strictObject({
      ...command,
      kind: z.literal("cancel_subagent"),
      lease: LeaseSchema,
      subagentId: IdSchema,
    }),
    z.strictObject({
      ...subagent,
      kind: z.literal("subagent_spawn"),
      parentSubagentId: IdSchema.optional(),
      name: fact.max(100),
      task: TextSchema.max(2048),
      model: IdSchema.optional(),
      canCancel: z.boolean(),
    }),
    z.strictObject({ ...subagent, kind: z.literal("subagent_step"), ...SubagentStepSchema.shape }),
    z.strictObject({
      ...subagent,
      kind: z.literal("subagent_state"),
      status: SubagentStatusSchema,
      canCancel: z.boolean(),
      summary: TextSchema.max(4096).optional(),
      error: TextSchema.max(512).optional(),
    }),
    z.strictObject({
      ...update,
      kind: z.literal("reply_delta"),
      text: TextSchema.min(1),
      itemId: IdSchema,
    }),
    z.object({ ...run, kind: z.literal("ack"), throughSeq: DecimalSchema }).strict(),
    z.object({ ...run, kind: z.literal("gap"), fromSeq: DecimalSchema }).strict(),
  ])
  .refine((f) => {
    if (f.kind === "inventory" && f.agents.some((a) => a.fullAccessAdmission))
      return f.nodeKind === "local" && !f.isolationVerified && !f.agents.some((a) => a.admission);
    if (f.kind === "approval") return f.decision !== "pending" || !f.authorization;
    if (f.kind === "renew") return !f.policy || f.policy.permitUntil === f.permitUntil;
    if (f.kind !== "dispatch") return true;
    const { profile, grant, lease } = f;
    const signed = f.harnessEnvelopeV1;
    if (supportsHarnessEnvelope(grant?.runtimeVersion) !== !!signed) return false;
    if (
      signed &&
      (!profile ||
        !grant ||
        !RuntimeEngineSchema.safeParse(profile.agentId).success ||
        profile.deviceId !== f.deviceId ||
        lease.installationId !== f.deviceId ||
        lease.accountRef !== grant.userId ||
        lease.fence === "0" ||
        signed.connectionId !== f.connectionId ||
        signed.scopeDigest !== lease.scopeDigest ||
        signed.expiresAt !== lease.expiresAt ||
        lease.expiresAt !== grant.expiresAt ||
        f.step.layers[1] !== grant.botId ||
        f.step.layers[3].goal !== f.workId ||
        f.step.layers[3].procedure !== grant.mode ||
        f.step.layers[6].length > 6 ||
        f.step.layers[6].some(
          (item) =>
            item.role === "tool" ||
            "toolCallId" in item ||
            "currentTurn" in item ||
            item.fragments.length !== 1 ||
            item.fragments.some((part) => part.source !== "conversation" || part.body.length > 600),
        ) ||
        f.step.layers[7].length !== 1 ||
        f.step.layers[7][0]?.source !== "conversation")
    )
      return false;
    if (profile && grant && profile.permissionMode !== grant.mode) return false;
    if (grant && "isolation" in grant)
      return (
        !!signed &&
        !!profile &&
        grant.workId === f.workId &&
        grant.isolation.deviceId === f.deviceId &&
        grant.isolation.agentId === profile.agentId &&
        grant.isolation.protocolVersion === signed.protocolVersion &&
        signed.admissionDigest === grant.admissionDigest
      );
    if (profile?.permissionMode !== "full_access" && grant?.mode !== "full_access") return true;
    return (
      grant?.mode === "full_access" &&
      profile?.permissionMode === "full_access" &&
      RuntimeEngineSchema.safeParse(profile.agentId).success &&
      profile.deviceId === f.deviceId &&
      lease.installationId === f.deviceId &&
      lease.accountRef === grant.userId &&
      grant.workId === f.workId &&
      f.step.layers[1] === grant.botId &&
      f.step.layers[3].goal === grant.workId &&
      f.step.layers[3].procedure === grant.mode &&
      Date.parse(grant.expiresAt) >= Date.parse(lease.expiresAt)
    );
  }, "Inconsistent runtime authority")
  .refine(
    (frame) =>
      frame.kind !== "inventory" ||
      new TextEncoder().encode(JSON.stringify(frame)).length <= 262144,
    "Oversize inventory",
  )
  .refine(
    (frame) => !("lease" in frame) || frame.lease.deviceId === frame.deviceId,
    "Lease device mismatch",
  )
  .readonly();
export type LocalRuntimeProtocol = z.infer<typeof LocalRuntimeProtocolSchema>;
// The dispatch variant is exclusively server-to-device. Reject privileged client frames.
export const DeviceFrameSchema = LocalRuntimeProtocolSchema.refine(
  (f) =>
    f.kind !== "inventory_challenge" &&
    f.kind !== "inventory_rejected" &&
    f.kind !== "ready" &&
    f.kind !== "probe_request" &&
    f.kind !== "dispatch" &&
    f.kind !== "cancel_subagent" &&
    f.kind !== "cancel" &&
    f.kind !== "revoked" &&
    f.kind !== "renew" &&
    (f.kind !== "approval" || f.decision === "pending"),
  "Server-only frame",
);
export const BootProfileSchema = z.enum(["development", "demo", "production"]);
export type BootProfile = z.infer<typeof BootProfileSchema>;
export const BootSourcesSchema = z
  .object({
    database: IdSchema,
    storage: IdSchema,
    queue: IdSchema,
    model: IdSchema,
    keyDomain: IdSchema,
  })
  .strict()
  .readonly();
export type BootSources = z.infer<typeof BootSourcesSchema>;

// Parse recorded frames without a wall clock. Use a fresh authoritative lease
// and the service clock (UTC) at execution time, including after reconnect.
export function currentLeaseFor(authoritative: Lease, now: string) {
  const expected = LeaseSchema.parse(authoritative);
  const instant = Date.parse(UtcSchema.parse(now));
  return LeaseSchema.refine(
    (lease) =>
      Date.parse(lease.expiresAt) > instant &&
      lease.bindingId === expected.bindingId &&
      lease.bindingRevision === expected.bindingRevision &&
      lease.installationId === expected.installationId &&
      lease.deviceId === expected.deviceId &&
      lease.accountRef === expected.accountRef &&
      lease.scopeDigest === expected.scopeDigest &&
      lease.fence === expected.fence &&
      lease.expiresAt === expected.expiresAt,
    "Expired or stale lease",
  );
}

// A bounded, read-only exchange shared by managed and standalone transports.
export async function discoverCodexProtocol(
  rpc: (
    method: "initialize" | "account/read" | "model/list",
    params: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>,
  initialized: () => void,
  // Managed adapters keep their own client identity. Standalone sends its package version.
  clientVersion = "1.0.0",
) {
  const init = await rpc("initialize", {
    clientInfo: { name: "torchling", version: clientVersion },
  });
  initialized();
  const account = await rpc("account/read", { refreshToken: false });
  const models: AgentProbe["models"] = [];
  const loggedIn = !!account.account;
  if (loggedIn) {
    const page = await rpc("model/list", { limit: 64 });
    if (!Array.isArray(page.data)) throw Error("invalid model list");
    for (const item of page.data.slice(0, 64)) {
      const m = z.record(z.string(), z.unknown()).parse(item);
      if (m.hidden === true || !Array.isArray(m.supportedReasoningEfforts)) continue;
      const efforts = m.supportedReasoningEfforts.flatMap((e) => {
        const parsed = ReasoningEffortSchema.safeParse(
          typeof e === "string"
            ? e
            : z.object({ reasoningEffort: z.unknown() }).parse(e).reasoningEffort,
        );
        return parsed.success ? [parsed.data] : [];
      });
      const model = RuntimeModelSchema.safeParse({
        modelId: m.model ?? m.id,
        label: m.displayName ?? m.id,
        supportedReasoningEfforts: efforts,
        defaultReasoningEffort: m.defaultReasoningEffort,
      });
      if (model.success && !models.some((x) => x.modelId === model.data.modelId))
        models.push(model.data);
    }
  }

  return {
    loggedIn,
    models,
    protocolVersion: "app-server/stdio",
    userAgent: typeof init.userAgent === "string" ? init.userAgent : "",
  };
}
