import { Button } from "@rakazo/ui-web";
import { useMutation } from "@tanstack/react-query";
import { Notice } from "../../../components/Notice";
import { api } from "../../torchling/permissions/client";

type Card = {
  goal: string;
  duration: string;
  steps: string[];
  tools: string[];
  resources: string[];
  risks: string[];
  acceptance: string[];
  editable: string[];
};
export type Proposal = { card: Card } & (
  | { readOnly: true }
  | { readOnly?: false; planId: string; digest: string; revision: number }
);
export function PlanCard({
  value,
  base,
  spaceId,
  threadId,
  execute,
  close,
  edit,
}: {
  value: Proposal;
  base: string;
  spaceId: string;
  threadId: string;
  execute?: (text: string, nonce: string) => Promise<boolean>;
  close: () => void;
  edit: () => void;
}) {
  const approve = useMutation({
    mutationFn: async () => {
      if (value.readOnly || !execute) return;
      const { prompt, executionId } = await api<{ prompt: string; executionId: string }>(
        `${base}/plans/${value.planId}/approve`,
        { threadId, revision: value.revision, digest: value.digest },
        "POST",
        undefined,
        spaceId,
      );
      if (!(await execute(prompt, executionId)))
        throw Error("计划已批准，执行消息未确认。可重试同一计划。");
      close();
    },
  });
  const card = value.card;
  return (
    <section
      aria-label="任务计划"
      className="max-h-[50dvh] min-w-0 space-y-3 overflow-y-auto break-words rounded-2xl border bg-card p-4 text-body-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{card.goal}</strong>
        <span className="text-muted-foreground">预计 {card.duration}</span>
      </div>
      {(
        [
          ["步骤", card.steps],
          ["工具", card.tools],
          ["资源", card.resources],
          ["风险", card.risks],
          ["验收", card.acceptance],
          ["可修改", card.editable],
        ] as const
      ).map(([label, items]) => (
        <div key={label}>
          <strong>{label}</strong>
          <ol className="list-inside list-decimal">
            {items.map((line, i) => (
              <li key={String(i) + line}>{line}</li>
            ))}
          </ol>
        </div>
      ))}
      <p className="text-muted-foreground">
        {value.readOnly
          ? "仅生成方案，不能执行写操作"
          : "批准后发送执行请求，写操作仍需按工作单审批。"}
      </p>
      {approve.error && <Notice tone="error">{approve.error.message}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={approve.isPending}
          onClick={close}
        >
          关闭
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={approve.isPending}
          onClick={edit}
        >
          修改目标
        </Button>
        {!value.readOnly && execute && (
          <Button
            type="button"
            size="sm"
            disabled={approve.isPending}
            onClick={() => approve.mutate()}
          >
            批准按此计划执行
          </Button>
        )}
      </div>
    </section>
  );
}
