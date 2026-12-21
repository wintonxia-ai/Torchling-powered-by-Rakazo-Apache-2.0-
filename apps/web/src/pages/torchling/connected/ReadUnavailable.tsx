import { Button } from "@rakazo/ui-web";
import { Unplug } from "lucide-react";
import type { ReactNode } from "react";
export function ReadUnavailable({
  label,
  retry,
  children,
}: {
  label: string;
  retry?: () => void;
  children?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-tone-gold/20 bg-tone-gold/10 px-4 py-2 text-body-sm"
    >
      <Unplug aria-hidden className="size-4 text-tone-gold" />
      {children ?? (
        <span>
          暂时无法读取{label}。{retry ? "读取服务暂不可用。" : "当前连接尚未开放内容读取。"}
        </span>
      )}
      {retry && (
        <Button size="xs" variant="outline" onClick={retry}>
          重试
        </Button>
      )}
    </div>
  );
}
