import { Button } from "@rakazo/ui-web";
import { Download } from "lucide-react";

export function DownloadStatus({
  testId,
  text,
  retry,
  busy,
  className,
}: {
  testId: string;
  text?: string;
  retry?: () => void;
  busy: boolean;
  className: string;
}) {
  return (
    <div
      data-testid={testId}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={`min-w-0 max-w-full empty:hidden ${className}`}
    >
      {text && (
        <div className="flex w-fit max-w-full flex-wrap items-center gap-2 rounded-lg bg-foreground px-3 py-2 text-body-sm font-medium text-background">
          <Download className="size-4 shrink-0" aria-hidden />
          <span>{text}</span>
          {retry && (
            <span className="rounded-lg bg-card text-foreground">
              <Button size="sm" variant="outline" onClick={retry} disabled={busy}>
                重试下载
              </Button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
