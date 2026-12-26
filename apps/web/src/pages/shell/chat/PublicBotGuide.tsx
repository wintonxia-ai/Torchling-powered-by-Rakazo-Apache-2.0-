import { BotAvatar, Button, SectionHeading } from "@rakazo/ui-web";
import { ArrowUpRight, Pencil } from "lucide-react";
import type { ComponentProps, FormEvent } from "react";
import { useState } from "react";
import { useSave } from "../../../lib/query/query";
import { sanitizePublicBotText } from "../../../shell-v3/workbench/public-bot-details";
import { BotEnterpriseStandard } from "../../settings/EnterpriseStandardsSettings";

export type PublicGuide = {
  description: string;
  color: string;
  avatarSet?: ComponentProps<typeof BotAvatar>["avatarSet"];
  responsibilities: string;
  collaboration: string;
  example: string;
  revision: number;
  canEdit: boolean;
};
type Fields = Pick<PublicGuide, "responsibilities" | "collaboration" | "example">;
export const publicGuideFields = [
  {
    key: "responsibilities",
    label: "哪些事情可以找我",
    hint: "例如：我帮新同事梳理入职材料，也可以帮你准备转岗交接清单。",
    max: 3000,
  },
  {
    key: "collaboration",
    label: "怎么和我协作",
    hint: "例如：告诉我入职时间、岗位和已备好的材料，我会列出下一步要准备的事项。",
    max: 3000,
  },
  {
    key: "example",
    label: "示例提问",
    hint: "例如：我下周入职工程部，能帮我列一份入职准备清单吗？",
    max: 800,
  },
] as const;

export function PublicBotGuide({
  bot,
  name,
  guide,
  hasHistory,
  readOnly,
  onChat,
  onFiles,
  onSave,
}: {
  bot: string;
  name: string;
  guide: PublicGuide;
  hasHistory: boolean;
  readOnly?: string;
  onFiles: () => void;
  onChat: (draft?: string) => void;
  onSave: (fields: Fields, revision: number) => Promise<void>;
}) {
  const [draft, setDraft] = useState<(Fields & { revision: number }) | null>(null);
  const saveGuide = useSave({
    save: (fields: Fields & { revision: number }) => onSave(fields, fields.revision),
    failed: "保存失败",
    onSaved: () => setDraft(null),
  });
  const saving = saveGuide.pending;
  const [standardsOpen, setStandardsOpen] = useState(false);

  function save(event: FormEvent) {
    event.preventDefault();
    if (draft) saveGuide.run(draft);
  }
  const example =
    guide.example || "我正在处理【事项】，希望得到【结果】。你能帮到哪一步？我需要先提供什么？";
  const cleanDescription = sanitizePublicBotText(guide.description);
  const cleanResponsibilities = sanitizePublicBotText(guide.responsibilities);
  const cleanCollaboration = sanitizePublicBotText(guide.collaboration);
  return (
    <article aria-label="公共 Bot 岗位介绍" className="mx-auto w-full max-w-2xl px-5 py-8 sm:py-12">
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <BotAvatar color={guide.color} avatarSet={guide.avatarSet} identity={bot} size={52} />
          <div>
            <p className="mb-1 text-body-sm text-muted-foreground">企业公共 Bot</p>
            <SectionHeading
              as="h2"
              aria-level={1}
              variant="heading"
              className="break-words tracking-tight"
            >
              我是{name}
            </SectionHeading>
          </div>
        </div>
        {guide.canEdit && !draft && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              saveGuide.reset();
              setDraft({
                responsibilities: guide.responsibilities,
                collaboration: guide.collaboration,
                example: guide.example,
                revision: guide.revision,
              });
            }}
          >
            <Pencil size={14} />
            编辑介绍
          </Button>
        )}
      </header>
      {draft ? (
        <form onSubmit={save} className="mt-7 space-y-5">
          {publicGuideFields.map(({ key, label, hint, max }) => (
            <label key={key} className="block text-body-sm font-medium">
              {label}
              <textarea
                className="mt-2 block w-full rounded-lg border bg-background p-3 text-body font-normal"
                rows={key === "example" ? 2 : 3}
                maxLength={max}
                placeholder={hint}
                value={draft[key]}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
              />
            </label>
          ))}

          <div className="flex gap-2">
            <Button type="submit" disabled={saving}>
              保存介绍
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setDraft(null)}
            >
              取消
            </Button>
          </div>
        </form>
      ) : (
        <div className="mt-7 space-y-6">
          {cleanDescription && (
            <p className="whitespace-pre-wrap break-words leading-7 text-muted-foreground">
              {cleanDescription}
            </p>
          )}
          <section className="border-t pt-5">
            <SectionHeading as="h2" variant="heading">
              哪些事情可以找我
            </SectionHeading>
            <p className="mt-2 whitespace-pre-wrap break-words leading-7">
              {cleanResponsibilities ||
                (cleanDescription
                  ? "可以从上面的岗位职责聊起，也可以先问我能帮你完成哪一步。"
                  : "这个岗位还没有填写职责说明。你可以先问我负责哪些事项。")}
            </p>
          </section>
          <section>
            <SectionHeading as="h2" variant="heading">
              怎么和我协作
            </SectionHeading>
            <p className="mt-2 whitespace-pre-wrap break-words leading-7">
              {cleanCollaboration ||
                "先告诉我你要办的事、目前进展和希望拿到的结果。如果有截止时间，也请一起说明。"}
            </p>
          </section>
          {readOnly ? (
            <p role="status">{readOnly}</p>
          ) : (
            <section>
              <SectionHeading as="h2" variant="heading" className="mb-2">
                试着这样问
              </SectionHeading>
              <button
                type="button"
                onClick={() => onChat(example)}
                className="flex w-full items-start justify-between gap-3 rounded-xl border bg-muted/40 px-4 py-3 text-left leading-6 hover:bg-muted focus-visible:outline"
              >
                <span className="whitespace-pre-wrap break-words">{example}</span>
                <ArrowUpRight
                  size={18}
                  aria-hidden="true"
                  className="mt-1 shrink-0 text-muted-foreground"
                />
              </button>
            </section>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => onChat()}>
              {readOnly ? "查看历史对话" : hasHistory ? "继续对话" : "开始对话"}
            </Button>
            <Button variant="outline" onClick={onFiles}>
              共享文件
            </Button>
          </div>
          <details
            className="rounded-xl border px-4 py-3"
            onToggle={(event) => setStandardsOpen(event.currentTarget.open)}
          >
            <summary className="cursor-pointer text-body-sm font-medium">适用的企业规范</summary>
            {standardsOpen && (
              <div className="mt-2 text-body-sm text-muted-foreground">
                <BotEnterpriseStandard />
              </div>
            )}
          </details>
        </div>
      )}
    </article>
  );
}
