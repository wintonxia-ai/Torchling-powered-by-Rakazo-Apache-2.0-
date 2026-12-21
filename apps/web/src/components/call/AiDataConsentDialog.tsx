import { Trans, useLingui } from "@lingui/react/macro";
import { AI_PRIVACY_URL } from "@rakazo/contracts";
import { pageRevisionDataDisclosure } from "@rakazo/i18n/page-review";
import type { VoiceConsentRequest } from "../../lib/calls/voice-consent";
import { ConfirmDialog } from "../ConfirmDialog";

export function AiDataConsentDialog({ request }: { request: VoiceConsentRequest }) {
  const { t } = useLingui();
  const name = request.recipient.name;
  return (
    <ConfirmDialog
      title={
        request.recipient.use === "model"
          ? request.chat
            ? t`允许模型服务处理本次对话？`
            : t`Share data with ${name}?`
          : t`Share voice data with ${name}?`
      }
      description={
        <>
          {request.chat && (
            <span className="mb-1 block whitespace-normal wrap-anywhere font-medium">{name}</span>
          )}
          {request.recipient.detail && (!request.chat || name !== request.recipient.detail) ? (
            <span className="mb-2 block whitespace-normal wrap-anywhere">
              {request.recipient.detail}
            </span>
          ) : null}
          {request.recipient.use === "model" ? (
            request.chat ? (
              t`将把本次消息和相关对话上下文发送给上述模型服务方，用于生成回复。`
            ) : (
              pageRevisionDataDisclosure()
            )
          ) : (
            <Trans>
              Your recordings are sent for transcription, and text you play is sent to generate
              speech.
            </Trans>
          )}
        </>
      }
      confirmLabel={t`Allow`}
      variant="default"
      onConfirm={() => request.finish(true)}
      onCancel={() => request.finish(false)}
    >
      <a
        className="text-body text-muted-foreground underline underline-offset-4"
        href={request.recipient.privacyUrl ?? request.privacyUrl ?? AI_PRIVACY_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Trans>Privacy policy</Trans>
      </a>
    </ConfirmDialog>
  );
}
