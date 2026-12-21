import { Button, Input, Textarea } from "@rakazo/ui-web";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BookOpenCheck, X } from "lucide-react";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { api } from "../../torchling/permissions/client";
export type Draft = {
  draftId: string;
  canEdit: boolean;
  draft: {
    name: string;
    slug: string;
    steps: string[];
    tools: string[];
    triggerWhen: string;
    acceptanceCriteria: string[];
  };
};
export function TeachCard({
  base,
  value,
  close,
  saved,
}: {
  base: string;
  value: Draft;
  close: () => void;
  saved: (s: string) => void;
}) {
  const { draft, canEdit } = value;
  const [name, setName] = useState(draft.name);
  const [body, setBody] = useState(draft.steps.join("\n"));
  const cache = useQueryClient();
  const steps = body
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
  const {
    mutate: confirm,
    isPending: busy,
    error,
  } = useMutation({
    mutationFn: async () => {
      await api(base + "/teach-task/" + value.draftId + "/confirm", { name, steps });
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["composer-v4"] }),
        cache.invalidateQueries({ queryKey: ["torchling", "bot-skills"] }),
      ]);
      saved("已学会「" + name + "」，输入 / 即可调用");
    },
  });
  return (
    <section
      className="max-h-[57dvh] space-y-3 overflow-y-auto rounded-2xl border bg-card p-4 text-body-sm shadow-md"
      aria-label="技能提炼确认卡"
    >
      <div className="flex items-center gap-2">
        <BookOpenCheck size={18} className="text-tone-jade" />
        <strong className="flex-1">任务示教 → 技能提炼确认卡</strong>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭草案" onClick={close}>
          <X size={15} />
        </Button>
      </div>
      <Input
        aria-label="技能名"
        value={name}
        disabled={!canEdit || busy}
        maxLength={100}
        onChange={(e) => setName(e.target.value)}
      />
      <p>触发条件为{draft.triggerWhen}</p>
      <Textarea
        rows={6}
        aria-label="技能步骤，每行一步"
        disabled={!canEdit || busy}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <p className="text-muted-foreground">每行一步，依赖工具 {draft.tools.join("、") || "无"}</p>
      <strong>验收检查点</strong>
      <ul className="list-inside list-disc">
        {draft.acceptanceCriteria.map((v) => (
          <li key={v}>{v}</li>
        ))}
      </ul>
      {error && <Notice tone="error">{error.message}</Notice>}
      {canEdit ? (
        <Button
          type="button"
          className="w-full"
          disabled={busy || !name.trim() || !steps.length}
          onClick={() => void confirm()}
        >
          {busy ? "正在保存…" : "确认学会并保存为技能"}
        </Button>
      ) : (
        <p>只有该 Bot 的管理者能保存技能。</p>
      )}
    </section>
  );
}
