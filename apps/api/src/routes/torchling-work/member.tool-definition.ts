import { z } from "zod";
import { uuid } from "./model.js";

const text = (length: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(length)
    .refine((s) => !/[\0\p{Surrogate}]/u.test(s));
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const delegationInputRef = z.strictObject({
  kind: z.enum(["work_order", "delegation_output", "artifact", "skill", "evidence"]),
  id: text(160),
  rev: text(64),
  digest,
  summary: text(400).optional(),
});
export const toolInput = z.strictObject({
  partKey: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/),
  memberBotId: text(160),
  runRole: z.enum(["author", "verifier", "reviewer", "specialist"]),
  objective: text(4000),
  inputRefs: z.array(delegationInputRef).min(1).max(16),
  skillRefs: z
    .array(z.strictObject({ skillId: text(160), version: digest }))
    .max(8)
    .default([]),
  expectedOutput: text(2000),
  required: z.boolean(),
  idempotencyKey: uuid,
});
export const createDelegationInput = toolInput.extend({
  expectedRevision: z.int32().positive(),
  criteriaVersion: z.int32().positive(),
  dispatchId: uuid,
  parentRunId: text(160),
  round: z.literal(1),
});

export const memberDefinition = {
  name: "delegate_member",
  description:
    '把明确分工交给本组织一名成员。取 roster.members[].id 作 memberId；inputRefs[0] 取 roster.work，可简写 work 为其 id。完整示例 {"memberId":"bot-2","work":"order-1","runRole":"author","objective":"起草方案","expectedOutput":"逐项清单","required":true}。只给成员和原单时沿用原单目标与交付物。版本、摘要、分工键和请求号由系统补齐。同轮同成员默认一项，分项须用不同且稳定的 partKey。复核已交回原稿须引用精确输出版本并换人，返回仅作资料，不代签验收。',
  // Pi otherwise coerces field types or echoes rejected argument values before the trusted parser runs.
  inputSchema: {
    type: "object",
    properties: {
      memberId: { description: "roster.members 中的 id 字符串" },
      memberBotId: { description: "兼容 memberId 的旧字段，二选一" },
      work: { description: "roster.work.id 字符串或原单对象，和 inputRefs 二选一" },
      inputRefs: {
        description: "1–16 个 {kind,id,rev,digest}，原单可省 rev、digest。其他引用必须完整",
      },
      runRole: { description: "author（默认）、reviewer、verifier 或 specialist" },
      objective: { description: "分工目标，最多 4000 字符" },
      expectedOutput: { description: "预期交付，最多 2000 字符" },
      required: { description: "布尔值，默认 true" },
      skillRefs: { description: "最多 8 个 {skillId,version}，version 为完整小写 SHA-256" },
      partKey: {
        description: "可省略，或 2–64 位小写英文、数字、下划线或连字符，以字母或数字开头",
      },
      idempotencyKey: { description: "可省略，或稳定的小写 UUID" },
    },
    additionalProperties: true,
  },
};
