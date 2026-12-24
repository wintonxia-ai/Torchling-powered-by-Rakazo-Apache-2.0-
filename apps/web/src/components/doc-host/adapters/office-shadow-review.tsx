import { Button } from "@rakazo/ui-web";
import { useMemo, useState } from "react";

export type ShadowReviewProps = {
  parentLabel: string;
  candidateLabel: string;
  parentText: string;
  candidateText: string;
  expired: boolean;
  closed: boolean;
  onRedo: () => void;
  onConfirm: () => void;
};

export default function OfficeShadowReview({
  parentLabel,
  candidateLabel,
  parentText,
  candidateText,
  expired,
  closed,
  onRedo,
  onConfirm,
}: ShadowReviewProps) {
  const [ack, setAck] = useState(false);
  const changed = useMemo(() => parentText !== candidateText, [parentText, candidateText]);
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3 p-4" aria-label="AI 审阅分支">
      <h2 className="text-body-sm font-medium">审阅 AI 建议</h2>
      {expired ? (
        <p role="status" className="text-body-sm text-muted-foreground">
          父快照内容已变化，请重新比较并重做建议后再确认。
        </p>
      ) : (
        <p className="text-body-sm text-muted-foreground">
          仅人工确认后可合入。关房且正文仍与父快照一致时才会提交新版本。
        </p>
      )}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-2">
        <article className="overflow-auto rounded-md border p-3">
          <h3 className="mb-2 text-label">{parentLabel}</h3>
          <pre className="whitespace-pre-wrap text-body-sm">{parentText}</pre>
        </article>
        <article className="overflow-auto rounded-md border p-3">
          <h3 className="mb-2 text-label">{candidateLabel}</h3>
          <pre className="whitespace-pre-wrap text-body-sm">{candidateText}</pre>
        </article>
      </div>
      <label className="flex items-center gap-2 text-body-sm">
        <input
          type="checkbox"
          checked={ack}
          disabled={expired || !closed}
          onChange={(event) => setAck(event.target.checked)}
        />
        我已人工核对差异{changed ? "（内容有变化）" : ""}
      </label>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={onRedo}>
          返回文档
        </Button>
        <Button size="sm" disabled={expired || !closed || !ack} onClick={onConfirm}>
          确认合入
        </Button>
      </div>
    </section>
  );
}
