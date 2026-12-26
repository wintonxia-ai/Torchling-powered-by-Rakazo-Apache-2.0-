import type { TorchSkillDetail } from "@rakazo/contracts";
import { Badge, Button, Spinner, toast } from "@rakazo/ui-web";
import { Copy } from "lucide-react";
import type { SkillCenterItem } from "./skill-center-model";
import {
  policyBadgeVariant,
  skillBoundaryText,
  skillExamplePhrase,
  skillMountedScope,
  skillPrimaryAction,
  skillSeatSteps,
  skillTagIcon,
} from "./skill-center-model";

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("已复制示例话术");
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "复制示例话术失败，请重试");
  }
}

export function SkillCenterInspector({
  item,
  detail,
  detailLoading,
  detailError,
  onPrimary,
  onRetry,
}: {
  item: SkillCenterItem | null;
  detail?: TorchSkillDetail | null;
  detailLoading: boolean;
  detailError: Error | null;
  onPrimary: () => void;
  onRetry: () => void;
}) {
  if (!item)
    return (
      <div className="grid min-h-0 flex-1 place-items-center p-6 text-body-sm text-muted-foreground">
        从左侧选择一项技能，查看它能办成什么。
      </div>
    );
  const Icon = skillTagIcon(item.meta.tag);
  const action = skillPrimaryAction(item, detail);
  const example = skillExamplePhrase(item, detail);
  const seats = skillSeatSteps(item);
  const inputs =
    detail?.item?.manifest.execution.inputs.required.join("、") || "按技能说明准备材料";
  const outputs = detail?.item?.manifest.execution.outputs.join("、") || item.description;
  const manuscript =
    detail?.item?.files["SKILL.md"] ?? detail?.item?.files["skill.md"] ?? item.agent?.content ?? "";
  return (
    <div
      className="skill-center-scroll min-h-0 flex-1 overflow-y-auto p-4"
      data-testid="skill-center-inspector"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-foreground">
            <Icon className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-heading3 font-medium">{item.name}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-caption text-muted-foreground">
              <Badge variant={policyBadgeVariant(item.meta.mountPolicy)}>
                {item.meta.mountPolicyBadge}
              </Badge>
              <span>{item.meta.badge}</span>
              <span>{item.meta.tagLabel}</span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="default" onClick={onPrimary}>
            {action.label}
          </Button>
          <Button type="button" variant="outline" onClick={() => void copyText(example)}>
            <Copy />
            复制示例话术
          </Button>
        </div>
      </div>
      {detailLoading && item.catalog ? <Spinner /> : null}
      {detailError && (
        <p className="mt-3 text-body-sm text-destructive" role="alert">
          {detailError.message}
          <Button className="ms-2" size="sm" variant="outline" onClick={onRetry}>
            重试
          </Button>
        </p>
      )}
      <section className="mt-4 grid gap-3 md:grid-cols-2">
        <article className="rounded-xl border bg-card p-3">
          <h3 className="text-body-sm font-medium">输入</h3>
          <p className="mt-1 text-body-sm text-muted-foreground">{inputs}</p>
        </article>
        <article className="rounded-xl border bg-card p-3">
          <h3 className="text-body-sm font-medium">交付物</h3>
          <p className="mt-1 text-body-sm text-muted-foreground">{outputs}</p>
        </article>
      </section>
      {seats.length > 0 && (
        <section className="mt-4 rounded-xl border bg-card p-3">
          <h3 className="text-body-sm font-medium">多岗协作分工图</h3>
          <ol className="mt-2 space-y-2">
            {seats.map((seat, index) => (
              <li key={seat} className="flex items-start gap-2 text-body-sm">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-caption">
                  {index + 1}
                </span>
                <span>
                  {seat}
                  {index < seats.length - 1 ? " 完成后交给下一席" : " 负责收口验收"}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
      <section className="mt-4 rounded-xl border bg-card p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-body-sm font-medium">一句话开箱呼唤示例</h3>
          <Button type="button" size="sm" variant="ghost" onClick={() => void copyText(example)}>
            一键复制
          </Button>
        </div>
        <p className="mt-1 text-body-sm text-muted-foreground">{example}</p>
      </section>
      <section className="mt-4 rounded-xl border bg-card p-3">
        <h3 className="text-body-sm font-medium">边界与安全红线</h3>
        <p className="mt-1 text-body-sm text-muted-foreground">{skillBoundaryText(item)}</p>
      </section>
      <section className="mt-4 rounded-xl border bg-card p-3">
        <h3 className="text-body-sm font-medium">当前已装配范围</h3>
        <p className="mt-1 text-body-sm text-muted-foreground">{skillMountedScope(item, detail)}</p>
      </section>
      <details className="mt-4 rounded-xl border bg-card p-3">
        <summary className="cursor-pointer text-body-sm font-medium">
          展开技术标识与技能指令底稿
        </summary>
        <p className="mt-2 break-all text-caption text-muted-foreground">{item.slug ?? item.id}</p>
        <p className="mt-1 text-caption text-muted-foreground">
          版本 {item.version ?? detail?.item.version ?? "随目录发布"}
        </p>
        {manuscript ? (
          <pre className="mt-2 whitespace-pre-wrap break-words text-caption leading-relaxed">
            {manuscript}
          </pre>
        ) : (
          <p className="mt-2 text-caption text-muted-foreground">{item.description}</p>
        )}
      </details>
    </div>
  );
}
