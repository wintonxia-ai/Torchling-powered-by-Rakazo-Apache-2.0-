import { Button, FieldError, Input } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { DocumentMentionAction } from "../../../stage-a/live/Experience";
import { documentText } from "./document-mentions";
import { useDocumentMentions } from "./use-composer-mentions";

export function DocumentMentionPicker({
  draft,
  toolbar,
  draftKey,
  change,
  disabled,
}: {
  toolbar?: ReactNode;
  draft: string;
  draftKey: string;
  change: (value: string) => void;
  disabled?: boolean;
}) {
  const picker = useDocumentMentions(draftKey);
  if (!picker.enabled) return toolbar ?? null;
  const typed = /@[^\s@/]*$/u.exec(draft);
  const action = (
    <Button
      variant="ghost"
      className="w-full justify-start rounded-xl px-2.5"
      type="button"
      size="sm"
      disabled={disabled}
      onClick={() => picker.show(typed?.[0].slice(1).replace(/^文档/, "") ?? "")}
    >
      @文档
    </Button>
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
          <div className="mt-3 grid gap-1">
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
                  className="justify-start"
                  onClick={() => {
                    change(draft.slice(0, typed?.index ?? draft.length) + documentText(doc) + " ");
                    picker.close();
                  }}
                >
                  <span className="truncate">{doc.name}</span>
                </Button>
              ))
            )}
          </div>
        </TorchlingModal>
      )}
    </>
  );
}
