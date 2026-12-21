import type { PrismaClient } from "@rakazo/db";
import { contentEncryptionOf } from "@rakazo/db";
import { z } from "zod";
import { content } from "../torchling-work/storage.js";

const descriptions = {
  pending: ["pending_approval", "待人工批准，请在终端授权中核对工作单。批准后可重试原派发。", 409],
  rejected: ["rejected", "工作单已被拒绝，本次未派发。", 403],
  denied: ["forbidden", "无权操作此终端，或设备绑定和工作单已变更。", 403],
  expired: ["expired", "审批已超时，请重新核对工作单。", 409],
  cancelled: ["cancelled", "本次终端派发已取消。", 409],
  unavailable: ["unavailable", "终端审批服务暂不可用，本次未派发。", 503],
} as const;
export function reviewFailure(decision: unknown) {
  if (decision === "approved" || decision === "automatic") return;
  const key =
    typeof decision === "string" && Object.hasOwn(descriptions, decision)
      ? (decision as keyof typeof descriptions)
      : "unavailable";
  const [status, error, http] = descriptions[key];
  return { status, error, http, code: "TERMINAL_REVIEW_" + key.toUpperCase() };
}
const item = z.object({
  workId: z.uuid(),
  attempt: z.uuid(),
  title: z.string(),
  objective: z.string(),
  revision: z.number(),
  expiresAt: z.string(),
});
// Only governance-approved, current work orders reach this function. Ciphertext never goes to the client.
export async function reviewDetails(db: PrismaClient, org: string, raw: unknown) {
  const data = z
    .looseObject({
      storage: z.string().nullable(),
      terminal: z.looseObject({ pending: z.array(item) }).nullable(),
    })
    .parse(raw);
  if (!data.terminal || !data.storage) return data;
  const ctx = { org, spaceId: data.storage, ring: contentEncryptionOf(db)?.ring };
  const pending = await Promise.all(
    data.terminal.pending.map(async (row) => {
      const { open } = content(ctx, "work_orders", row.workId);
      return {
        ...row,
        title: (await open("title", row.title)).slice(0, 120),
        objective: (await open("objective", row.objective)).slice(0, 180),
      };
    }),
  );
  return { ...data, terminal: { ...data.terminal, pending } };
}
