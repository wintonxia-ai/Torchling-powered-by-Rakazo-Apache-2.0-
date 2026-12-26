import { Button, FieldError, Input } from "@rakazo/ui-web";
import { FileText } from "lucide-react";
import type { ReactNode } from "react";
import { memo, useRef, useState } from "react";
import { SpaLink } from "../../../components/SpaLink";
import { DocumentMentionAction } from "../../../stage-a/live/Experience";
import type { Choice, DocumentTarget } from "./document-mentions";
import { documentText } from "./document-mentions";
import { useDocumentMentions } from "./use-composer-mentions";

type Mention = {
  start: number;
  end: number;
  query: string;
  close?: () => void;
  focus?: () => void;
};
export const DocumentMentionPicker = memo(function DocumentMentionPicker({
  draft,
  toolbar,
  draftKey,
  change,
  disabled,
  mention,
  target,
}: {
  toolbar?: ReactNode;
  draft: string;
  draftKey: string;
  change: (value: string, caret: number) => void;
  disabled?: boolean;
  mention?: Mention;
  target?: DocumentTarget;
}) {
  const picker = useDocumentMentions(draftKey, disabled ? undefined : mention?.query, target);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [index, select] = useState(0);
  const open = picker.enabled && !disabled && !!mention;
  const data = picker.list.data;
  const choices = data?.choices ?? [];
  function close() {
    mention?.close?.();
    mention?.focus?.();
  }
  function insert(doc: Choice) {
    if (!mention || disabled || picker.list.isFetching) return;
    const next = `${draft.slice(0, mention.start) + documentText(doc)} `;
    change(next + draft.slice(mention.end), next.length);
    close();
  }
  if (
    !open ||
    (target?.assignmentId && !picker.list.isFetching && (picker.list.isError || !data?.hasAccess))
  )
    return toolbar ?? null;
  const action = (
    <section aria-label="可引用文档" className="grid min-w-0 gap-1 border-b p-1.5 text-body-sm">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-testid="mention-document-entry"
        className="w-full justify-start gap-2 rounded-xl px-2 font-medium"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => searchInputRef.current?.focus()}
      >
        <FileText size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate">@文档</span>
        <span className="ms-auto shrink-0 text-caption font-normal text-muted-foreground">
          引用微盘文件
        </span>
      </Button>
      <Input
        ref={searchInputRef}
        value={picker.query}
        aria-label="搜索文档"
        placeholder="搜索企业、项目和私人文档"
        maxLength={120}
        onChange={(event) => {
          picker.search(event.target.value);
          select(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape") close();
          else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            if (choices.length)
              select((index + (e.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length);
          } else if (e.key === "Enter") {
            const doc = choices[index];
            if (doc) insert(doc);
          } else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      {picker.list.isError ? (
        <FieldError>无法核对文档权限，请重试。</FieldError>
      ) : picker.list.isFetching ? (
        <p role="status">正在核对文档权限…</p>
      ) : !data?.hasAccess ? (
        data?.grant ? (
          <SpaLink className="text-action-fill" to={data.grant}>
            去授予微盘读取权限
          </SpaLink>
        ) : (
          <p role="status">暂无读取权限，请联系微盘负责人。</p>
        )
      ) : !choices.length ? (
        <p role="status">没有匹配的文档</p>
      ) : (
        choices.map((doc, i) => (
          <div key={doc.documentId} className="min-w-0">
            {doc.group !== choices[i - 1]?.group && (
              <strong className="px-2 text-caption text-muted-foreground">{doc.group}</strong>
            )}
            <Button
              size="sm"
              variant={index === i ? "secondary" : "ghost"}
              className="w-full min-w-0 justify-start"
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insert(doc)}
            >
              <span className="min-w-0 truncate">{doc.name}</span>
            </Button>
            <p className="truncate px-2 text-caption text-muted-foreground">{doc.location}</p>
          </div>
        ))
      )}
      {(picker.offset > 0 || choices.length === 40) && (
        <div className="flex gap-2">
          {[-40, 40].map((step) => (
            <Button
              key={step}
              type="button"
              size="sm"
              variant="ghost"
              disabled={step < 0 ? !picker.offset : choices.length !== 40}
              onClick={() => {
                picker.page(picker.offset + step);
                select(0);
              }}
            >
              {step < 0 ? "上一页" : "下一页"}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
  return toolbar ? (
    <DocumentMentionAction.Provider value={action}>{toolbar}</DocumentMentionAction.Provider>
  ) : (
    action
  );
});
