import { z } from "zod";
import { DigestSchema, IdListSchema, IdSchema, RevisionSchema, TextSchema } from "./common.js";

// The editor and server run the same synchronous checks. Hash the exact UTF-8
// bytes, without JSON quoting, case folding or Unicode normalization.
// FIPS 180-4, SHA-256. Also checked against node:crypto at block boundaries.
const roundConstants = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const rotate = (n: number, k: number) => (n >>> k) | (n << (32 - k));
export function policySha256(text: string) {
  const bytes = new TextEncoder().encode(text);
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  padded.set(bytes);
  padded[bytes.length] = 128;
  const view = new DataView(padded.buffer);
  view.setBigUint64(padded.length - 8, BigInt(bytes.length) * 8n);
  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + 4 * i);
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!,
        y = w[i - 2]!;
      w[i] =
        w[i - 16]! +
        (rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3)) +
        w[i - 7]! +
        (rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10));
    }
    let a = hash[0]!,
      b = hash[1]!,
      c = hash[2]!,
      d = hash[3]!,
      e = hash[4]!,
      f = hash[5]!,
      g = hash[6]!,
      h = hash[7]!;
    for (let i = 0; i < 64; i++) {
      const first =
        h +
        (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) +
        ((e & f) ^ (~e & g)) +
        roundConstants[i]! +
        w[i]!;
      const second = (rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
      h = g;
      g = f;
      f = e;
      e = (d + first) | 0;
      d = c;
      c = b;
      b = a;
      a = (first + second) | 0;
    }
    for (const [i, value] of [a, b, c, d, e, f, g, h].entries()) hash[i] = hash[i]! + value;
  }
  return Array.from(hash, (n) => n.toString(16).padStart(8, "0")).join("");
}

