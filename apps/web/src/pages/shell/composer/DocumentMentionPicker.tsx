import { Button, FieldError, Input } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useState } from "react";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { DocumentMentionAction } from "../../../stage-a/live/Experience";
import { documentText } from "./document-mentions";
import { useDocumentMentions } from "./use-composer-mentions";

type Mention = { start: number; end: number; query: string };

export function DocumentMentionPicker({
  draft,
  toolbar,
  draftKey,
  change,
  disabled,
  mention,
}: {
  toolbar?: ReactNode;
  draft: string;
  draftKey: string;
  change: (value: string, caret: number) => void;
  disabled?: boolean;
  mention?: Mention;
}) {
  const inline = disabled ? undefined : mention?.query.replace(/^文档/, "");
  const picker = useDocumentMentions(draftKey, inline);
  const [saved, save] = useState<Mention>();
  if (!picker.enabled) return toolbar ?? null;
  const typed = /@[^\s@/]*$/u.exec(draft);
  const target = picker.open ? saved : mention;
  const choices = (
    <div className="grid min-w-0 gap-1 px-1 text-body-sm">
      {picker.list.isError ? (
        <FieldError>无法确认可读文档，请重试。</FieldError>
      ) : picker.list.isFetching ? (
        <p role="status">正在核对文档权限…</p>
      ) : !picker.list.data?.length ? (
        <p role="status">没有可引用的文档，请确认已向此 Bot 授予私盘读取权限。</p>
      ) : (
        picker.list.data.map((doc) => (
          <Button
            key={doc.documentId}
            type="button"
            variant="ghost"
            size="sm"
            className="min-w-0 justify-start"
            disabled={disabled}
            onClick={() => {
              const start = target?.start ?? draft.length;
              const end = target?.end ?? start;
              const inserted = `${draft.slice(0, start)}${documentText(doc)} `;
              change(inserted + draft.slice(end), inserted.length);
              picker.close();
            }}
          >
            <span className="truncate">{doc.name}</span>
          </Button>
        ))
      )}
    </div>
  );
  const action = (
    <>
      <Button
        variant="ghost"
        className="w-full justify-start rounded-xl px-2.5"
        type="button"
        size="sm"
        disabled={disabled}
        onClick={() => {
          const range =
            mention ??
            (typed
              ? { start: typed.index, end: draft.length, query: typed[0].slice(1) }
              : undefined);
          save(range);
          picker.show(range?.query.replace(/^文档/, "") ?? "");
        }}
      >
        @文档
      </Button>
      {picker.inline && (
        <section
          aria-label="当前空间可读文档"
          className="max-h-[26dvh] overflow-y-auto border-b pb-1.5"
        >
          {choices}
        </section>
      )}
    </>
  );
  return (
    <>
      {toolbar ? (
        <DocumentMentionAction.Provider value={action}>{toolbar}</DocumentMentionAction.Provider>
      ) : (
        typed && action
      )}
      {picker.open && (
        <TorchlingModal title="引用当前空间的文档" onClose={picker.close}>
          <Input
            aria-label="搜索文档"
            placeholder="按文件名搜索"
            value={picker.query}
            onChange={(e) => picker.search(e.target.value)}
          />
          {choices}
        </TorchlingModal>
      )}
    </>
  );
}
