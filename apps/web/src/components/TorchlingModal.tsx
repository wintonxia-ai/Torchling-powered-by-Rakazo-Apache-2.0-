import { Button, Dialog, DialogContent, DialogTitle } from "@rakazo/ui-web";
import { X } from "lucide-react";
import type { ComponentProps, KeyboardEventHandler, ReactNode, RefObject } from "react";
import { useState } from "react";

const widths = {
  sm: 460,
  md: 660,
  lg: 960,
  xl: "min(90vw, 1280px)",
  wide: "94vw",
  desktop: "min(92vw, 1600px)",
};
export type TorchlingModalProps = {
  open?: boolean;
  urgent?: boolean;
  initialFocus?: ComponentProps<typeof DialogContent>["initialFocus"];
  panelRef?: RefObject<HTMLDivElement | null>;
  testId?: string;
  headerTestId?: string;
  headerStatus?: ReactNode;
  onKeyDown?: KeyboardEventHandler<HTMLElement>;
  closeRef?: RefObject<HTMLButtonElement | null>;
  returnFocus?: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  title: ReactNode;
  icon?: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  size?: keyof typeof widths;
  children: ReactNode;
  hint?: ReactNode;
  footer?: ReactNode;
  closeOnBackdrop?: boolean;
  closeOnImageClick?: boolean;
  closeLabel?: string;
  busy?: boolean;
  fullScreen?: boolean;
  layout?: "form" | "reader" | "settings";
};

// DialogContent supplies Base UI's body portal, modal scroll lock, focus trap and restoration.
export function TorchlingModal({
  open = true,
  urgent = false,
  initialFocus,
  panelRef,
  testId,
  headerTestId,
  headerStatus,
  onKeyDown,
  closeRef,
  returnFocus,
  onClose,
  title,
  icon,
  subtitle,
  badge,
  actions,
  size = "md",
  children,
  hint,
  footer,
  closeOnBackdrop = true,
  closeOnImageClick = false,
  closeLabel = "关闭",
  busy = false,
  fullScreen = false,
  layout = "form",
}: TorchlingModalProps) {
  return (
    <Dialog
      open={open}
      modal
      onOpenChange={(next, details) => {
        if (next) return;
        if (busy || (!closeOnBackdrop && details.reason === "outside-press")) {
          details.cancel();
          return;
        }
        onClose();
      }}
    >
      <DialogContent
        data-torchling-modal={size}
        data-full-screen={fullScreen}
        aria-modal="true"
        initialFocus={initialFocus ?? closeRef}
        ref={panelRef}
        data-testid={testId}
        finalFocus={returnFocus}
        onKeyDown={onKeyDown}
        role={urgent ? "alertdialog" : "dialog"}
        onClick={
          closeOnImageClick
            ? (event) => {
                if (!busy && !(event.target as Element).closest("button,header")) onClose();
              }
            : undefined
        }
        showCloseButton={false}
        overlayClassName="backdrop-blur-sm"
        size="md"
        className={`flex flex-col gap-0 overflow-hidden bg-dialog p-0 ${fullScreen ? "rounded-none border-0" : ""}`}
        style={{
          width: fullScreen ? "100vw" : widths[size],
          maxWidth: fullScreen
            ? "100vw"
            : size === "desktop"
              ? "calc(100vw - 1.5rem)"
              : "calc(100vw - 2rem)",
          maxHeight: fullScreen
            ? "100dvh"
            : size === "desktop"
              ? "calc(100dvh - 1.5rem)"
              : "calc(100dvh - 2rem)",
          height: fullScreen
            ? "100dvh"
            : size === "desktop"
              ? "88vh"
              : size === "wide"
                ? "92dvh"
                : layout === "form"
                  ? undefined
                  : "min(840px, 88dvh)",
        }}
      >
        <header
          data-testid={headerTestId}
          className={`flex shrink-0 items-center gap-3 ${size === "desktop" || fullScreen ? "border-b px-4 py-2.5" : "px-5 pt-5 pb-3"} ${headerStatus ? "flex-wrap" : ""}`}
        >
          {icon && <span className="shrink-0 text-muted-foreground [&_svg]:size-5">{icon}</span>}
          <div className="min-w-0 flex-1">
            <DialogTitle className="flex min-w-0 items-center gap-2 pe-0 text-heading3 font-semibold">
              <span className="min-w-0 truncate">{title}</span>
              {badge}
            </DialogTitle>
            {subtitle && (
              <p className="mt-0.5 truncate text-body-sm text-muted-foreground">{subtitle}</p>
            )}
          </div>
          {headerStatus}
          {actions && (
            <div className="flex max-w-[65%] flex-wrap items-center justify-end gap-1">
              {actions}
            </div>
          )}
          <Button
            aria-label={closeLabel}
            ref={closeRef}
            type="button"
            size="icon"
            variant="ghost"
            disabled={busy}
            onClick={onClose}
            className="shrink-0 rounded-full hover:bg-accent"
          >
            <X />
            <span className="sr-only">{closeLabel}</span>
          </Button>
        </header>
        <div
          data-modal-body=""
          className={
            layout === "form"
              ? "rk-scroll flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain p-5"
              : layout === "settings"
                ? "flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row"
                : "relative flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto"
          }
        >
          {children}
        </div>
        {(hint || footer) && (
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 px-5 pt-3 pb-5">
            {hint && <div className="me-auto text-body-sm text-muted-foreground">{hint}</div>}
            {footer}
          </footer>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function useTorchlingConfirm() {
  const [decision, setDecision] = useState<{ message: string; accept: () => void }>();
  function confirmAction(message: string, accept: () => void, required = true) {
    if (required) setDecision({ message, accept });
    else accept();
  }
  const dismiss = () => setDecision(undefined);
  const confirmationModal = decision ? (
    <TorchlingModal
      size="sm"
      title="确认操作"
      onClose={dismiss}
      footer={
        <>
          <Button variant="outline" onClick={dismiss}>
            取消
          </Button>
          <Button
            onClick={() => {
              dismiss();
              decision.accept();
            }}
          >
            确认
          </Button>
        </>
      }
    >
      <p className="break-words">{decision.message}</p>
    </TorchlingModal>
  ) : null;
  return { confirmAction, confirmationModal };
}
