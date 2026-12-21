import { Button } from "@rakazo/ui-web";
export function FailureNotice({
  reason,
  retry,
}: {
  reason: "read" | "unknown" | "access" | "config";
  retry?: () => void;
}) {
  const copy = {
    read: "读取中断，当前进度尚未确认。请重新读取。",
    unknown: "还没确认操作结果。请先查看任务进度和已完成的步骤，避免重复提交。",
    access: "访问权限已变化，已隐藏相关内容。请联系空间负责人。",
    config: "执行条件不完整，任务进度待核对。请联系负责人检查配置。",
  };
  return (
    <div role="alert" className="text-body-sm">
      {copy[reason]}
      {reason === "read" && retry && (
        <Button size="sm" variant="outline" onClick={retry}>
          重新读取
        </Button>
      )}
    </div>
  );
}