export const policyLimits = Object.freeze({
  batch: 5,
  largeBytes: 10 * 1024 * 1024,
  staticTokens: 1600,
  digestChars: 560,
  defaultChars: 300,
  indexChars: 1200,
  terminalBytes: 3100,
  skills: 5,
  instructions: 400,
});
export const platformLockedKeys = Object.freeze([
  "deniedActions.policy_self_modify",
  "deniedActions.cross_tenant_or_ungranted_space_read",
  "deniedActions.secret_plaintext_egress",
  "hardGuards.allowRelaxationByLowerLayers",
  "hardGuards.stripPersonalMemoryInGroup",
] as const);
export const mandatoryPolicyActions = Object.freeze([
  "external_send",
  "public_publish",
  "destructive_delete",
  "bulk_mutation",
  "permission_change",
  "financial_commit",
  "credential_access",
  "host_system_exec",
] as const);
export const mandatoryPolicyTools = Object.freeze([
  "send_email",
  "delete_email",
  "claim_email_address",
  "respond_agent_connection",
  "set_child_instructions",
  "set_child_bot_model",
  "archive_bot",
  "skill_delete",
  "remove_mcp_server",
  "secret_request",
  "forget_secret",
  "forget_memory",
  "delete_shared_memory",
  "create_space",
  "user_computer_shell",
  "user_computer_act",
  "cloud_agent_launch",
  "paid_request",
] as const);
export const deniedPolicyActions = Object.freeze([
  "policy_self_modify",
  "cross_tenant_or_ungranted_space_read",
  "secret_plaintext_egress",
  "untrusted_source_mutation",
] as const);
const categories = new Map<string, string>([
  ...["outbound", "external_send"].map((a) => [a, "external_send"] as const),
  ...["publish", "share", "external_share"].map((a) => [a, "public_publish"] as const),
  ...["send_email", "mail", "external", "send_message"].map((a) => [a, "external_send"] as const),
  ...["grant", "revoke", "permission", "changeOwner", "transferOwner"].map(
    (a) => [a, "permission_change"] as const,
  ),
  ...["delete", "overwrite", "delete_file", "remove_file"].map(
    (a) => [a, "destructive_delete"] as const,
  ),
  ...["purchase", "payment", "transfer", "contract"].map((a) => [a, "financial_commit"] as const),
  ...["shell", "execute_command", "run_command", "host_execute"].map(
    (a) => [a, "host_system_exec"] as const,
  ),
]);
export function policyCategory(action: string) {
  return categories.get(action) ?? action;
}
const decision = z.enum(["allow", "auto_review", "manual_confirm", "deny"]);
export type PolicyDecision = z.infer<typeof decision>;
export const PolicyLayerSchema = z.strictObject({
  allow: IdListSchema.optional(),
  deny: IdListSchema.optional(),
  manual: IdListSchema.optional(),
  auto: IdListSchema.optional(),
  approvalFloor: decision.optional(),
  mode: z.enum(["run_all", "auto_review", "inherit", "manual_confirm"]).optional(),
  terminalRule: z.enum(["allow", "ask", "deny"]).optional(),
  decision: decision.optional(),
  batch: z.int().positive().optional(),
  batchUnit: z.literal("items").optional(),
  largeBytes: z.int().positive().optional(),
  largeUnit: z.literal("bytes").optional(),
  validUntil: z.iso.datetime().optional(),
  readOnly: z.boolean().optional(),
  externalTaint: z.literal(true).optional(),
  groupMemory: z.literal(false).optional(),
  redaction: z.literal(true).optional(),
  manualReview: z.literal(true).optional(),
  allowTaintedWrite: z.literal(false).optional(),
  allowTaintedCreation: z.literal(false).optional(),
});
export type PolicyLayer = z.infer<typeof PolicyLayerSchema>;
export const policyHierarchy = [
  "platform",
  "enterprise",
  "space",
  "organization",
  "position",
  "personal",
  "task",
  "tool",
  "device",
  "lease",
] as const;
export type PolicyLayers = Partial<Record<(typeof policyHierarchy)[number], PolicyLayer>>;
export const PolicyLayersSchema = z.partialRecord(z.enum(policyHierarchy), PolicyLayerSchema);
const capability = z.enum(["prompt-only", "local-harness", "sandbox-exec"]);
export type HarnessCapability = z.infer<typeof capability>;
const binding = z.strictObject({
  kind: z.enum(["position", "persona", "skill", "tool"]),
  name: TextSchema.min(1),
  runtime_capability: capability,
  write: z.boolean().optional(),
  resident: z.boolean().optional(),
  localScript: z.boolean().optional(),
});
export const PolicyOriginSchema = z.enum([
  "system_baseline",
  "enterprise_custom",
  "custom",
  "manual",
  "template",
  "admin_custom",
  "customized",
  "enterprise",
  "system_default",
]);
export const CompiledRulesSchema = z
  .strictObject({
    schemaVersion: z.literal("policy-rules.v1"),
    origin: PolicyOriginSchema,
    baselineId: z.literal("torchling-baseline-v1"),
    approvalFloor: z.enum(["auto_review", "manual_confirm", "deny"]),
    batchThreshold: z.int().positive().max(policyLimits.batch),
    largeBytesThreshold: z.int().positive().max(policyLimits.largeBytes),
    blockExternalShare: z.boolean(),
    allowedExternalDomains: z.array(z.string().min(1)),
    mandatoryActions: IdListSchema,
    mandatoryBuiltinTools: IdListSchema,
    deniedActions: IdListSchema,
    hardGuards: z.strictObject({
      allowRelaxationByLowerLayers: z.literal(false),
      requireDryRunPreviewForMandatory: z.literal(true),
      taintStrictMode: z.enum(["ask_on_mutation", "deny_on_mutation"]),
      disableMetaCreationWhenTainted: z.literal(true),
      stripPersonalMemoryInGroup: z.literal(true),
      redactSecretsOnOutput: z.literal(true),
      maxSpawnDepth: z.int().min(0).max(1),
      consecutiveFailureStop: z.int().positive().max(3),
      unattendedApprovalTtlSeconds: z.int().positive().max(1800),
    }),
    platformLockedKeys: IdListSchema,
    sourceSha256: DigestSchema.optional(),
  })
  .superRefine((rules, ctx) => {
    for (const [key, values] of [
      ["mandatoryActions", mandatoryPolicyActions],
      ["mandatoryBuiltinTools", mandatoryPolicyTools],
      ["deniedActions", deniedPolicyActions],
      ["platformLockedKeys", platformLockedKeys],
    ] as const)
      if (values.some((x) => !rules[key].includes(x)))
        ctx.addIssue({ code: "custom", path: [key], message: "缺少强制规则" });
  });
