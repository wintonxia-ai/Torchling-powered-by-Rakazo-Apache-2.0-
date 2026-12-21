import { Trans } from "@lingui/react/macro";
import { Button, DialogDescription } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { TorchlingModal } from "./TorchlingModal";

/**
 * A confirmation with Cancel and one action. While `busy`, both buttons are disabled and the
 * dialog cannot be dismissed. `confirmDisabled` disables only the action.
 */
export function ConfirmDialog({
  open = true,
  onCancel,
  title,
  description,
  children,
  error,
  confirmLabel,
  onConfirm,
  busy = false,
  confirmDisabled = false,
  variant = "destructive",
}: {
  open?: boolean;
  onCancel: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  error?: ReactNode;
  confirmLabel: ReactNode;
  onConfirm: () => void;
  busy?: boolean;
  confirmDisabled?: boolean;
  variant?: "destructive" | "default";
}) {
  return (
    <TorchlingModal
      urgent
      title={title}
      open={open}
      onClose={onCancel}
      size="sm"
      busy={busy}
      closeOnBackdrop={false}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            <Trans>Cancel</Trans>
          </Button>
          <Button variant={variant} disabled={busy || confirmDisabled} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {description ? <DialogDescription>{description}</DialogDescription> : null}
      {children}
      {error ? (
        <p role="alert" className="text-body text-destructive">
          {error}
        </p>
      ) : null}
    </TorchlingModal>
  );
}
