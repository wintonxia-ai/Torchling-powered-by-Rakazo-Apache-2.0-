import { useLingui } from "@lingui/react/macro";

export function ConversationReadyNotice() {
  const { t } = useLingui();
  return (
    <p role="status" className="text-body-sm text-muted-foreground">
      {t`空会话已打开。尚无历史消息，可直接发送。`}
    </p>
  );
}
