import { z } from "zod";
import { confidential } from "./privacy.js";

const plain = (max: number) =>
  z
    .string()
    .max(max)
    .refine((text) => {
      const normalized = text.normalize("NFKC");
      const compact = text
        .normalize("NFKD")
        .replace(/[^\p{L}\p{N}]/gu, "")
        .toLowerCase();
      return (
        /^[\p{L}\p{N}\p{M} ，。！？、；：,.!?;:（）()“”‘’'…]+$/u.test(text) &&
        text.trim() === text &&
        !/^(?:\d+[.)]\s)|https?:|www\./i.test(normalized) &&
        !/torchling|torchlink|rakazo|yansheng|炬灵|炬靈|焱盛/.test(compact) &&
        !confidential(text, "enterprise_readonly")
      );
    });
export const noticeText = plain(200);
export const noticeDetail = z.strictObject({
  reason: z.enum(["paused", "maintenance", "revoked", "quota_exhausted"]),
  displayMessage: noticeText,
  retryAfterSeconds: z.int().nonnegative().optional(),
  contactHint: plain(120).optional(),
});
export type OfflineNotice = z.infer<typeof noticeDetail>;

const defaults = {
  paused: "服务已暂停，请稍后再试。",
  maintenance: "服务维护中，请稍后再试。",
  revoked: "服务授权已撤销，请联系管理员。",
  quota_exhausted: "服务额度已用尽，请稍后再试。",
};

// The existing text column also accepts a serialized, validated detail object.
export function publicNotice(
  raw: string | undefined,
  reason: OfflineNotice["reason"] = "paused",
): OfflineNotice {
  if (raw && raw.length <= 1024 && raw.startsWith("{")) {
    try {
      const detail = noticeDetail.safeParse(JSON.parse(raw));
      if (detail.success) return detail.data;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  const message = noticeText.safeParse(raw);
  return { reason, displayMessage: message.success ? message.data : defaults[reason] };
}
