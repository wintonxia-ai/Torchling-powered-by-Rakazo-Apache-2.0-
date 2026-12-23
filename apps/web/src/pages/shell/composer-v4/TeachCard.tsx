import type { SkillPlaybook } from "@rakazo/contracts";
import { Button, Input, Textarea } from "@rakazo/ui-web";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { rpcForSpace } from "../../../lib/query/rpc";
import { api } from "../../torchling/permissions/client";
export type Draft = {
  draftId: string;
  revision: number;
  recording?: boolean;
  draft: { name: string; playbook: SkillPlaybook };
};
type Preview = {
  digest: string;
  revision: number;
  result: { output: string; boundaries: string; failure: string };
};
const labels = {
  whenToUse: "何时使用",
  inputs: "所需输入",
  steps: "操作步骤，每行一步",
  howToCheck: "如何检查",
  whatToReturn: "交付内容",
  approvalBoundaries: "审批边界",
  failureHandling: "失败处理",
};
export function TeachCard({
  base,
  value,
  spaceId,
  threadId,
  close,
  saved,
}: {
  base: string;
  value: Draft;
  spaceId: string;
  threadId: string;
  close: () => void;
  saved: (msg: string) => void;
}) {
  const [draft, set] = useState(value.draft);
  const [sample, example] = useState("");
  const [revision, update] = useState(value.revision);
  const [preview, show] = useState<Preview>();
  const cache = useQueryClient();
  const {
    mutate,
    isPending: busy,
    error,
  } = useMutation({
    mutationFn: async () => {
      if (value.recording) {
        const rpc = rpcForSpace(spaceId);
        await rpc.skills.updateDraft({ skillId: value.draftId, ...draft });
        await rpc.skills.save({ skillId: value.draftId, name: draft.name });
      } else if (!preview) {
        const result = await api<Preview>(
          `${base}/teach-task`,
          {
            action: "preview",
            captureSource: "chat_teach",
            draftId: value.draftId,
            threadId,
            revision,
            draft,
            sample,
          },
          "POST",
          undefined,
          spaceId,
        );
        update(result.revision);
        show(result);
        return;
      } else
        await api(
          `${base}/teach-task/${value.draftId}/confirm`,
          { threadId, digest: preview.digest, revision },
          "POST",
          undefined,
          spaceId,
        );
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["composer-v4"] }),
        cache.invalidateQueries({ queryKey: ["torchling", "bot-skills"] }),
        cache.invalidateQueries({ predicate: (q) => q.queryKey.includes("skills") }),
      ]);
      saved(`已保存到个人技能库 · ${draft.name}`);
    },
  });
  return (
    <section
      className="max-h-[55dvh] space-y-3 overflow-y-auto rounded-2xl border bg-card p-4 text-body-sm"
      aria-label="技能提炼确认卡"
    >
      <strong>个人技能草案</strong>
      <label htmlFor={`${value.draftId}-name`} className="grid gap-1">
        技能名
        <Input
          id={`${value.draftId}-name`}
          disabled={busy}
          maxLength={80}
          value={draft.name}
          onChange={(e) => {
            set({ ...draft, name: e.target.value });
            show(undefined);
          }}
        />
      </label>
      {(Object.keys(labels) as (keyof SkillPlaybook)[]).map((key) => {
        const field = draft.playbook[key];
        return (
          <label htmlFor={value.draftId + key} key={key} className="grid gap-1">
            {labels[key]}
            <Textarea
              id={value.draftId + key}
              rows={key === "steps" ? 4 : 2}
              disabled={busy}
              value={Array.isArray(field) ? field.join("\n") : field}
              onChange={(e) => {
                show(undefined);
                set({
                  ...draft,
                  playbook: {
                    ...draft.playbook,
                    [key]: Array.isArray(field) ? e.target.value.split("\n") : e.target.value,
                  },
                });
              }}
            />
          </label>
        );
      })}
      {!value.recording && (
        <label htmlFor={`${value.draftId}-sample`} className="grid gap-1">
          只读试跑样例
          <Textarea
            id={`${value.draftId}-sample`}
            rows={2}
            maxLength={4000}
            value={sample}
            disabled={busy}
            onChange={(e) => {
              example(e.target.value);
              show(undefined);
            }}
          />
        </label>
      )}
      {preview && (
        <div role="status" className="space-y-1 break-words rounded-xl bg-muted p-3">
          <strong>模拟预览，未执行操作</strong>
          <p>输入　{sample}</p>
          <p>预期输出　{preview.result.output}</p>
          <p>审批边界　{preview.result.boundaries}</p>
          <p>失败处理　{preview.result.failure}</p>
        </div>
      )}
      {error && <Notice tone="error">{error.message}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" disabled={busy} onClick={close}>
          取消
        </Button>
        <Button
          type="button"
          disabled={
            busy ||
            !draft.name.trim() ||
            !Object.values(draft.playbook).every((x) =>
              Array.isArray(x) ? x.length && x.every((v) => v.trim()) : x.trim(),
            ) ||
            (!value.recording && !sample.trim())
          }
          onClick={() => mutate()}
        >
          {busy ? "处理中…" : preview || value.recording ? "确认保存为个人技能" : "只读试跑"}
        </Button>
      </div>
    </section>
  );
}
