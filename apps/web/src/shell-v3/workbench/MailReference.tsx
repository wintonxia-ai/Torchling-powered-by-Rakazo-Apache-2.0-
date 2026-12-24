import { Button } from "@rakazo/ui-web";
import { useContext } from "react";
import { MailContext } from "../MailKeepAlive";
export function MailReference({ thread, space }: { thread: string; space: string }) {
  const mail = useContext(MailContext);
  if (!mail || mail.space !== space) return null;
  const linked = mail.reference?.thread === thread;
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        variant="ghost"
        size="xs"
        onClick={() => (linked ? mail.clear() : void mail.pick(thread))}
      >
        {linked ? "移除邮件引用" : "@邮件"}
      </Button>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => mail.draft(window.getSelection()?.toString() ?? "")}
      >
        写邮件草稿
      </Button>
      {linked && <span className="text-caption text-muted-foreground">外部邮件 · 仅供阅读</span>}
    </div>
  );
}
