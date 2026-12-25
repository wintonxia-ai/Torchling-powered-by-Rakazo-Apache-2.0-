import type { Ref } from "./common.js";
import { RefSchema, TextSchema } from "./common.js";
import { harnessPrefix } from "./harness-envelope.js";
import type { HarnessCapability, PolicyIssue, PolicyLayers } from "./policy-conflicts.js";
import {
  effectivePolicy,
  lintPolicy,
  policyIssue,
  policyLimits,
  policySha256,
} from "./policy-conflicts.js";
import type { PositionSixFields } from "./position.js";
import { PositionSixFieldsSchema } from "./position.js";
import type { StepLayers } from "./prompt.js";
import { StepLayersSchema } from "./prompt.js";

export type HarnessSkill = {
  skill: string;
  name: string;
  description?: string;
  mode?: "standard" | "readonly_audit";
  runtime_capability?: HarnessCapability;
  priority?: number;
  slot_family?: string;
};
export type HarnessDynamic = {
  task: StepLayers[3];
  untrusted: StepLayers[5];
  history: StepLayers[6];
  latest: StepLayers[7];
};
export type HarnessCompilerInput = {
  target: "stage-a" | "native" | "terminal";
  l0: string;
  d1: string;
  published?: boolean;
  six: PositionSixFields | null;
  style: string;
  compactStyle: string;
  instructions?: string;
  legacyTemplate?: string;
  skills: readonly HarnessSkill[];
  requestedSkill?: string;
  sandbox?: boolean;
  basis: readonly Ref[];
  policy?: PolicyLayers;
  policyEpoch?: string;
  dynamic?: HarnessDynamic;
  phase?: "save" | "runtime";
};
export type HarnessSlotTuple = readonly [
  string,
  string,
  string,
  string,
  string,
  Pick<HarnessDynamic, "task" | "untrusted"> | null,
  HarnessDynamic["history"],
  HarnessDynamic["latest"],
];
export type HarnessCut = 1 | 2 | 3 | 4 | 5 | 6;
export class HarnessCompileError extends Error {
  readonly status: number;
  constructor(
    public readonly issues: readonly PolicyIssue[],
    public readonly cutTrace: readonly HarnessCut[],
    phase: HarnessCompilerInput["phase"],
  ) {
    super("编译失败，岗位边界与底线或规则未通过校验");
    this.status = phase === "save" ? 400 : 409;
  }
}
export function harnessTokens(text: string) {
  let cost = 0;
  for (const c of text) cost += c.charCodeAt(0) > 127 ? 4 : 1;
  return Math.ceil(cost / 4);
}
export function clipHarnessInstructions(text: string) {
  if (harnessTokens(text) <= policyLimits.instructions) return text;
  let cost = 0,
    out = "";
  for (const c of text) {
    cost += c.charCodeAt(0) > 127 ? 4 : 1;
    if (cost > (policyLimits.instructions - 1) * 4) break;
    out += c;
  }
  return out + "…";
}
function canonicalDigest(value: unknown) {
  return policySha256(
    JSON.stringify(value, (_, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    ),
  );
}
export function stageHarnessLayers(
  staticPart: { platform: string; identity: string; six: PositionSixFields | null; index: string },
  dynamic: HarnessDynamic,
) {
  const { platform, identity, six, index } = staticPart;
  return StepLayersSchema.parse([
    platform,
    // V1 dispatch owns layer 4 and replaces it with the authorized bodies
    // selected for this turn. Keep the resident D4 index adjacent to D3.
    [identity, index].filter(Boolean).join("\n\n"),
    six,
    dynamic.task,
    [],
    dynamic.untrusted,
    dynamic.history,
    dynamic.latest,
  ]);
}
const stripDisplayHash = (text: string) =>
  text.replace(/(?<![a-f0-9])[a-f0-9]{64}(?![a-f0-9])/gi, "");
// Match generated anchors and labelled execution metadata, never a date or a
// document identifier in an administrator's publication or position text.
const runtimeMetadata =
  /\bCurrent date and time(?: for the user)?:\s*(?:\w+,\s*)?\d{4}-\d\d-\d\d|\b(?:run|trace|request|inference|turn|session|operation|dispatch|step)[_-]?id["']?\s*[:=]\s*["']?[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}|\b(?:issuedAt|expiresAt|generatedAt|currentTime|timestamp)["']?\s*[:=]\s*["']?\d{4}-\d\d-\d\d[T ]\d\d:\d\d/iu;
function preference(text: string) {
  const safe = text
    .replace(/\p{Cf}/gu, "")
    .trim()
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
  return safe ? "\n<bot_persona_instructions>" + safe + "</bot_persona_instructions>" : "";
}
function compactPosition(six: PositionSixFields): PositionSixFields {
  const detail = (lines: readonly string[]) => {
    const chars = Array.from(lines[0]!);
    return [chars.length > 96 ? chars.slice(0, 95).join("") + "…" : lines[0]!];
  };
  return [six[0], detail(six[1]), six[2], detail(six[3]), six[4], six[5]];
}
function indexRows(input: HarnessCompilerInput) {
  const valid = input.skills.filter((s) => {
    switch (s.runtime_capability ?? "prompt-only") {
      case "prompt-only":
        return true;
      case "local-harness":
        return input.target === "terminal";
      case "sandbox-exec":
        return input.target !== "terminal" && input.sandbox === true;
      default:
        return false;
    }
  });
  const requested = valid.find(
    (s) => s.skill === input.requestedSkill || s.name === input.requestedSkill,
  );
  const rank = (s: HarnessSkill) =>
    s.priority === 0 ? 0 : s.priority === 1 ? 1 : s === requested ? 2 : 3;
  const sorted = valid.sort(
    (a, b) => rank(a) - rank(b) || (a.skill < b.skill ? -1 : a.skill > b.skill ? 1 : 0),
  );
  const active = sorted.slice(0, policyLimits.skills);
  if (requested && !active.includes(requested)) active[active.length - 1] = requested;
  return { active, overflow: sorted.length > active.length };
}
const STANDARD_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function indexSkillId(id: string) {
  return STANDARD_UUID_RE.test(id) ? `uuid:${id.replaceAll("-", "").toLowerCase()}` : id;
}
function indexText(
  active: readonly HarnessSkill[],
  short: boolean,
  requested?: string,
  keepUuidNames = false,
) {
  return active
    .map((s) =>
      [
        !short ||
        s.skill === requested ||
        s.name === requested ||
        (keepUuidNames && STANDARD_UUID_RE.test(s.skill))
          ? stripDisplayHash(s.name)
          : "",
        indexSkillId(s.skill),
        short ? "" : stripDisplayHash(s.description ?? ""),
        s.mode === "readonly_audit" ? "仅审阅" : "",
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join("\n");
}

// The browser has no DB package. Keep this shape in lockstep with measurePosition.
export function renderHarnessPosition(six: PositionSixFields) {
  const labels = [
    "岗位定位",
    "核心职责",
    "边界与禁区",
    "交付与验收标准",
    "必备技能索引",
    "负责人补充口径",
  ];
  const fields = [
    six[0],
    six[1].join("\n"),
    six[2].join("\n"),
    six[3].join("\n"),
    six[4].map((x) => x.name + " · " + x.purpose).join("\n"),
    six[5],
  ];
  return fields.map((text, i) => "【" + labels[i] + "】\n" + text).join("\n");
}
// Only assembly reads storage or a clock. The dynamic tail never enters the hashes.
export function compileHarness(
  input: HarnessCompilerInput,
  renderPosition: (six: PositionSixFields) => string = renderHarnessPosition,
) {
  const { l0, d1, dynamic, phase } = input;
  const cuts: HarnessCut[] = [];
  const stop = (issues: PolicyIssue[]): never => {
    throw new HarnessCompileError(issues, cuts, phase);
  };
  const issues = lintPolicy({ layers: input.policy ?? {} });
  if (issues.length) stop(issues);
  let six = input.six && PositionSixFieldsSchema.parse(input.six);
  const hasDisplayHashes = six?.[4].some((x) => stripDisplayHash(x.purpose) !== x.purpose);
  if (six && hasDisplayHashes)
    six = [
      six[0],
      six[1],
      six[2],
      six[3],
      six[4].map((x) => ({ ...x, purpose: stripDisplayHash(x.purpose).trim() || x.name })),
      six[5],
    ];
  let d2 = six ? renderPosition(six) : "";
  let style = stripDisplayHash(input.style);
  const raw = input.instructions ?? "";
  let instructions = raw === input.legacyTemplate ? "" : stripDisplayHash(raw);
  const { active, overflow } = indexRows(input);
  if (active.length) {
    const collisions = lintPolicy({
      executor: { capabilities: ["prompt-only", "local-harness", "sandbox-exec"], readOnly: false },
      bindings: active.map((s) => ({
        kind: "skill",
        name: s.name,
        runtime_capability: s.runtime_capability ?? "prompt-only",
      })),
    });
    if (collisions.length) stop(collisions);
  }
  if (
    hasDisplayHashes ||
    style !== input.style ||
    instructions !== raw ||
    active.some(
      (x) => stripDisplayHash(x.name + (x.description ?? "")) !== x.name + (x.description ?? ""),
    )
  )
    cuts.push(1);
  let d4 = indexText(active, false);
  const persona = () => style + preference(instructions);
  const platform = [l0, d1].filter(Boolean).join("\n\n");
  const prefix = () => harnessPrefix({ d1: platform, d2, d3: persona(), d4 });
  const usage = () => {
    const text = prefix();
    return {
      staticTokens: harnessTokens(text),
      bytes: new TextEncoder().encode(text).length,
      indexChars: d4.length,
      policyChars: Array.from(d1.replace(/[\r\n]/g, "")).length,
    };
  };
  const over = () => {
    const u = usage();
    return (
      u.staticTokens > policyLimits.staticTokens ||
      (input.target === "terminal" && u.bytes > policyLimits.terminalBytes) ||
      u.indexChars > policyLimits.indexChars
    );
  };
  if (overflow || (d4 && over())) {
    cuts.push(2);
    d4 = indexText(active, true, input.requestedSkill, true);
    if (over()) d4 = indexText(active, true);
  }
  if (over() && style !== input.compactStyle) {
    cuts.push(3);
    style = stripDisplayHash(input.compactStyle);
  }
  if (over() && harnessTokens(instructions) > policyLimits.instructions) {
    cuts.push(4);
    instructions = clipHarnessInstructions(instructions);
  }
  if (over() && six) {
    cuts.push(5);
    six = compactPosition(six);
    d2 = renderPosition(six);
  }
  if (
    over() ||
    usage().policyChars > (input.published ? policyLimits.digestChars : policyLimits.defaultChars)
  ) {
    cuts.push(6);
    stop([policyIssue("HCL-006", "slots[0..4]", "platform")]);
  }
  const text = prefix();
  if (
    !l0.trim() ||
    !style.trim() ||
    runtimeMetadata.test(text) ||
    !TextSchema.safeParse(text).success
  )
    stop([policyIssue("HCL-001", "prefix", "platform")]);
  const d3 = persona();
  const slots: HarnessSlotTuple = [
    l0,
    d1,
    d2,
    d3,
    d4,
    dynamic ? { task: dynamic.task, untrusted: dynamic.untrusted } : null,
    dynamic?.history ?? [],
    dynamic?.latest ?? [],
  ];
  const layers = dynamic
    ? stageHarnessLayers({ platform, identity: d3, six, index: d4 }, dynamic)
    : undefined;
  const policyEpoch = input.policyEpoch ?? "0";
  const effectivePolicyDigest = canonicalDigest(effectivePolicy(input.policy));
  const prefixSha256 = policySha256(text);
  const basisDigest = canonicalDigest({
    policyEpoch,
    basis: input.basis.map((ref) => RefSchema.parse(ref)),
    effectivePolicyDigest,
    prefixSha256,
  });
  return {
    version: 1 as const,
    slots,
    layers,
    six,
    platform,
    prefix: text,
    prefixSha256,
    effectivePolicyDigest,
    basisDigest,
    policyEpoch,
    issues,
    cutTrace: cuts,
    usage: usage(),
    active,
  };
}
export const HarnessEnvelopeCompiler = Object.freeze({ compile: compileHarness });
export type HarnessCompilation = ReturnType<typeof compileHarness>;
