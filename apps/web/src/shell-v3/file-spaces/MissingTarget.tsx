import { HardDrive } from "lucide-react";
import { Link } from "react-router-dom";
import { SpaceGuide } from "./FilePane";

export const missingTargetMessage = "找不到该文档，可能已被删除或您暂无访问权限";

export function MissingTarget({ detail }: { detail?: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-auto px-4">
      <SpaceGuide
        icon={HardDrive}
        title={missingTargetMessage}
        action={
          <>
            <Link
              to="/w/space/all"
              className="rounded-lg bg-secondary px-3 py-2 text-body-sm font-medium"
            >
              返回微盘
            </Link>
            <Link
              to="/w/workbench"
              className="rounded-lg px-3 py-2 text-body-sm font-medium hover:bg-muted"
            >
              返回工作台
            </Link>
          </>
        }
      >
        {detail && /\p{Script=Han}/u.test(detail) ? detail : "请返回微盘或工作台后重试。"}
      </SpaceGuide>
    </div>
  );
}
