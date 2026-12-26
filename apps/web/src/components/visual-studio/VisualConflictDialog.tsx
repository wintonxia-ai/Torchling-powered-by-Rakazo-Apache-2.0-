import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@rakazo/ui-web";

export type VisualConflictDialogProps = {
  open: boolean;
  latestRoundNo: number;
  onFollowLatest: () => void;
  onStay: () => void;
};

export function VisualConflictDialog({
  open,
  latestRoundNo,
  onFollowLatest,
  onStay,
}: VisualConflictDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onStay()}>
      <AlertDialogContent data-testid="visual-conflict-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>当前稿已被更新</AlertDialogTitle>
          <AlertDialogDescription>
            {`别人刚提交了第 ${latestRoundNo} 版。你可以切到最新版继续，或暂不发送留在原地。`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction
            variant="default"
            data-testid="visual-conflict-follow"
            onClick={onFollowLatest}
          >
            {`切到最新第 ${latestRoundNo} 版继续`}
          </AlertDialogAction>
          <AlertDialogAction variant="ghost" data-testid="visual-conflict-stay" onClick={onStay}>
            暂不发送留原地
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function VisualRemoteUpdateBanner({
  displayName,
  roundNo,
}: {
  displayName: string;
  roundNo: number;
}) {
  return (
    <div
      className="rounded-md border border-border bg-muted px-3 py-2 text-body-sm text-foreground"
      data-testid="visual-remote-update-banner"
    >
      {`${displayName} 刚更新了第 ${roundNo} 版`}
    </div>
  );
}
