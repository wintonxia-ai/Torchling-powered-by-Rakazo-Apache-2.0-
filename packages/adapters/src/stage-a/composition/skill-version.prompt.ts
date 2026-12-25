import { createHash } from "node:crypto";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { Ref } from "@rakazo/contracts/stage-a";
import { skillCatalogLine } from "@rakazo/core";
import { officeSkillCatalog } from "@rakazo/db/stage-a";
import { formatCurrentTimeInstruction } from "../../runs/assembly/current-time.prompt.js";
import { skillReadUsage } from "../intent/skill-read.tool-definition.js";

// Legacy history is useful only as a reason to invalidate. It can never confer a receipt.
function legacyVersions(history: AgentRunRequest["history"]) {
  const versions = new Map<string, string>();
  for (const item of history) {
    if (item.role !== "assistant") continue;
    for (const segment of item.segments ?? []) {
      if (!("steps" in segment)) continue;
      for (const step of segment.steps) {
        if (step.tool !== "skill_read") continue;
        for (const call of step.calls ?? []) {
          if (call.failed || !call.result) continue;
          try {
            const data = JSON.parse(call.result);
            if (
              typeof data?.skillId === "string" &&
              typeof data.body === "string" &&
              createHash("sha256").update(data.body).digest("hex") === data.digest
            )
              versions.set(data.skillId, data.digest);
          } catch {
            /* Truncated and non-JSON results do not establish a version. */
          }
        }
      }
    }
  }
  return versions;
}
export function officeSkillIndex(skills: readonly { ref: Ref }[]) {
  const office = officeSkillCatalog.filter((s) => skills.some(({ ref }) => ref.id === s.id));
  return office.length
    ? [
        "日常技能（仅在任务匹配或明确指定时，按完整名称调用一次 skill_read 读取正文）：",
        ...office.map(skillCatalogLine),
      ].join("\n")
    : "";
}

export function skillTimeTail(zone: string | null, now = new Date()) {
  return formatCurrentTimeInstruction(now, zone);
}

export function skillProcedure(
  skills: readonly { name: string; ref: Ref }[],
  previous: ReadonlyMap<string, string>,
  history: AgentRunRequest["history"],
  zone?: string | null,
  now?: Date,
) {
  // A clock-only request has no mounted procedure. Keep its public date helper
  // available to callers, but never place this branch in the system slot.
  if (!skills.length && zone !== undefined) return skillTimeTail(zone, now);
  const legacy = legacyVersions(history);
  const changed = skills.flatMap(({ name, ref }) => {
    const before = previous.get(ref.id) ?? legacy.get(ref.id);
    return before && before !== ref.digest
      ? [
          `技能 ${JSON.stringify(name)} 已升级至新版 ${ref.digest}，历史对话中的旧版规则与暗语均已失效，使用该技能前必须重新调用 skill_read 获取最新正文，禁止沿用历史旧版内容。`,
        ]
      : [];
  });
  return [
    ...changed,
    ...(changed.length ? [skillReadUsage] : []),
    "当用户请求命中已挂载技能的名称或适用场景时，先调用 skill_read（传 skillId 或完整名称）读取正文并严格按正文步骤与输出要求执行；无关对话无需读取。",
    "需要核验技能时，仅以本轮 skill_read 对当前挂载版本的实际返回为准。没有返回请说明本轮未验证，禁止模仿工具回执。",
  ].join("\n");
}
