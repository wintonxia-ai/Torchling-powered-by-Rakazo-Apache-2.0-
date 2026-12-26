import { ensureAiDataConsent } from "@rakazo/core";
import { Button, toast } from "@rakazo/ui-web";
import { useState } from "react";
import { Notice } from "../../../../components/Notice";
import { promptDataConsent } from "../../../../lib/calls/voice-consent";
import { useSave } from "../../../../lib/query/query";
import type { ReplyTarget } from "../MessageTools";
import type { Turn } from "./history";
import { ChatRequestError, ConsentCancelled, consentStatus, request, threadUrl } from "./history";

type Input = { nonce: string; text: string; regenerate?: string };
export type Receipt = { uid: string; bot: string; conversationId: string; turn: Turn };

export function usePrivateSend({
  url,
  threadId,
  projectId,
  signal,
  reply,
  onSaved,
  onFailed,
}: {
  url: string;
  threadId?: string;
  projectId?: string;
  signal: AbortSignal;
  reply?: ReplyTarget;
  onSaved: (receipt: Receipt, input: Input) => void;
  onFailed: (error: Error) => void;
}) {
  const [consentNotice, setConsentNotice] = useState("");
  const send = useSave<Input, Receipt>({
    save: async (input) => {
      setConsentNotice("");
      await ensureAiDataConsent({
        uses: ["model"],
        status: () => consentStatus(url, signal, projectId),
        prompt: async (recipient, privacyUrl) => {
          signal.throwIfAborted();
          if (!(await promptDataConsent(recipient, privacyUrl, signal, true)))
            throw new ConsentCancelled();
          return true;
        },
        allow: (value) => request(`${url}/consent`, value, signal, "auxiliary", projectId),
      });
      signal.throwIfAborted();
      return request<Receipt>(
        threadUrl(url, threadId),
        {
          ...input,
          reply:
            reply && !input.regenerate
              ? { id: reply.id, answer: Boolean(reply.answer) }
              : undefined,
        },
        signal,
        "chat",
        projectId,
      );
    },
    onSaved,
    onFailed(error) {
      if (signal.aborted || error.cause instanceof ConsentCancelled) return;
      if (
        error.cause instanceof ChatRequestError &&
        error.cause.consentRead &&
        error.cause.status === 503
      ) {
        const message = "暂时无法核验授权，消息未发送。请重新点击发送或重新生成。";
        setConsentNotice(message);
        toast.error(message);
        return;
      }
      onFailed(error);
    },
  });
  const notice = consentNotice && (
    <Notice tone="error" className="w-full">
      {consentNotice}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label="关闭授权提示"
        onClick={() => setConsentNotice("")}
      >
        关闭
      </Button>
    </Notice>
  );
  return { ...send, notice };
}
