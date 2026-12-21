import type { Bot } from "@rakazo/contracts";
import { Button, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Notice } from "../../components/Notice";
import { useManagement } from "./BotSkillControlPanel";

type Release = { id: string; revision: number; name: string };
type Reference = {
  versions: Release[];
  link: { id: string | null; revision: number | null; stamp: number } | null;
};

export function workflowTarget(bot: Pick<Bot, "id" | "spaceId">, draft?: string) {
  const params = new URLSearchParams({ spaceId: bot.spaceId, "workflow-bot": bot.id });
  if (draft) params.set("workflow-draft", draft);
  return "/w/tasks/workflows?" + params;
}

export function WorkflowReference({ bot }: { bot: Bot }) {
  const { query, mutation } = useManagement<Reference>("positions/workflow", bot.spaceId, bot.id);
  const [choice, choose] = useState("");
  const versions = query.data?.versions ?? [];
  const link = query.data?.link;
  const linked = versions.find((v) => v.id === link?.id && v.revision === link.revision);
  const key = (v: Release) => v.id + "/" + v.revision;
  const selected = versions.find((v) => key(v) === choice);
  const disabled = query.isFetching || mutation.isPending || query.isError;
  function save(item?: Release) {
    mutation.mutate(
      {
        action: "set",
        botId: bot.id,
        stamp: link?.stamp ?? 0,
        draft: item?.id ?? null,
        revision: item?.revision ?? null,
      },
      { onSuccess: () => choose("") },
    );
  }
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SectionHeading className="me-auto">关联工作流</SectionHeading>
        <Button size="sm" variant="outline" render={<Link to={workflowTarget(bot)} />}>
          管理工作流
        </Button>
        <Button size="sm" render={<Link to={workflowTarget(bot, "new")} />}>
          新建工作流
        </Button>
      </div>
      {query.isError ? (
        <Notice tone="error">无法核实当前工作流关联，请刷新后重试。</Notice>
      ) : !query.data ? (
        <p>正在读取关联…</p>
      ) : (
        <>
          {linked ? (
            <div className="flex flex-wrap items-center gap-3">
              <strong>
                {linked.name}（修订 {linked.revision}）
              </strong>
              <Link className="text-link" to={workflowTarget(bot, linked.id)}>
                打开设计草稿
              </Link>
              <Button size="sm" variant="outline" disabled={disabled} onClick={() => save()}>
                解除关联
              </Button>
            </div>
          ) : (
            <p className="text-body-sm text-muted-foreground">此 Bot 尚未关联已发布版本。</p>
          )}
          {versions.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <OptionSelect
                aria-label="已发布的工作流版本"
                className="min-w-48 flex-1"
                placeholder="选择已发布版本"
                value={choice || null}
                options={versions.map((v) => ({
                  value: key(v),
                  label: v.name + "（修订 " + v.revision + "）",
                }))}
                onValueChange={choose}
              />
              <Button
                size="sm"
                disabled={disabled || !selected || selected === linked}
                onClick={() => save(selected)}
              >
                保存关联
              </Button>
            </div>
          ) : (
            <p>在本空间发布工作流后可选择版本。</p>
          )}
          <p className="text-body-sm text-muted-foreground">
            关联仅保存版本引用。发布和执行仍需在任务中按权限确认。
          </p>
        </>
      )}
      {mutation.isError && <Notice tone="error">{mutation.error.message}</Notice>}
    </section>
  );
}
