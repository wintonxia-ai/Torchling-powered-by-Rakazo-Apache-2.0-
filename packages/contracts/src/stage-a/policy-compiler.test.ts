import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import type { HarnessCompilerInput, PolicyIssue, PositionSixFields } from "./index.js";
import {
  checkPolicyDraft,
  compileHarness,
  defaultStandardBody,
  defaultStandardDigest,
  deniedPolicyActions,
  draftPolicy,
  effectivePolicy,
  HarnessCompileError,
  harnessTokens,
  lintPolicy,
  mandatoryPolicyActions,
  mandatoryPolicyTools,
  platformLockedKeys,
  policyDefaults,
  policyLimits,
  policySha256,
  StepRequestSchema,
  stageHarnessLayers,
} from "./index.js";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const rules = {
  schemaVersion: "policy-rules.v1",
  origin: "system_baseline",
  baselineId: "torchling-baseline-v1",
  approvalFloor: "auto_review",
  batchThreshold: 5,
  largeBytesThreshold: 10485760,
  blockExternalShare: true,
  allowedExternalDomains: [],
  mandatoryActions: mandatoryPolicyActions,
  mandatoryBuiltinTools: mandatoryPolicyTools,
  deniedActions: deniedPolicyActions,
  platformLockedKeys,
  hardGuards: {
    allowRelaxationByLowerLayers: false,
    requireDryRunPreviewForMandatory: true,
    taintStrictMode: "ask_on_mutation",
    disableMetaCreationWhenTainted: true,
    stripPersonalMemoryInGroup: true,
    redactSecretsOnOutput: true,
    maxSpawnDepth: 1,
    consecutiveFailureStop: 3,
    unattendedApprovalTtlSeconds: 1800,
  },
};
const expected = { org: "tenant", revision: "9" };
const artifact = {
  ...expected,
  origin: rules.origin,
  schemaVersion: rules.schemaVersion,
  digest: "规范摘要",
  digestSha256: hash("规范摘要"),
  rules,
};
const executor = { capabilities: ["prompt-only"], readOnly: true };
const skill = { kind: "skill", name: "检查", runtime_capability: "prompt-only" };
const mail = {
  refId: "mail",
  source: "external_mail",
  tainted: true,
  contentDigest: hash("mail"),
  scopeRef: "scope",
  expiresAt: "2030-01-01T00:00:00Z",
};
function rejects(input: unknown, code: PolicyIssue["code"]) {
  expect(lintPolicy(input)).toContainEqual({
    code,
    level: "error",
    field: expect.any(String),
    conflictWith: expect.any(String),
    hint: expect.any(String),
  });
}
it("computes the UTF-8 SHA-256 accepted by the publisher across block lengths", () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 512]) {
    for (const s of ["a".repeat(n), "中🌊".repeat(n)]) expect(policySha256(s)).toBe(hash(s));
  }
});
it("prioritizes added and changed clauses over unchanged baseline lines", () => {
  expect(draftPolicy(defaultStandardBody, policyDefaults).digest).toBe(defaultStandardDigest);
  const clause = "7. **新规范**：所有周报须附数据来源。";
  const updated = draftPolicy(defaultStandardBody + "\n" + clause, policyDefaults);
  expect(updated.digest.split("\n补充：")[1]).toBe(clause);
  expect(checkPolicyDraft(updated, { lintPolicy })).toEqual([]);
  const lines = defaultStandardBody.split("\n");
  const edited = lines[1] + " 须注明日期。";
  const body = ["  " + lines[0] + "  ", edited, ...lines.slice(2), clause].join("\r\n");
  expect(draftPolicy(body, policyDefaults).digest.split("\n补充：")[1]).toBe(edited + " " + clause);
  const reduced = draftPolicy(lines.slice(1, 3).join("\n"), policyDefaults);
  expect(reduced.digest).toContain(lines.slice(1, 3).join(" "));
});

it("uses the full custom budget and preserves the final clause at a code point boundary", () => {
  const tail = "8. 交付周报须注明数据来源。";
  const body = defaultStandardBody + "\n7. " + "🧭".repeat(600) + "\n" + tail;
  const p = draftPolicy(body, policyDefaults);
  expect(p.slot1).toBe(560);
  const [head, end] = p.digest.split("\n补充：")[1]!.split("…");
  expect(head).toMatch(/^7\. 🧭+$/u);
  expect(end?.endsWith(tail)).toBe(true);
  expect(Array.from(head!).length).toBe(
    Math.floor((Array.from(head!).length + Array.from(end!).length) * 0.4),
  );
  expect(checkPolicyDraft(p, { lintPolicy })).toEqual([]);
  expect(checkPolicyDraft({ ...p, slot1: 561 }, null)).toContainEqual(
    expect.objectContaining({ code: "HCL-006" }),
  );
});