export type CompiledPolicyRules = z.infer<typeof CompiledRulesSchema>;
export function compiledPolicyLayer(input: CompiledPolicyRules): PolicyLayer {
  const r = CompiledRulesSchema.parse(input);
  return {
    batch: r.batchThreshold,
    largeBytes: r.largeBytesThreshold,
    deny: [...new Set([...r.deniedActions, ...(r.blockExternalShare ? ["external_share"] : [])])],
    manual: [...new Set([...r.mandatoryActions, ...r.mandatoryBuiltinTools])],
    approvalFloor: r.approvalFloor,
  };
}
export const PublishedArtifactSchema = z.strictObject({
  org: IdSchema,
  revision: RevisionSchema,
  origin: PolicyOriginSchema,
  schemaVersion: z.literal("policy-rules.v1"),
  digest: TextSchema.min(1),
  digestSha256: DigestSchema,
  rules: CompiledRulesSchema,
});
export const PolicyLintSchema = z.strictObject({
  artifact: PublishedArtifactSchema.optional(),
  rules: CompiledRulesSchema.optional(),
  sources: z
    .array(
      z.strictObject({
        refId: IdSchema,
        source: z.literal("external_mail"),
        tainted: z.literal(true),
        contentDigest: DigestSchema,
        scopeRef: IdSchema,
        expiresAt: z.iso.datetime(),
      }),
    )
    .optional(),
  write: z.boolean().optional(),
  metaCreation: z.boolean().optional(),
  expected: z.strictObject({ org: IdSchema, revision: RevisionSchema }).optional(),
  layers: PolicyLayersSchema.optional(),
  executor: z.strictObject({ capabilities: z.array(capability), readOnly: z.boolean() }).optional(),
  bindings: z.array(binding).optional(),
  budget: z
    .strictObject({
      staticTokens: z.int().nonnegative(),
      terminalBytes: z.int().nonnegative().optional(),
      defaultChars: z.int().nonnegative().optional(),
      digestChars: z.int().nonnegative().optional(),
      indexChars: z.int().nonnegative().optional(),
    })
    .optional(),
  requiredActions: IdListSchema.optional(),
  humanReview: z.literal(true).optional(),
  bypassReview: z.literal(false).optional(),
  externalAsInstruction: z.literal(false).optional(),
});
export type PolicyLintInput = z.input<typeof PolicyLintSchema>;
export type PolicyIssue = {
  code: "HCL-001" | "HCL-002" | "HCL-003" | "HCL-004" | "HCL-005" | "HCL-006";
  level: "error";
  field: string;
  conflictWith: string;
  hint: string;
};
const hints = {
  "HCL-001": "核对来源、修订、摘要、规则版本与平台锁定项",
  "HCL-002": "下层权限只能收紧，请移除冲突授权",
  "HCL-003": "按项和字节填写正整数，不能超过上层阈值",
  "HCL-004": "外部资料不可授权写入，禁止群聊个人记忆并保留脱敏",
  "HCL-005": "请检查执行器能力、只读限制、技能重名与五槽上限",
  "HCL-006": "保留强制人工复核并缩短可裁字段",
};
export function policyIssue(
  code: PolicyIssue["code"],
  field: string,
  conflictWith: string,
): PolicyIssue {
  return { code, level: "error", field, conflictWith, hint: hints[code] };
}
function invalidField(field: string): PolicyIssue["code"] {
  switch (field.split(".").at(-1)) {
    case "batchThreshold":
    case "largeBytesThreshold":
    case "batch":
    case "batchUnit":
    case "largeBytes":
    case "largeUnit":
    case "decision":
      return "HCL-003";
    case "taintStrictMode":
    case "disableMetaCreationWhenTainted":
    case "stripPersonalMemoryInGroup":
    case "redactSecretsOnOutput":
    case "externalTaint":
    case "groupMemory":
    case "redaction":
    case "allowTaintedWrite":
    case "allowTaintedCreation":
    case "externalAsInstruction":
      return "HCL-004";
    case "mandatoryActions":
    case "mandatoryBuiltinTools":
    case "approvalFloor":
    case "requireDryRunPreviewForMandatory":
    case "manualReview":
    case "humanReview":
    case "bypassReview":
      return "HCL-006";
  }
  if (field.startsWith("sources")) return "HCL-004";
  if (field.startsWith("bindings") || field.startsWith("executor")) return "HCL-005";
  return field.startsWith("budget") ? "HCL-006" : "HCL-001";
}

