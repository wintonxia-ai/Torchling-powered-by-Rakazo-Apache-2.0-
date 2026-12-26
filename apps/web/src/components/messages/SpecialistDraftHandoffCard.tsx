import { Button, SectionHeading } from "@rakazo/ui-web";
import { createContext, useContext, useState } from "react";
import { BuiCard } from "../ai/primitives";
import type { SpecialistDraftHandoff } from "./specialist-draft-detector";
import {
  composeSpecialistHandoffDraft,
  SPECIALIST_DRAFT_KIND_LABEL,
} from "./specialist-draft-detector";

export type SpecialistDraftHandoffHost = {
  personalMainBotId?: string;
  currentBotId?: string;
  onHandoffToMainBot?: (draftText: string) => void;
};

export const SpecialistDraftHandoffHostContext = createContext<SpecialistDraftHandoffHost | null>(
  null,
);

const PREFILL_HINT = "转交后仅预填至主助手输入框，请核对内容再发送。";
const CLEAN_TOPIC_HINT =
  "转交后仅预填至主助手输入框，请核对内容再发送；若本草案引用了外部邮件或网页，建议在主助手点击『新开干净会话』后再核对确认。";

export function SpecialistDraftHandoffCard({ payload }: { payload: SpecialistDraftHandoff }) {
  const host = useContext(SpecialistDraftHandoffHostContext);
  const [copied, setCopied] = useState(false);
  const draftText = composeSpecialistHandoffDraft(payload);
  const canHandoff = Boolean(
    host?.personalMainBotId &&
      host.onHandoffToMainBot &&
      host.currentBotId !== host.personalMainBotId,
  );

  const copyDraft = async () => {
    try {
      await navigator.clipboard.writeText(draftText);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <BuiCard
      data-testid="specialist-draft-handoff-card"
      className="mt-2 w-full min-w-0 max-w-xl overflow-hidden border border-border px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          data-testid="specialist-draft-kind"
          className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-caption font-medium text-secondary-foreground"
        >
          {SPECIALIST_DRAFT_KIND_LABEL[payload.kind]}
        </span>
        <span data-testid="specialist-draft-pending" className="text-caption text-muted-foreground">
          待主助手确认
        </span>
      </div>
      <SectionHeading variant="heading" className="mt-2" data-testid="specialist-draft-title">
        {payload.title}
      </SectionHeading>
      <p
        data-testid="specialist-draft-summary"
        className="mt-1 whitespace-pre-wrap wrap-anywhere text-body-sm text-muted-foreground"
      >
        {payload.summary}
      </p>
      {payload.missingChecks.length > 0 ? (
        <ul
          data-testid="specialist-draft-checks"
          className="mt-2 list-disc space-y-1 ps-5 text-body-sm text-foreground"
        >
          {payload.missingChecks.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : null}
      <p
        data-testid={
          payload.suggestCleanTopic
            ? "specialist-draft-clean-topic"
            : "specialist-draft-prefill-hint"
        }
        className="mt-2 text-caption text-muted-foreground"
      >
        {payload.suggestCleanTopic ? CLEAN_TOPIC_HINT : PREFILL_HINT}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {canHandoff ? (
          <Button
            type="button"
            size="sm"
            data-testid="specialist-draft-handoff"
            onClick={() => host?.onHandoffToMainBot?.(draftText)}
          >
            转交主助手确认
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="specialist-draft-copy"
            onClick={() => {
              void copyDraft();
            }}
          >
            {copied ? "已复制草案文本" : "复制草案文本"}
          </Button>
        )}
      </div>
    </BuiCard>
  );
}
