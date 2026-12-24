import type { IndustryId } from "@rakazo/contracts/stage-a";
import { industryChoices, industryId } from "@rakazo/contracts/stage-a";
import { Button, Card, SectionHeading } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { orgRequest } from "./studio";

type Status = { profile: { industry: IndustryId; revision: number } | null };
export function IndustryOptions({
  choose,
  busy,
}: {
  choose: (key: IndustryId) => void;
  busy: boolean;
}) {
  const [active, select] = useState<IndustryId>("office");
  return (
    <Card className="m-3 gap-3 p-4">
      <SectionHeading variant="title">选择企业工作场景</SectionHeading>
      <div className="flex flex-wrap gap-2">
        {industryId.options.map((k) => (
          <Button
            key={k}
            variant={active === k ? "secondary" : "outline"}
            disabled={busy}
            aria-pressed={active === k}
            onClick={() => select(k)}
          >
            {active === k && <span aria-hidden="true">✓</span>}
            {industryChoices[k].title}
          </Button>
        ))}
      </div>
      <p className="text-body-sm" aria-live="polite">
        推荐 {industryChoices[active].recommendation}
      </p>
      <p className="text-caption text-muted-foreground">
        首次设置会为尚无规范的企业启用通用底线。不会授予终端写入权限。
      </p>
      <div className="flex gap-2">
        <Button disabled={busy} onClick={() => choose(active)}>
          保存选择
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => choose("office")}>
          跳过，使用通用办公
        </Button>
      </div>
    </Card>
  );
}
export function IndustryChoice({ space, uid }: { space: string; uid: string }) {
  const key = ["industry-profile", uid, space];
  const client = useQueryClient();
  const read = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => orgRequest<Status>("industry-profile", space, undefined, signal),
    retry: false,
  });
  const save = useMutation({
    mutationFn: (industry: IndustryId) =>
      orgRequest<Status>("industry-profile", space, { industry }),
    onSuccess: async (value) => {
      client.setQueryData(key, value);
      await Promise.all(
        ["enterprise-standards", "org-studio"].map((prefix) =>
          client.invalidateQueries({ queryKey: [prefix, uid] }),
        ),
      );
    },
  });
  if (!read.data)
    return read.isError ? <Notice tone="warning">行业设置暂不可用，请稍后重试。</Notice> : null;
  if (read.data.profile)
    return (
      <details className="mx-5 my-2 text-body-sm text-muted-foreground">
        <summary>{industryChoices[read.data.profile.industry].title} · 推荐配置</summary>
        {industryChoices[read.data.profile.industry].recommendation}
      </details>
    );
  return (
    <>
      {save.isError && <Notice tone="error">{save.error.message}</Notice>}
      <IndustryOptions choose={(k) => save.mutate(k)} busy={save.isPending} />
    </>
  );
}