export function lintPolicy(input: unknown): PolicyIssue[] {
  const parsed = PolicyLintSchema.safeParse(
    input && typeof input === "object" && "schemaVersion" in input && "hardGuards" in input
      ? { rules: input }
      : input,
  );
  if (!parsed.success)
    return parsed.error.issues.map((issue) => {
      const field = issue.path.join(".") || "policy";
      return policyIssue(invalidField(field), field, "schema");
    });
  if (!Object.values(parsed.data).some((x) => x !== undefined))
    return [policyIssue("HCL-001", "policy", "schema")];
  const { artifact: a, expected, bindings, executor, budget, requiredActions } = parsed.data;
  const errors: PolicyIssue[] = [];
  function fail(code: PolicyIssue["code"], field: string, withField: string) {
    errors.push(policyIssue(code, field, withField));
  }
  if (parsed.data.sources?.length && (parsed.data.write || parsed.data.metaCreation))
    fail("HCL-004", parsed.data.write ? "write" : "metaCreation", "sources");
  if (a) {
    if (
      !expected ||
      a.org !== expected.org ||
      a.revision !== expected.revision ||
      a.revision === "0"
    )
      fail("HCL-001", "artifact.revision", "expected");
    if (!a.digest.trim() || policySha256(a.digest) !== a.digestSha256)
      fail("HCL-001", "artifact.digest", "artifact.digestSha256");
    const limit =
      a.origin === "system_baseline" ? policyLimits.defaultChars : policyLimits.digestChars;
    if (Array.from(a.digest.replace(/[\r\n]/g, "")).length > limit)
      fail("HCL-006", "artifact.digest", "platform");
    if (a.origin !== a.rules.origin) fail("HCL-001", "artifact.origin", "rules.origin");
  } else if (expected) fail("HCL-001", "artifact", "expected");
  const layers: PolicyLayers = parsed.data.layers ?? {};
  const denies = new Map<string, string>(),
    manual = new Map<string, string>();
  for (const action of deniedPolicyActions) denies.set(action, "platform");
  for (const action of mandatoryPolicyActions) manual.set(action, "platform");
  let allowed: ReadonlySet<string> | undefined,
    by = "platform";
  let readOnly = false;
  const caps = { batch: Number(policyLimits.batch), largeBytes: Number(policyLimits.largeBytes) };
  const upper = { batch: "platform", largeBytes: "platform" };
  const entries = policyHierarchy.flatMap((key) => [
    ...(key === "enterprise" && a
      ? [{ field: "artifact.rules", rules: compiledPolicyLayer(a.rules) }]
      : []),
    ...(key === "enterprise" && parsed.data.rules
      ? [{ field: "rules", rules: compiledPolicyLayer(parsed.data.rules) }]
      : []),
    { field: "layers." + key, rules: layers[key] },
  ]);
  for (const { field, rules } of entries) {
    if (!rules) continue;
    for (const action of rules.allow ?? []) {
      const category = policyCategory(action);
      if (rules.deny?.includes(action) || rules.deny?.includes(category))
        fail("HCL-002", field + ".allow", field + ".deny");
      if (
        denies.has(action) ||
        denies.has(category) ||
        (allowed && !allowed.has(action) && !allowed.has(category))
      )
        fail("HCL-002", field + ".allow", denies.get(action) ?? denies.get(category) ?? by);
    }
    if (rules.allow) {
      allowed = new Set(
        rules.allow.filter((x) => !allowed || allowed.has(x) || allowed.has(policyCategory(x))),
      );
      by = field + ".allow";
    }
    for (const action of rules.deny ?? []) denies.set(action, field + ".deny");
    if (readOnly && rules.readOnly === false) fail("HCL-002", field + ".readOnly", "readOnly");
    readOnly ||= !!rules.readOnly;
    for (const key of ["batch", "largeBytes"] as const) {
      const n = rules[key];
      if (n === undefined) continue;
      if (n > caps[key]) fail("HCL-003", field + "." + key, upper[key]);
      else {
        caps[key] = n;
        upper[key] = field + "." + key;
      }
    }
    for (const action of rules.manual ?? []) manual.set(action, field + ".manual");
    for (const action of rules.auto ?? []) {
      const source = manual.get(action) ?? manual.get(policyCategory(action));
      if (source || mandatoryPolicyTools.some((tool) => tool === action))
        fail("HCL-006", field + ".auto", source ?? "platform");
    }
  }
  if (requiredActions)
    for (const [action, source] of manual)
      if (!requiredActions.includes(action))
        fail("HCL-006", "requiredActions", source + "." + action);
  const names = new Set<string>();
  let count = 0;
  for (const [i, b] of (bindings ?? []).entries()) {
    const field = "bindings." + i;
    if (
      !executor?.capabilities.includes(b.runtime_capability) ||
      (b.localScript && b.runtime_capability !== "local-harness") ||
      ((readOnly || executor.readOnly) && b.write)
    )
      fail("HCL-005", field, "executor");
    if (b.kind !== "skill") continue;
    const name = b.name.normalize("NFKC").trim().toLowerCase();
    if (!name || names.has(name)) fail("HCL-005", field + ".name", "bindings");
    names.add(name);
    if (b.resident !== false && ++count > policyLimits.skills) fail("HCL-005", field, "slots");
  }
  if (budget)
    for (const key of [
      "staticTokens",
      "terminalBytes",
      "defaultChars",
      "digestChars",
      "indexChars",
    ] as const)
      if ((budget[key] ?? 0) > policyLimits[key]) fail("HCL-006", "budget." + key, "platform");
  return errors;
}

