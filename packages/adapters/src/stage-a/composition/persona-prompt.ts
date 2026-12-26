import { createHash } from "node:crypto";
import type { PersonalitySixDims } from "@rakazo/contracts/stage-a";
import { PersonalitySixDimsSchema } from "@rakazo/contracts/stage-a";
import { positionLabels } from "@rakazo/db";
import { instructionSlot, platformFloor } from "../access/position.prompt.js";
import { checkModelData } from "../schedule/step-request.js";

export type BoundPersonaSnapshot = {
  id: string;
  name: string;
  tag: string;
  portrait: string;
  communication: string;
  strength: string;
  avoid: string;
  modes?: Record<string, readonly number[]>;
};
export type PersonaPromptInput = {
  mode: PersonalitySixDims;
  modeName: string;
  persona?: BoundPersonaSnapshot | null;
  instructions?: string;
  compact?: boolean;
  separatePlatform?: boolean;
};
const axes = [
  ["exploration", "探索", "沿用可靠路径", "比较少量可行方案", "主动探索替代方案并说明取舍"],
  ["focus", "专注", "留意相关背景", "围绕目标兼顾上下文", "紧扣交付目标，搁置旁支"],
  ["action", "行动", "先澄清目标再行动", "分步推进并反馈进展", "在授权内优先产出可验证成果"],
  [
    "verification",
    "求证",
    "标记尚未核实的假设",
    "核对关键事实和来源",
    "交叉验证证据并列出不确定项",
  ],
  ["caution", "审慎", "优先采用可逆操作", "检查关键风险及影响", "预演失败情形，明确回退条件"],
  [
    "collaboration",
    "协作",
    "独立完成可处理的部分",
    "遇到依赖时明确交接",
    "主动对齐分工、依赖与验收条件",
  ],
] as const;
export function personaModeName(
  mode: PersonalitySixDims,
  persona?: BoundPersonaSnapshot | null,
  presets?: readonly { name: string; dims: PersonalitySixDims }[],
) {
  return (
    Object.entries(persona?.modes ?? {}).find(([, levels]) =>
      axes.every(([key], i) => levels[i] === mode[key]),
    )?.[0] ??
    presets?.find((p) => axes.every(([key]) => p.dims[key] === mode[key]))?.name ??
    "自定义模式"
  );
}
export const defaultExpression =
  "结论先行，直奔主题。默认用平实中文作答（随用户语种），禁用“好的、作为AI助手、很高兴为您解答”等客套话，不用“赋能、抓手、综上所述”等模板腔。严分事实、推断与待确认项，不知即言不知，绝不编造来源或未执行结果；说完即止，不凑字数。";
function stripMetadata(value: string) {
  let text = value
    .replace(/\p{Cf}/gu, "")
    .replace(
      /\d{4}-?\d\d-?\d\d[T ]\d\d:?\d\d[\d:.,+Z-]*|[a-f\d]{8}(?:-?[a-f\d]{4}){3}-?[a-f\d]{12}|本轮岗位核对/gi,
      " ",
    )
    .replace(/\s+/g, " ");
  for (const label of positionLabels) text = text.replaceAll("【" + label + "】", " ");
  return text.trim();
}
// Use the outbound policy itself so a new internal term cannot slip through a second list.
export function isPublicModelText(value: string) {
  try {
    checkModelData(value, null);
    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      [
        "Internal content in model data",
        "Internal model field",
        "Excessive model data nesting",
      ].includes(error.message)
    )
      return false;
    throw error;
  }
}
export function cleanModelText(value: string) {
  const text = stripMetadata(value).replaceAll("深度审校", " ").trim();
  if (isPublicModelText(text)) return text;
  const remaining = text
    .split(/(?<=[。！？；;!?])/u)
    .filter(isPublicModelText)
    .join("")
    .trim();
  return isPublicModelText(remaining) ? remaining : "";
}
function truncateText(s: string, n: number) {
  const chars = Array.from(s);
  if (chars.length <= n) return s;
  const head = chars.slice(0, n - 1).join("");
  // Do not turn a partial ASCII identifier into a standalone word at the cut.
  return (/\w/.test(chars[n - 1] ?? "") ? head.replace(/\w+$/, "") : head) + "…";
}
export function clipField(value: string, limit: number) {
  const text = truncateText(value, limit);
  // A cut can expose a word boundary after an internal identifier.
  return text === value ? text : cleanModelText(text);
}
export function renderPersonaIdentity({
  mode,
  modeName,
  persona: p,
  instructions,
  compact,
  separatePlatform,
}: PersonaPromptInput) {
  const name = truncateText(stripMetadata(modeName), 80) || "自定义模式";
  const lines = [
    ...(separatePlatform ? [] : [platformFloor]),
    "【工作习惯与行为准则】",
    ...(compact
      ? [axes.map(([key, label]) => label + " " + mode[key] + "/100").join(" · ")]
      : [
          ...axes.map(([key, label, low, mid, high]) => {
            const n = mode[key];
            return (
              "- " + label + " " + n + "/100（" + (n >= 70 ? high : n >= 40 ? mid : low) + "）"
            );
          }),
        ]),
    ...(!p || separatePlatform ? [defaultExpression] : []),
  ];
  if (p) {
    lines.push(
      "【人格与工作风格】",
      "人格原型：" + clipField(cleanModelText(p.name), 80),
      "风格概述：" + clipField(cleanModelText(p.tag), 400),
    );
    const labels = ["行为画像：", "沟通风格：", "核心擅长：", "行为忌讳："];
    const values = [p.portrait, p.communication, p.strength, p.avoid].map(cleanModelText);
    let excess =
      Array.from([...lines, ...labels.map((l, i) => l + values[i])].join("\n")).length - 1800;
    for (let i = values.length - 1; i >= 0 && excess > 0; i--) {
      const n = Array.from(values[i]!).length;
      const remove = Math.min(excess, Math.max(0, n - 1));
      values[i] = clipField(values[i]!, n - remove);
      excess -= remove;
    }
    lines.push(...labels.map((l, i) => l + values[i]));
  }
  if (instructions) {
    const unstable = /\d{4}-\d\d-\d\dT\d\d:|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/i;
    const slot = instructionSlot(
      isPublicModelText(instructions) && !unstable.test(instructions.replace(/\p{Cf}/gu, ""))
        ? instructions
        : cleanModelText(instructions),
    );
    if (slot) lines.push(slot);
  }
  const text = lines.join("\n");
  return {
    text,
    modeName: name,
    injectedChars: Array.from(text).length,
    digest: createHash("sha256").update(text).digest("hex"),
  };
}

export function injectedPersona(
  snapshot: ReturnType<typeof freezePersona>["snapshot"],
  text: string,
) {
  return Object.freeze({
    ...snapshot,
    digest: createHash("sha256").update(text).digest("hex"),
    injectedChars: Array.from(text).length,
  });
}

export function freezePersona(input: PersonaPromptInput, modeRevision: string) {
  const { text, ...rendered } = renderPersonaIdentity(input);
  return {
    text,
    snapshot: Object.freeze({
      id: input.persona?.id ?? null,
      name: input.persona?.name ?? null,
      ...rendered,
      modeRevision,
      dims: PersonalitySixDimsSchema.parse(input.mode),
    }),
  };
}
