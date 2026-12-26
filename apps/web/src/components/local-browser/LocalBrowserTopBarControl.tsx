import {
  Badge,
  Button,
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  toast,
} from "@rakazo/ui-web";
import { Globe, OctagonX, RefreshCw, ShieldAlert } from "lucide-react";
import { memo, useState } from "react";
import {
  getFriendlyLocalBrowserError,
  useLocalBrowserStatus,
  useRevokeLocalBrowser,
} from "./client";
import { LocalBrowserPairModal } from "./LocalBrowserPairModal";

export interface LocalBrowserTopBarControlProps {
  uid?: string | null;
  spaceId?: string | null;
  /** Strictly true only inside a personal zero-peer non-group private space. */
  isPersonalSpace?: boolean;
  enabled?: boolean;
}

export const LocalBrowserTopBarControl = memo(function LocalBrowserTopBarControl({
  uid,
  spaceId,
  isPersonalSpace = false,
  enabled = true,
}: LocalBrowserTopBarControlProps) {
  const allowed = Boolean(enabled && isPersonalSpace && uid && spaceId);
  const [pairOpen, setPairOpen] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);

  const statusQuery = useLocalBrowserStatus({
    uid,
    spaceId,
    enabled: allowed,
  });
  const revokeMutation = useRevokeLocalBrowser({ uid, spaceId });

  if (!allowed || !spaceId) return null;

  const status = statusQuery.data;
  const connected = Boolean(status?.connected);
  const activeOrigin = status?.activeOrigin ?? null;
  const allowedOrigins = status?.allowedOrigins ?? [];
  const stateAttr = connected
    ? "connected"
    : status?.available === false
      ? "unavailable"
      : "disconnected";

  const handleEmergencyStop = () => {
    revokeMutation.mutate(
      { sessionId: status?.sessionId, reason: "emergency_stop" },
      {
        onSuccess: () => {
          setPopoverOpen(false);
          toast.success("已断连并撤销本机 Chrome 全部站点授权");
        },
        onError: (error) => {
          toast.error(
            getFriendlyLocalBrowserError(error, "急停请求未完成，请重试或按 Alt+Shift+X"),
          );
        },
      },
    );
  };

  return (
    <>
      {connected ? (
        <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="default"
                data-testid="local-browser-status-trigger"
                data-local-browser-state={stateAttr}
                aria-label="本机 Chrome 已连接，点击查看授权与急停"
                title="本机 Chrome 已连接"
                className="app-no-drag min-w-8 shrink-0 gap-1 whitespace-nowrap border-tone-jade/40 bg-tone-jade/5 px-2 text-label text-foreground hover:bg-tone-jade/10"
              />
            }
          >
            <span
              aria-hidden
              data-testid="local-browser-connected-dot"
              className="size-2 shrink-0 rounded-full bg-tone-jade"
            />
            <span className="@max-lg/workbench:sr-only whitespace-nowrap">本机 Chrome</span>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="w-80 space-y-3 p-3"
            data-testid="local-browser-popover"
          >
            <PopoverHeader className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <PopoverTitle className="flex items-center gap-1.5 text-body-sm font-semibold">
                  <Globe aria-hidden className="size-4 text-tone-jade" />
                  本机 Chrome 协同
                </PopoverTitle>
                <Badge
                  variant="outline"
                  className="shrink-0 border-tone-jade/30 bg-tone-jade/10 text-tone-jade"
                >
                  已连接
                </Badge>
              </div>
              <PopoverDescription className="text-caption">
                仅在本次会话白名单站点内运行，随时可一键急停。
              </PopoverDescription>
            </PopoverHeader>

            <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-2.5 text-caption">
              <div className="space-y-0.5">
                <span className="text-muted-foreground">当前受控站点</span>
                <p
                  data-testid="local-browser-active-origin"
                  className="break-all font-mono text-body-sm text-foreground"
                >
                  {activeOrigin ?? "暂无受控标签页"}
                </p>
              </div>

              <div className="space-y-1 border-t border-border pt-2">
                <span className="text-muted-foreground">本次会话已授权白名单</span>
                {allowedOrigins.length > 0 ? (
                  <ul
                    data-testid="local-browser-allowed-origins"
                    className="flex flex-wrap gap-1.5"
                  >
                    {allowedOrigins.map((origin) => (
                      <li key={origin}>
                        <Badge variant="secondary" className="max-w-full break-all font-mono">
                          {origin}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p data-testid="local-browser-allowed-origins" className="text-muted-foreground">
                    尚未授权站点（默认空集合）
                  </p>
                )}
              </div>

              {status?.pendingWriteConfirm && (
                <div className="flex items-center gap-1.5 border-t border-border pt-2 text-tone-gold">
                  <ShieldAlert aria-hidden className="size-3.5 shrink-0" />
                  <span>正在等待浏览器内首次写操作确认</span>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                data-testid="local-browser-emergency-stop"
                disabled={revokeMutation.isPending}
                onClick={handleEmergencyStop}
                className="w-full"
              >
                <OctagonX aria-hidden className="size-4" />
                {revokeMutation.isPending ? "正在急停断连…" : "立即断连并撤销授权"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="local-browser-repair-btn"
                onClick={() => {
                  setPopoverOpen(false);
                  setPairOpen(true);
                }}
                className="w-full"
              >
                <RefreshCw aria-hidden className="size-3.5" />
                重新生成配对码
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="default"
          data-testid="local-browser-connect-btn"
          data-local-browser-state={stateAttr}
          aria-label="连接本机 Chrome"
          title="连接本机 Chrome"
          className="app-no-drag min-w-8 shrink-0 gap-1 whitespace-nowrap px-2 text-label"
          onClick={() => setPairOpen(true)}
        >
          <Globe aria-hidden className="size-3.5 shrink-0" />
          <span className="@max-lg/workbench:sr-only whitespace-nowrap">本机 Chrome</span>
        </Button>
      )}

      {pairOpen && (
        <LocalBrowserPairModal
          open={pairOpen}
          uid={uid}
          spaceId={spaceId}
          onClose={() => setPairOpen(false)}
        />
      )}
    </>
  );
});
