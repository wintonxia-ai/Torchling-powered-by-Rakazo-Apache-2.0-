import type { CanvasHandoffBlock } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { ExternalLink, Layers } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useWorkbenchDocPane } from "../../shell-v3/workbench/doc-pane-context";
import { BuiCard } from "../ai/primitives";
import {
  CanvasScopedWindowHost,
  isSafeCanvasThumbnail,
  mergeMonotonicCanvasHandoff,
  sanitizeCanvasText,
} from "../doc-host/CanvasScopedWindowHost";

export type CanvasHandoffCardProps = {
  block: CanvasHandoffBlock;
  threadId?: string;
  canvasUrl?: string;
  exchangeCode?: string;
  exchangeCodeIssuedAtMs?: number;
  exchangeCodeTtlSec?: number;
  sessionTtlSec?: number;
};

/**
 * Domain-agnostic chat handoff card for Dual-Mode canvas resources.
 * - Zero `dangerouslySetInnerHTML`: every field is rendered via escaped React text nodes.
 * - Strict bitmap-only `thumbnailUrl` validation (rejects `.svg`/`.SVG`/`data:`/`javascript:`/`http:`).
 * - Monotonic `rev` protection: stale or duplicate revisions never overwrite newer state.
 * - Opens in right split pane at `>=1280px` via `docPane?.openCanvas(...)`, falling back to modal.
 */
export function CanvasHandoffCard({
  block,
  threadId,
  canvasUrl,
  exchangeCode,
  exchangeCodeIssuedAtMs,
  exchangeCodeTtlSec,
  sessionTtlSec,
}: CanvasHandoffCardProps) {
  const docPane = useWorkbenchDocPane();
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const [displayed, setDisplayed] = useState<CanvasHandoffBlock>(block);
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  // Enforce monotonic rev progression per bindingId.
  useEffect(() => {
    setDisplayed((prev) => {
      if (block.bindingId !== prev.bindingId) {
        setThumbnailFailed(false);
        return block;
      }
      const next = mergeMonotonicCanvasHandoff(prev, block);
      if (next.thumbnailUrl !== prev.thumbnailUrl) {
        setThumbnailFailed(false);
      }
      return next;
    });
  }, [block]);

  const title = sanitizeCanvasText(displayed.title, "画布协同任务");
  const summary = sanitizeCanvasText(displayed.summary, "暂无摘要");
  const anchorLabel = sanitizeCanvasText(displayed.anchorLabel, "当前画布视图");
  const statusBadge = sanitizeCanvasText(
    displayed.statusBadge,
    displayed.terminal ? "已收口完成" : "处理中",
  );
  const actionLabel = sanitizeCanvasText(displayed.actionLabel, "打开画布");
  const canRenderThumbnail = !thumbnailFailed && isSafeCanvasThumbnail(displayed.thumbnailUrl);

  const showProgress =
    !displayed.terminal &&
    (displayed.jobStatus === "queued" || displayed.jobStatus === "running") &&
    typeof displayed.progressPct === "number";

  const handleOpen = () => {
    if (
      docPane?.openCanvas({
        handoff: displayed,
        canvasUrl,
        exchangeCode,
        exchangeCodeIssuedAtMs,
        exchangeCodeTtlSec,
        sessionTtlSec,
        threadId,
      })
    ) {
      return;
    }
    setModalOpen(true);
  };

  return (
    <>
      <BuiCard
        data-testid="canvas-handoff-card"
        data-binding-id={displayed.bindingId}
        data-rev={displayed.rev}
        data-terminal={displayed.terminal ? "true" : "false"}
        className="w-full max-w-[460px] overflow-hidden p-4 text-start text-foreground"
      >
        <div className="flex items-start gap-3">
          <div className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
            {canRenderThumbnail ? (
              <img
                data-testid="canvas-handoff-thumbnail"
                src={displayed.thumbnailUrl}
                alt={title}
                referrerPolicy="no-referrer"
                onError={() => setThumbnailFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <Layers
                size={22}
                strokeWidth={1.8}
                aria-label="画布占位图标"
                data-testid="canvas-handoff-thumbnail-fallback"
              />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="canvas-handoff-title"
                className="truncate text-body font-semibold text-foreground"
              >
                {title}
              </span>
              <span
                data-testid="canvas-handoff-status"
                className="inline-flex shrink-0 items-center rounded-full bg-secondary px-2 py-0.5 text-caption font-medium text-secondary-foreground"
              >
                {statusBadge}
              </span>
            </div>

            <p
              data-testid="canvas-handoff-summary"
              dir="auto"
              className="mt-1 whitespace-pre-wrap wrap-anywhere text-body-sm text-muted-foreground"
            >
              {summary}
            </p>

            <div className="mt-2 flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
              <span data-testid="canvas-handoff-anchor">{anchorLabel}</span>
              <span aria-hidden="true">·</span>
              <span data-testid="canvas-handoff-rev">v{displayed.rev}</span>
              {displayed.terminal ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span data-testid="canvas-handoff-terminal">已收口</span>
                </>
              ) : null}
            </div>

            {showProgress ? (
              <div className="mt-2" data-testid="canvas-handoff-progress">
                <div className="flex items-center justify-between text-caption text-muted-foreground">
                  <span>处理进度</span>
                  <span>{Math.round(displayed.progressPct ?? 0)}%</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width]"
                    style={{
                      width: `${Math.max(0, Math.min(100, displayed.progressPct ?? 0))}%`,
                    }}
                  />
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="mt-3 flex items-center justify-end border-t border-border/60 pt-2.5">
          <Button
            ref={openButtonRef}
            type="button"
            variant="secondary"
            size="sm"
            data-testid="canvas-handoff-open"
            aria-label={actionLabel}
            onClick={handleOpen}
          >
            <ExternalLink className="size-3.5" />
            <span>{actionLabel}</span>
          </Button>
        </div>
      </BuiCard>

      {modalOpen ? (
        <CanvasScopedWindowHost
          handoff={displayed}
          surface="modal"
          canvasUrl={canvasUrl}
          exchangeCode={exchangeCode}
          exchangeCodeIssuedAtMs={exchangeCodeIssuedAtMs}
          exchangeCodeTtlSec={exchangeCodeTtlSec}
          sessionTtlSec={sessionTtlSec}
          threadId={threadId}
          onClose={() => {
            setModalOpen(false);
            openButtonRef.current?.focus();
          }}
          onHandoffUpdate={(next) =>
            setDisplayed((prev) => mergeMonotonicCanvasHandoff(prev, next))
          }
        />
      ) : null}
    </>
  );
}
