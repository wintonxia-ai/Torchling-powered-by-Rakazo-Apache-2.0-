import type { ComposerMention } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useContext } from "react";
import { MailContext } from "../MailKeepAlive";

export const MAIL_MENTION_ID = "torchling-mail-reference";
export const MAIL_MENTION_NAME = "邮件";
export function mailMentionTarget(): ComposerMention {
  return {
    kind: "connector",
    id: MAIL_MENTION_ID,
    name: MAIL_MENTION_NAME,
    subtitle: "引用只读邮件",
  };
}

export function MailReference({ thread, space }: { thread: string; space: string }) {
  const mail = useContext(MailContext);
  if (!mail || mail.space !== space) return null;
  const linked = mail.reference?.thread === thread;
  return (
    // Match the fieldset gutters and clear ChatComposerArea's -mt-7 overlap.
    <div
      data-composer-capsules=""
      className="mb-8 flex min-w-0 shrink-0 flex-wrap items-center gap-1 px-3 md:px-[max(1.5rem,calc((100%_-_60rem)/2))]"
    >
      <Button
        className="shrink-0"
        variant="ghost"
        size="xs"
        onClick={() => (linked ? mail.clear() : void mail.pick(thread))}
      >
        {linked ? "移除邮件引用" : "@邮件"}
      </Button>
      <Button
        className="shrink-0"
        variant="ghost"
        size="xs"
        onClick={() => mail.draft(window.getSelection()?.toString() ?? "")}
      >
        写邮件草稿
      </Button>
      {linked && (
        <span className="text-caption text-muted-foreground" data-mail-ref={mail.reference?.refId}>
          外部邮件 · 仅供阅读
        </span>
      )}
    </div>
  );
}
