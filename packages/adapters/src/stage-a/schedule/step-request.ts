import type { StepLayers, StepRequest, ToolDefinition } from "@rakazo/contracts/stage-a";
import {
  PositionSixFieldsSchema,
  PresetNameSchema,
  StepLayersSchema,
  StepRequestSchema,
  ToolDefinitionSchema,
} from "@rakazo/contracts/stage-a";

import { looksLikeCredential } from "@rakazo/core";

// Unlike import suggestions, outbound checks cannot rely on a key containing digits.
const credential = /(?:\bsk-|\bbearer\s+)[\w.~+/-]{8,}/iu;

// Only trusted layer producers and the registered tool reader can call this at the port.
// Reject hidden metadata even inside free JSON Schema dictionaries and serialized fragments.
const internal =
  /(?:(?:runtime|position|persona|personality|policy|state|internal)[\s_-]*snapshot|\bpreset\b|六维(?:性格|人格)|personality|six[\s_-]*(?:levels|dims)|preset[\s_-]*(?:revision|name)|selectedPath|authEpoch|executionContext|debugRecord|wireDigest|规范全文|纲领全文|完整(?:企业规范|组织纲领)|岗位副本|(?:性格|人格)(?:快照|参数|倾向|暗示|值|档位|预设)|(?:更|偏向|保持|偏好)(?:严谨|谨慎|审慎|探索|协作|激进|保守|专注))/iu;
// Normalize connectors separately from ordinary prose. Keep legitimate tools such as
// "action" and words such as "transaction" when no dimension level is specified.
// Chinese six-dimension names stay strict (including bare whitespace before digits);
// English six-dimension names require an explicit key-value delimiter or assignment/level
// connector before digits so ordinary phrases like "browser_act action 0 requires ref" pass.
const zhDimensionLevel =
  /(?:探索性|专注性|行动性|求证性|审慎性|协作性)(?:[\s\p{P}\p{S}]|设|成|置|调|整|至|改|配|保持|拉|定|为|到|的|档位?|等级|级别|值|是|等于|当前|分|参数|现在|已|取|数|大|小|高|低|中|is|set|adjust(?:ed)?|tune(?:d)?|to|at|level|value|score|of|equals|has|been|was|now|currently|the)*\p{Nd}+(?![\p{Nd}a-z_])/iu;
const enDimensionLevel =
  /(?:^|[^a-z])(?:exploration|focus|action|verification|caution|collaboration)(?:(?![:=：])[\s\p{P}\p{S}]|(?<![a-z])(?:has|been|now|currently|of|the)(?![a-z]))*(?:[:=：]|设|成|置|调|整|至|改|配|保持|拉|定|为|到|的|档位?|等级|级别|值|是|等于|当前|分|参数|现在|已|取|数|大|小|高|低|中|(?<![a-z])(?:level|value|score|is|was|set|adjust(?:ed)?|tune(?:d)?|to|at|equals)(?![a-z]))(?:[\s\p{P}\p{S}]|设|成|置|调|整|至|改|配|保持|拉|定|为|到|的|档位?|等级|级别|值|是|等于|当前|分|参数|现在|已|取|数|大|小|高|低|中|(?<![a-z])(?:level|value|score|is|was|set|adjust(?:ed)?|tune(?:d)?|to|at|equals|has|been|now|currently|of|the)(?![a-z]))*\p{Nd}+(?![\p{Nd}a-z_])/iu;
const hasDimensionLevel = (normalized: string) =>
  zhDimensionLevel.test(normalized) || enDimensionLevel.test(normalized);
const normalizeText = (s: string) => s.normalize("NFKC").replace(/\p{Cf}/gu, "");
export function checkModelData(value: unknown, position: string | null, depth = 0) {
  if (depth > 40) throw Error("Excessive model data nesting");
  if (typeof value === "string") {
    const normalized = normalizeText(value);
    if (
      internal.test(normalized) ||
      looksLikeCredential(normalized) ||
      credential.test(normalized) ||
      hasDimensionLevel(normalized) ||
      PresetNameSchema.options.some((name) => normalized.includes(name)) ||
      (position && value.includes(position))
    )
      throw Error("Internal content in model data");
    if (/^\s*[[{]/u.test(value)) {
      let decoded: unknown;
      try {
        decoded = JSON.parse(value);
      } catch {
        return;
      }
      checkModelData(decoded, position, depth + 1);
    }
  } else if (value && typeof value === "object") {
    if (
      position &&
      (JSON.stringify(value) === position || PositionSixFieldsSchema.safeParse(value).success)
    )
      throw Error("Duplicate position");
    for (const [k, v] of Object.entries(value)) {
      if (
        [
          "__proto__",
          "prototype",
          "constructor",
          "toJSON",
          "exploration",
          "focus",
          "verification",
          "caution",
          "collaboration",
          "personality",
          "snapshot",
          "preset",
          "positionSix",
          "six_levels",
        ].includes(k)
      )
        throw Error("Internal model field");
      if (
        (typeof v === "number" || typeof v === "string") &&
        hasDimensionLevel(normalizeText(`${k}=${v}`))
      )
        throw Error("Internal content in model data");
      checkModelData(k, position, depth + 1);
      checkModelData(v, position, depth + 1);
    }
  }
}
export function buildStepRequest(
  layers: StepLayers,
  tools: readonly ToolDefinition[],
): StepRequest {
  // Strict G0 parsers build new objects recursively from the eight declared shapes.
  const [platform, identity, position, task, skills, memory, history, latest] =
    StepLayersSchema.parse(layers);
  const definitions = tools.map((t) => ToolDefinitionSchema.parse(t));
  const six = position ? JSON.stringify(position) : null;
  checkModelData(position, null);
  checkModelData([platform, identity, task, skills, memory, history, latest, definitions], six);
  const request = StepRequestSchema.parse({
    layers: [
      platform,
      identity,
      position,
      {
        goal: task.goal,
        constraints: task.constraints,
        procedure: task.procedure,
        evidence: task.evidence,
      },
      skills,
      memory,
      history,
      latest,
    ],
    tools: definitions.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema: structuredClone(inputSchema),
    })),
  });
  const current = history.findIndex((i) => i.role === "user" && i.currentTurn);
  if (
    current >= 0 &&
    history.slice(0, current).some((i) => i.role === "tool") &&
    history[current - 1]?.role === "tool"
  )
    throw Error("Current user must precede the tool chain");
  return request;
}