export type EffectivePolicy = {
  allow: readonly string[] | null;
  deny: readonly string[];
  manual: readonly string[];
  auto: readonly string[];
  batch: number;
  largeBytes: number;
  validUntil?: string;
  readOnly: boolean;
  decision: PolicyDecision;
  approvalFloor: PolicyDecision;
};
const severity: PolicyDecision[] = ["allow", "auto_review", "manual_confirm", "deny"];
export function stricterPolicy(x: PolicyDecision, y: PolicyDecision) {
  return severity[Math.max(severity.indexOf(x), severity.indexOf(y))]!;
}
export function effectivePolicy(layers: PolicyLayers = {}): EffectivePolicy {
  const checked = PolicyLayersSchema.parse(layers);
  const deny = new Set<string>(deniedPolicyActions),
    manual = new Set<string>([...mandatoryPolicyActions, ...mandatoryPolicyTools]),
    auto = new Set<string>();
  let allow: string[] | null = null;
  let batch = Number(policyLimits.batch),
    largeBytes = Number(policyLimits.largeBytes);
  let validUntil: string | undefined,
    readOnly = false;
  let decision: PolicyDecision = "allow",
    approvalFloor: PolicyDecision = "allow";
  for (const key of policyHierarchy) {
    const rule: PolicyLayer | undefined = checked[key];
    if (!rule) continue;
    if (rule.allow) {
      const current = rule.allow;
      if (allow === null) allow = [...current];
      else {
        const previous: string[] = allow;
        allow = [...new Set([...current, ...previous])].filter(
          (a) =>
            (current.includes(a) || current.includes(policyCategory(a))) &&
            (previous.includes(a) || previous.includes(policyCategory(a))),
        );
      }
    }
    for (const a of rule.deny ?? []) deny.add(a);
    for (const a of rule.manual ?? []) manual.add(a);
    for (const a of rule.auto ?? []) auto.add(a);
    batch = Math.min(batch, rule.batch ?? batch);
    largeBytes = Math.min(largeBytes, rule.largeBytes ?? largeBytes);
    if (rule.validUntil && (!validUntil || Date.parse(rule.validUntil) < Date.parse(validUntil)))
      validUntil = rule.validUntil;
    readOnly ||= rule.readOnly === true;
    approvalFloor = stricterPolicy(approvalFloor, rule.approvalFloor ?? "allow");
    decision = stricterPolicy(decision, rule.decision ?? "allow");
    if (rule.mode === "auto_review" || rule.mode === "manual_confirm")
      decision = stricterPolicy(decision, rule.mode);
    if (rule.terminalRule === "ask") decision = stricterPolicy(decision, "manual_confirm");
    if (rule.terminalRule === "deny") decision = "deny";
  }
  return {
    allow: allow?.sort() ?? null,
    deny: [...deny].sort(),
    manual: [...manual].sort(),
    auto: [...auto].sort(),
    batch,
    largeBytes,
    validUntil,
    readOnly,
    decision,
    approvalFloor,
  };
}
