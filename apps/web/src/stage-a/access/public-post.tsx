import { FieldLabel, Textarea } from "@rakazo/ui-web";
import type { Settings } from "../../pages/torchling/ledger/api";
import { defaults } from "../../pages/torchling/ledger/api";
import { LedgerSettings, policyInput } from "../../pages/torchling/ledger/LedgerSettings";
import { orgRequest } from "../../pages/torchling/org/studio";

const fields = [
  ["postName", "公共岗位名称", 160, true],
  ["reason", "申请理由", 500, true],
  ["responsibilities", "公共职责", 3000, true],
  ["brief", "公开介绍", 8000, true],
  ["collaboration", "协作与传递信息", 3000, false],
  ["example", "交接示例", 800, false],
  ["audience", "可见成员 ID（每行一个，留空表示全员）", 16100, false],
] as const;
export type PostDraft = Record<(typeof fields)[number][0], string> & { ledger?: Settings };
export const emptyPost: PostDraft = {
  postName: "",
  reason: "",
  responsibilities: "",
  brief: "",
  collaboration: "",
  example: "",
  audience: "",
};
export function PublicFields({
  value,
  change,
}: {
  value: PostDraft;
  change: (d: PostDraft) => void;
}) {
  return (
    <div className="space-y-2">
      <p>请单独填写并确认以下公开内容和受众。私人指令、技能及聊天记录不会提交到公共岗位。</p>
      {fields.map(([key, label, max, required]) => (
        <div key={key}>
          <FieldLabel>
            {label} {required ? "（必填）" : ""} {value[key].length}/{max}
          </FieldLabel>
          <Textarea
            rows={max <= 500 ? 1 : 3}
            aria-label={label}
            value={value[key]}
            onChange={(e) => change({ ...value, [key]: e.target.value })}
          />
        </div>
      ))}
      <LedgerSettings
        value={value.ledger ?? defaults}
        change={(ledger) => change({ ...value, ledger })}
      />
    </div>
  );
}
export function postFields(d: PostDraft) {
  for (const [key, label, max, required] of fields) {
    if ((required && !d[key].trim()) || d[key].length > max || d[key].includes("\0"))
      throw Error(`请核对${label}，最多 ${max} 字。`);
  }
  const ids = [
    ...new Set(
      d.audience
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
  if (ids.length > 100 || ids.some((id) => id.length > 160))
    throw Error("最多选择 100 名成员，每个 ID 最多 160 字。");
  return {
    ...policyInput(d.ledger ?? defaults),
    postName: d.postName.trim(),
    reason: d.reason.trim(),
    brief: d.brief.trim(),
    guide: {
      responsibilities: d.responsibilities.trim(),
      collaboration: d.collaboration.trim(),
      example: d.example.trim(),
    },
    recipients: ids.length ? ids : null,
    skillIds: [],
  };
}
export type PendingPost = { bot: string; key: string };
export async function applyPublic(
  home: string,
  draft: PostDraft,
  key: string,
  create: () => Promise<{ bot: string }>,
  pending: PendingPost | undefined,
  save: (p: PendingPost | undefined) => void,
) {
  const fields = postFields(draft);
  const receipt = pending ?? { bot: (await create()).bot, key };
  save(receipt);
  const result = await orgRequest<{ id: string }>(
    "workspaces",
    home,
    { action: "bot", bot: receipt.bot, ...fields },
    undefined,
    receipt.key,
  );
  if (result.id !== receipt.key) throw Error("申请回执尚未核实，请重试申请。");
  save(undefined);
  return receipt.bot;
}
