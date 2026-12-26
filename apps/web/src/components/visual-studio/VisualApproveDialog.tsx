import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@rakazo/ui-web";

export type VisualApproveChoice = "send-first" | "ignore-unsent" | "keep-marking";

export type VisualApproveDialogProps = {
  open: boolean;
  unsentCount: number;
  currentRoundNo: number;
  onChoice: (choice: VisualApproveChoice) => void;
};

export function VisualApproveDialog({
  open,
  unsentCount,
  currentRoundNo,
  onChoice,
}: VisualApproveDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onChoice("keep-marking")}>
      <AlertDialogContent data-testid="visual-approve-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{`画板上还有 ${unsentCount} 处刚圈好的修改尚未发给助手`}</AlertDialogTitle>
          <AlertDialogDescription>
            {`当前是第 ${currentRoundNo} 轮。直接通过将不包含这些未发圈改。`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction
            variant="default"
            data-testid="visual-approve-send-first"
            onClick={() => onChoice("send-first")}
          >
            先发给助手改完再看
          </AlertDialogAction>
          <AlertDialogAction
            variant="outline"
            data-testid="visual-approve-ignore"
            onClick={() => onChoice("ignore-unsent")}
          >
            {`忽略未发圈改，直接以第 ${currentRoundNo} 轮通过`}
          </AlertDialogAction>
          <AlertDialogAction
            variant="ghost"
            data-testid="visual-approve-keep"
            onClick={() => onChoice("keep-marking")}
          >
            返回继续标注
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
