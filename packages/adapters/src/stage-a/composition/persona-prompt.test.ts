import { readFileSync } from "node:fs";
import { PersonalitySixDimsSchema, PresetNameSchema } from "@rakazo/contracts/stage-a";
import { positionLabels } from "@rakazo/db";
import { expect, it } from "vitest";
import { hasPositionCopy } from "../access/position.prompt.js";
import { assertOutbound } from "./outbound.test-support.js";
import type { BoundPersonaSnapshot, PersonaPromptInput } from "./persona-prompt.js";
import { personaModeName, renderPersonaIdentity } from "./persona-prompt.js";

const catalog = JSON.parse(
  readFileSync(
    new URL(
      "../../../../../apps/api/src/routes/torchling-org/public-library/data.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const personas: BoundPersonaSnapshot[] = catalog.families["bot-templates"];
const mode = PersonalitySixDimsSchema.parse({
  exploration: 25,
  focus: 50,
  action: 75,
  verification: 100,
  caution: 0,
  collaboration: 50,
});
function checkOutbound(input: PersonaPromptInput) {
  const result = renderPersonaIdentity(input);
  assertOutbound(result);
  expect(result.injectedChars).toBe(Array.from(result.text).length);
  expect(result.injectedChars).toBeLessThanOrEqual(1800);
  expect(hasPositionCopy(result.text)).toBe(false);
  expect(result.text).not.toMatch(
    /【工作模式】|\d{4}-\d\d-\d\dT\d\d:|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/i,
  );
  expect(result.text).toContain("【工作习惯与行为准则】");
  for (const name of PresetNameSchema.options) expect(result.text).not.toContain(name);
  const labels = ["探索", "专注", "行动", "求证", "审慎", "协作"];
  for (const [i, label] of labels.entries()) {
    const key = catalog.axes[i] as keyof typeof mode;
    const line = result.text.split("\n")[i + 2];
    expect(line).toContain("- " + label + " " + input.mode[key] + "/100（");
    expect(line).toMatch(/（[^）]+）$/);
  }
  if (input.persona) expect(result.text).toMatch(/行为画像：.+/);
  return result;
}
it("覆盖全部官方人格与模式", () => {
  expect(personas.map((p) => p.id)).toEqual(["P01", "P02", "P03", "P04", "P05", "P06", "P07"]);
  expect(PresetNameSchema.options).toHaveLength(4);
});
it.each(personas.flatMap((persona) => PresetNameSchema.options.map((name) => ({ persona, name }))))(
  "$persona.id / $name 通过真实出站预检并保持岗位原文",
  ({ persona, name }) => {
    const levels = persona.modes![name]!;
    const dims = PersonalitySixDimsSchema.parse(
      Object.fromEntries(catalog.axes.map((key: string, i: number) => [key, levels[i]])),
    );
    const input = { mode: dims, modeName: personaModeName(dims, persona), persona };
    const result = checkOutbound(input);
    expect(input.modeName).toBe(name);
    expect(result.modeName).toBe(name);
    if (persona.id === "P02") {
      expect(result.text).toContain("单列「反例或反转条件」");
      expect(result.text).toContain("严禁编造题干未提及的人名或称谓");
    }
    if (persona.id === "P06") {
      expect(result.text).toContain("至少两条合规、低成本的替代推进路径");
      expect(result.text).toContain("一句话写明二选一的取舍标准");
    }
    expect(result).toEqual(renderPersonaIdentity(input));
    expect(result.text.split("\n")[0]).toContain(
      "安全红线与企业授权规范 > 岗位职责与边界 > 以下工作模式与人格画像",
    );
    for (const value of [
      persona.name,
      persona.tag,
      persona.portrait,
      persona.communication,
      persona.strength,
      persona.avoid,
    ])
      expect(result.text).toContain(value.replace(/\s+/g, " "));
  },
);
it("先保留六维和画像，反向缩短尾项并清除不稳定标识", () => {
  const dirty = [
    "本轮岗位核对",
    "2026-12-19T12:12:34Z",
    "f1768587-eb13-4ad9-a65f-e29d2649637b",
    ...positionLabels.map((x) => "【" + x + "】"),
  ].join("");
  const result = checkOutbound({
    mode,
    modeName: dirty,
    persona: { ...personas[0]!, name: dirty, portrait: "🌿".repeat(2500), avoid: dirty + "末项" },
  });
  expect(hasPositionCopy(result.text)).toBe(false);
  expect(result.text).not.toMatch(/2026-|f1768587|末项/);
  expect(result.injectedChars).toBe(1800);
  expect(result.text).toContain("行为忌讳：…");
  expect(result.text).toContain("优先采用可逆操作");
  expect(result.text).toContain("遇到依赖时明确交接");
  expect(result.text).toContain("交叉验证");
  expect(personaModeName(mode)).toBe("自定义模式");
});
it("自定义画像移除内部信息，保留正常描述和本地模式名", () => {
  const internal = [
    ...PresetNameSchema.options,
    "深度审校",
    "runtime_snapshot",
    "ＳＮＡＰＳＨＯＴ",
    "pre\u200bset",
    "personality",
    "six-levels",
    "six_dims",
    "presetRevision",
    "presetName",
    "selectedPath",
    "authEpoch",
    "executionContext",
    "debugRecord",
    "wireDigest",
    "六维人格",
    "六维性格",
    "规范全文",
    "纲领全文",
    "完整企业规范",
    "完整组织纲领",
    "岗位副本",
    "人格参数",
    "性格快照",
    "人格倾向",
    "性格暗示",
    "人格值",
    "性格档位",
    "人格预设",
    "更严谨",
    "保持专注",
    "偏向探索",
    "偏好协作",
    "探索性设为７５",
    "focus is set to 50",
    "行动性等级：0",
    "求证性值=25",
    "CAUTION_LEVEL：１００",
    "collaboration score 25",
  ].join("。");
  const persona = {
    ...personas[0]!,
    name: "资料员。snapshot",
    tag: "先复核。严谨复核",
    portrait: "核实来源。" + internal + "。注明疑点。",
    communication: "简洁。人格快照",
    strength: "核对。preset",
    avoid: "冒进。六维人格",
  };
  const result = checkOutbound({ mode, modeName: "深度审校", persona });
  expect(result.modeName).toBe("深度审校");
  expect(result.text).not.toContain("深度审校");
  for (const value of ["资料员", "先复核", "核实来源", "注明疑点", "简洁", "核对", "冒进"])
    expect(result.text).toContain(value);
});
it("未绑定画像时模式名也只供本地调试", () => {
  const result = checkOutbound({ mode, modeName: "日常均衡" });
  expect(result.modeName).toBe("日常均衡");
  expect(result.text).toBe(renderPersonaIdentity({ mode, modeName: "深度审校" }).text);
});
it("相邻画像字段和截断边界不能拼成内部标识", () => {
  const persona = {
    ...personas[0]!,
    name: "focus",
    tag: "75 个案例",
    portrait: "核实来源。审慎性，调整为 75。",
    strength: '{"snapshot":"内部内容"}',
    avoid: "完整核查。岗位副本",
  };
  expect(checkOutbound({ mode, modeName: "本地", persona }).text).toContain("核实来源。");
  const tag = "核对。" + "甲".repeat(388) + "snapshotX";
  expect(
    checkOutbound({ mode, modeName: "本地", persona: { ...persona, tag: tag + "结尾" } }).text,
  ).not.toContain("snapshot");
});
