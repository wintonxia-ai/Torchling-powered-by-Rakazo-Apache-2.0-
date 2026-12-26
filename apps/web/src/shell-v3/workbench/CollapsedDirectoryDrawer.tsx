import { Badge, Button, Sheet, SheetContent, SheetTitle } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useColumns } from "./columns";

export type CollapsedDirectoryDrawerProps = {
  unreadCount?: number;
  overlayOpen: boolean;
  onOverlayOpenChange: (open: boolean) => void;
  directory?: ReactNode;
  returnBannerVisible?: boolean;
  onReturnToCompanion?: () => void;
};

export function CollapsedDirectoryDrawer({
  unreadCount = 0,
  overlayOpen,
  onOverlayOpenChange,
  directory,
  returnBannerVisible = false,
  onReturnToCompanion,
}: CollapsedDirectoryDrawerProps) {
  const layout = useColumns();
  const leftCollapsed = Boolean(layout?.leftCollapsed);
  const viewport = typeof window === "undefined" ? 0 : window.innerWidth;
  const showFocusToggle = Boolean(layout && viewport >= 1920 && layout.rightMode === "companion");
  const showExpand = leftCollapsed && viewport >= 1280 && viewport < 1920;
  const unreadLabel = unreadCount > 99 ? "99+" : String(unreadCount);

  return (
    <>
      {returnBannerVisible ? (
        <div
          role="status"
          data-testid="companion-return-banner"
          className="flex items-center justify-between gap-2 border-b border-border bg-muted px-3 py-1.5 text-body-sm text-foreground"
        >
          <span>返回视觉工作台（草稿已暂存）</span>
          {onReturnToCompanion ? (
            <Button type="button" size="xs" variant="outline" onClick={onReturnToCompanion}>
              返回视觉工作台
            </Button>
          ) : null}
        </div>
      ) : null}
      {showExpand ? (
        <div className="absolute start-2 top-2 z-40">
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="companion-expand-directory"
            onClick={() => onOverlayOpenChange(true)}
          >
            展开会话
            {unreadCount > 0 ? (
              <Badge variant="destructive" data-testid="companion-unread-badge">
                {unreadLabel}
              </Badge>
            ) : null}
          </Button>
        </div>
      ) : null}
      {showFocusToggle ? (
        <div className="absolute start-2 top-2 z-30">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="companion-focus-canvas"
            onClick={() => layout?.setLeftCollapsed(!leftCollapsed)}
          >
            {leftCollapsed ? "显示会话目录" : "专注宽画布"}
          </Button>
        </div>
      ) : null}
      <Sheet open={overlayOpen && showExpand} onOpenChange={onOverlayOpenChange}>
        <SheetContent
          side="left"
          data-testid="companion-directory-overlay"
          className="gap-0 p-0 data-[side=left]:w-[min(calc(100%-48px),20rem)]"
        >
          <SheetTitle className="sr-only">会话目录</SheetTitle>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{directory}</div>
        </SheetContent>
      </Sheet>
    </>
  );
}