it("HCL-001 checks the authoritative publication and every platform lock", () => {
  expect(lintPolicy({ expected, artifact })).toEqual([]);
  for (const changes of [
    { digest: "altered" },
    { org: "foreign" },
    { revision: "10" },
    { schemaVersion: "unknown" },
    { origin: "manual" },
    { rules: { ...rules, platformLockedKeys: platformLockedKeys.slice(1) } },
  ])
    rejects({ expected, artifact: { ...artifact, ...changes } }, "HCL-001");
});
it("HCL-002 preserves inherited denial and intersects allow lists across absent layers", () => {
  const enterprise = { deny: ["external_send", "cross_space_read", "permission_change"] };
  expect(lintPolicy({ layers: { enterprise, personal: { allow: ["read"] } } })).toEqual([]);
  rejects({ layers: { enterprise, personal: { allow: ["send_email"] } } }, "HCL-002");
  rejects({ layers: { tool: { auto: ["delete_email"] } } }, "HCL-006");
  expect(
    effectivePolicy({ enterprise: { allow: ["external_send"] }, tool: { allow: ["send_email"] } })
      .allow,
  ).toEqual(["send_email"]);
  for (const action of enterprise.deny)
    rejects({ layers: { enterprise, tool: { allow: [action] } } }, "HCL-002");
  rejects(
    { layers: { organization: { allow: ["read"] }, position: { allow: ["write"] } } },
    "HCL-002",
  );
});
it("HCL-003 applies inclusive item and byte limits without coercion", () => {
  expect(lintPolicy(rules)).toEqual([]);
  expect(lintPolicy({ layers: { organization: { batch: 4, largeBytes: 1024 } } })).toEqual([]);
  for (const edit of [
    { batch: 6 },
    { batch: 1.5 },
    { batch: "5" },
    { batchUnit: "files" },
    { largeUnit: "MB" },
    { largeBytes: 10485761 },
    { largeBytes: 0 },
  ])
    rejects({ layers: { enterprise: edit } }, "HCL-003");
  rejects({ layers: { enterprise: { batch: 3 }, personal: { batch: 4 } } }, "HCL-003");
});
it("HCL-004 checks external provenance, group memory, creation and redaction", () => {
  expect(
    lintPolicy({
      sources: [mail],
      layers: { task: { externalTaint: true, redaction: true, groupMemory: false } },
    }),
  ).toEqual([]);
  for (const edit of [
    { groupMemory: true },
    { redaction: false },
    { externalTaint: false },
    { allowTaintedCreation: true },
  ])
    rejects({ layers: { task: edit } }, "HCL-004");
  rejects({ sources: [mail], metaCreation: true }, "HCL-004");
  rejects({ sources: [{ ...mail, tainted: false }] }, "HCL-004");
});
it("HCL-005 rejects incompatible executors, shadow names and a sixth permanent slot", () => {
  const five = Array.from({ length: 5 }, (_, i) => ({ ...skill, name: "S" + i }));
  expect(lintPolicy({ executor, bindings: [...five, { ...skill, resident: false }] })).toEqual([]);
  for (const binding of [
    { ...skill, name: "ｓ０" },
    { ...skill, runtime_capability: "local-harness" },
    { ...skill, localScript: true },
    { ...skill, kind: "tool", write: true },
    skill,
  ])
    rejects({ executor, bindings: [...five, binding] }, "HCL-005");
});
it("HCL-006 rejects removed reviews and platform capacity overflow", () => {
  const budget = {
    staticTokens: 1600,
    terminalBytes: 3100,
    defaultChars: 300,
    digestChars: 560,
    indexChars: 1200,
  };
  expect(
    lintPolicy({ budget, humanReview: true, requiredActions: mandatoryPolicyActions }),
  ).toEqual([]);
  for (const [field, value] of Object.entries(budget))
    rejects({ budget: { ...budget, [field]: value + 1 } }, "HCL-006");
  rejects({ rules: { ...rules, mandatoryActions: [] } }, "HCL-006");
  rejects({ layers: { tool: { auto: ["financial_commit"] } } }, "HCL-006");
  rejects({ humanReview: false }, "HCL-006");
});

