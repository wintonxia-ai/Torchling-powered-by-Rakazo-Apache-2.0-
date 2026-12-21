import type { ConnectorTool } from "@rakazo/adapter-kit";
import type { LedgerPolicy } from "@rakazo/contracts/public-ledger";
import { postInputs } from "@rakazo/contracts/public-ledger";

export const names = {
  post_space_write_draft: "write_draft",
  post_space_append_ledger: "append_ledger",
  post_space_archive_receipt: "archive_receipt",
} as const;

export const messages = {
  write_draft:
    "新建合同或清单草稿。同名时另存版本。仅支持 UTF-8 Markdown、CSV、JSON，返回 draft 的 entryId 供负责人确认。",
  append_ledger:
    "只追加待核台账并向同事回执 entryId、金额和状态。日常采购用 daily-procurement-YYYY-MM，含 date、merchant、amount。冲红按原额负数和 reversesEntryId 追加，附 replacement 与新 UUID 同时追加正确行。confirmed 只能回传负责人已经核定的 confirmsEntryId。疑似重复先询问同事。每次新操作提供新 UUID，重试复用。",
  archive_receipt:
    "按同事本次提供的 uploadId 归档本对话已上传原件。台账行 receiptEntryId 引用回执 entryId。重复原件不再记账。",
};
export function offeredPostTools(policy: LedgerPolicy | null): ConnectorTool[] {
  if (policy?.writeMode !== "scoped_ledger_write") return [];
  return (Object.keys(names) as (keyof typeof names)[]).flatMap((name) => {
    const op = names[name],
      folders = policy.allowedFolders;
    const drafts = folders.filter((f) => f === "drafts" || f === "contracts" || f === "suppliers");
    if (
      op === "write_draft"
        ? !drafts.length
        : !folders.includes(op === "archive_receipt" ? "receipts" : "ledgers")
    )
      return [];
    const inputSchema = postInputs[op].toJSONSchema({ io: "input" });
    if (op === "write_draft" && inputSchema.properties)
      inputSchema.properties.folder = { type: "string", enum: drafts };
    return [{ name, description: messages[op], readOnly: false, inputSchema }];
  });
}
