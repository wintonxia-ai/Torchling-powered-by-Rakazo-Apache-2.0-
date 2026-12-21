import type { AgentRunRequest } from "@rakazo/adapter-kit";

export const skillReadUsage =
  "name 可传已挂载技能的 skillId 或完整名称。省略 version 默认读取当前最新已授权挂载版本，仅在锁定版本时传完整 64 位 SHA-256 摘要。";

export const skillReadTool = {
  name: "skill_read",
  readOnly: true,
  description: `读取岗位索引中的技能正文。${skillReadUsage}`,
  inputSchema: {
    type: "object",
    properties: {
      skillId: { type: "string" },
      name: { type: "string" },
      version: { type: "string" },
    },
    additionalProperties: false,
  },
} satisfies AgentRunRequest["tools"][number];