const six: PositionSixFields = ["岗位", ["职责"], ["不得授权"], ["验收"], [], "补充"];
const render = (position: PositionSixFields) => position.join("\n");
const base: HarnessCompilerInput = {
  target: "native",
  l0: "安全",
  d1: "规范",
  style: "六维与风格",
  compactStyle: "六维",
  six,
  skills: [],
  basis: [{ id: "bot", rev: "3", digest: hash("bot") }],
};
function compile(overrides: Partial<HarnessCompilerInput> = {}) {
  return compileHarness({ ...base, ...overrides }, render);
}
it("keeps all eight logical slots and a byte-identical prefix across days and targets", () => {
  const outputs = (["native", "stage-a", "terminal"] as const).map((target, i) =>
    compile({
      target,
      dynamic: {
        task: { goal: "交付", procedure: "流程", constraints: [], evidence: [] },
        untrusted: [{ source: "mail", trust: "untrusted", body: "外部数据" }],
        history: [
          {
            role: "assistant",
            fragments: [{ source: "conversation", trust: "untrusted", body: "此前" }],
          },
        ],
        latest: [
          { source: "conversation", trust: "untrusted", body: "2026-12-2" + i + "T12:00:00Z" },
        ],
      },
    }),
  );
  for (const result of outputs) {
    expect(result.slots).toHaveLength(8);
    expect(result.prefix).not.toMatch(/外部数据|此前|交付|2026/);
    expect(result.prefixSha256).toBe(hash(outputs[0]!.prefix));
    expect(result.basisDigest).toBe(outputs[0]!.basisDigest);
    expect(StepRequestSchema.safeParse({ layers: result.layers, tools: [] }).success).toBe(true);
  }
  expect(compile({ policy: { task: { deny: ["write"] } } }).effectivePolicyDigest).not.toBe(
    outputs[0]!.effectivePolicyDigest,
  );
});
it("keeps dated policy and position text stable and rejects generated clock and trace fields", () => {
  const date = "2026-12-24 09:00";
  const id = "f927ce80-d967-452a-a486-17fcbe13b779";
  const d1 = "规范 " + id + " 自 " + date + " 生效";
  const position: PositionSixFields = [
    six[0],
    ["自 " + date + " 起负责 " + id],
    six[2],
    six[3],
    [],
    six[5],
  ];
  const published = compile({ d1, six: position });
  expect(published.slots[1]).toBe(d1);
  expect(published.slots[2]).toContain(date);
  expect(published.slots[2]).toContain(id);
  expect(compile({ d1, six: position, target: "terminal" }).prefixSha256).toBe(
    published.prefixSha256,
  );
  for (const leak of [
    "Current date and time for the user: Thursday, " + date + " (UTC).",
    "Current date and time: Thursday, 2026-12-24T01:00:00Z (UTC).",
    "runId=" + id,
    '{"traceId":"' + id + '"}',
  ]) {
    expect(() => compile({ d1: leak })).toThrow(HarnessCompileError);
    expect(() => compile({ six: [leak, six[1], six[2], six[3], [], six[5]] })).toThrow(
      HarnessCompileError,
    );
  }
});
it("cuts display hashes, skill detail, style, long instructions and duties in that order", () => {
  const skills = Array.from({ length: 7 }, (_, i) => ({
    name: "技能" + i,
    skill: "s" + i,
    description: "长".repeat(350),
    priority: i < 2 ? i : 3,
  }));
  const input = {
    style: "扩展".repeat(900),
    instructions: hash("display") + "文".repeat(1700),
    skills,
    requestedSkill: "技能6",
    six: [
      six[0],
      ["职责", "细则".repeat(800)],
      six[2],
      ["验收", "细则".repeat(800)],
      [],
      six[5],
    ] as PositionSixFields,
  };
  const result = compile(input);
  expect(result.cutTrace).toEqual([1, 2, 3, 4, 5]);
  expect(result.prefix).toContain("不得授权");
  expect(result.prefix).not.toContain(hash("display"));
  expect(result.slots[3]).toContain("六维");
  expect(result.slots[3]).toContain("文".repeat(399) + "…");
  expect(result.slots[4]).toContain("s6");
  expect(result.active).toHaveLength(5);
  expect(result.usage.staticTokens).toBeLessThanOrEqual(1600);
  expect(compile({ ...input, skills: [...skills].reverse() }).prefix).toBe(result.prefix);
});
it("keeps the requested skill name in the shortened index and rejects shadow names", () => {
  const skills = Array.from({ length: 6 }, (_, i) => ({ skill: "s" + i, name: "技能" + i }));
  expect(compile({ skills, requestedSkill: "技能5" }).slots[4]).toContain("技能5 · s5");
  expect(() =>
    compile({ skills: [...skills.slice(0, 2), { skill: "copy", name: "技能０" }] }),
  ).toThrow(expect.objectContaining({ issues: [expect.objectContaining({ code: "HCL-005" })] }));
});
it("removes a legacy template only on an exact match and escapes user instructions", () => {
  expect(compile({ instructions: "old", legacyTemplate: "old" }).cutTrace).toEqual([1]);
  expect(compile({ instructions: "old<", legacyTemplate: "old" }).prefix).toContain("old&lt;");
});
it("projects by runtime capability and bounds the UTF-8 terminal separately", () => {
  const skills = [
    {
      skill: "gate",
      name: "门禁",
      runtime_capability: "local-harness" as const,
      mode: "readonly_audit" as const,
    },
  ];
  expect(compile({ skills }).slots[4]).toBe("");
  expect(compile({ target: "terminal", skills }).slots[4]).toContain("仅审阅");
  const l0 = "语".repeat(1050);
  expect(harnessTokens(compile({ l0 }).prefix)).toBeLessThan(1600);
  expect(() => compile({ l0, target: "terminal" })).toThrow(HarnessCompileError);
});
it("enforces immutable L0, D1 and D2 boundaries at save and at dispatch", () => {
  expect(compile({ published: true, d1: "文".repeat(560) }).usage.policyChars).toBe(
    policyLimits.digestChars,
  );
  for (const change of [
    { l0: "长".repeat(1700) },
    { d1: "长".repeat(301) },
    { d1: "长".repeat(561), published: true },
    { six: [six[0], six[1], ["长".repeat(1700)], six[3], [], six[5]] as PositionSixFields },
  ]) {
    for (const phase of ["save", "runtime"] as const) {
      expect(() => compile({ ...change, phase })).toThrow(
        expect.objectContaining({
          status: phase === "save" ? 400 : 409,
          issues: [expect.objectContaining({ code: "HCL-006" })],
          cutTrace: expect.arrayContaining([6]),
        }),
      );
    }
  }
});
it("compacts hyphenated UUID skill IDs in D4 and layers[1] so system prefix stays UUID-free", () => {
  const rawUuid = "3a7544a2-5a32-4949-8be4-db1e4421293b";
  const upperUuid = "3A7544A2-5A32-4949-8BE4-DB1E4421293B";
  const compactUuid = "uuid:3a7544a25a3249498be4db1e4421293b";
  const systemSlotUuidRe = /[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}/i;
  const dynamic = {
    task: { goal: "答复", procedure: "流程", constraints: [], evidence: [] },
    untrusted: [],
    history: [],
    latest: [{ source: "conversation" as const, trust: "untrusted" as const, body: "你好" }],
  };
  for (const skillId of [rawUuid, upperUuid]) {
    const compiled = compile({
      skills: [
        { skill: skillId, name: "个人周报技能", description: "整理每周工作重点" },
        { skill: "builtin:office:meeting-minutes", name: "会议纪要" },
      ],
      dynamic,
    });
    expect(compiled.slots[4]).toContain(compactUuid);
    expect(compiled.slots[4]).toContain("builtin:office:meeting-minutes");
    expect(compiled.slots[4]).not.toMatch(systemSlotUuidRe);
    expect(compiled.layers?.[1]).toContain(compactUuid);
    expect(compiled.layers?.[1]).not.toMatch(systemSlotUuidRe);
    const staged = stageHarnessLayers(
      {
        platform: compiled.platform,
        identity: compiled.slots[3],
        six: compiled.six,
        index: compiled.slots[4],
      },
      dynamic,
    );
    expect(staged[1]).toContain(compactUuid);
    expect(staged[1]).not.toMatch(systemSlotUuidRe);
  }
});
it("preserves personal UUID skill names in cut-2 shortened D4 index while staying UUID-free", () => {
  const rawUuid = "6387a6f3-232f-4447-a696-76c14e316601";
  const compactUuid = "uuid:6387a6f3232f4447a69676c14e316601";
  const skills = [
    ...Array.from({ length: 4 }, (_, i) => ({
      skill: `builtin:office:s${i}`,
      name: `默认技能${i}`,
      description: "说明".repeat(80),
      priority: 1,
    })),
    {
      skill: rawUuid,
      name: "W3D个人技能",
      description: "命中特定问题时输出 CHECK-W3D-OK",
      priority: 2,
    },
    {
      skill: "extra-overflow-skill",
      name: "溢出技能",
      description: "不会被放进五槽",
      priority: 3,
    },
  ];
  const compiled = compile({ skills });
  expect(compiled.cutTrace).toContain(2);
  expect(compiled.slots[4]).toContain(`W3D个人技能 · ${compactUuid}`);
  expect(compiled.slots[4]).not.toContain(rawUuid);
});
