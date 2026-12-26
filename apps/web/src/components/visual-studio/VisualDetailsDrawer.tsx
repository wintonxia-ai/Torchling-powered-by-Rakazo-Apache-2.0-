import type { VisualRoundSummary } from "@rakazo/contracts/visual-studio";
import { Button } from "@rakazo/ui-web";
import { useState } from "react";

export type VisualDetailsDrawerProps = {
  roundNo: number;
  details?: VisualRoundSummary["details"];
};

export function VisualDetailsDrawer({ roundNo, details }: VisualDetailsDrawerProps) {
  const [open, setOpen] = useState(false);
  return (
    <footer
      className="rounded-lg border border-border bg-card px-3 py-2"
      data-testid="visual-details-drawer"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-muted px-2 py-0.5 text-label text-foreground">{`预览稿 v${roundNo}`}</span>
        <span className="rounded-full bg-muted px-2 py-0.5 text-label text-muted-foreground">
          确认后生成高清终版
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="visual-details-toggle"
          onClick={() => setOpen((value) => !value)}
        >
          查看详情
        </Button>
      </div>
      {open ? (
        <dl className="mt-2 grid gap-1 text-body-sm" data-testid="visual-details-body">
          <div className="flex gap-2">
            <dt className="text-muted-foreground">生成引擎</dt>
            <dd className="text-foreground">{details?.engineLabel ?? "企业视觉生成服务"}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">隐私保护</dt>
            <dd className="text-foreground">{details?.privacyLabel ?? "预览稿仅供本会话查看"}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">本轮修改依据</dt>
            <dd className="text-foreground">{details?.changeSummary ?? "按本轮对话与标注生成"}</dd>
          </div>
        </dl>
      ) : null}
    </footer>
  );
}
