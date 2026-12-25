import { useNow } from "@rakazo/chat-ui/hooks";
import { Badge, Button, SectionHeading, toast } from "@rakazo/ui-web";
import { Globe, OctagonX, Package, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Notice } from "../Notice";
import {
  formatRemainingDuration,
  getFriendlyLocalBrowserError,
  useLocalBrowserStatus,
  useRevokeLocalBrowser,
} from "./client";
import { LocalBrowserPairModal } from "./LocalBrowserPairModal";

export interface LocalBrowserSettingsCardProps {
  uid?: string | null;
  spaceId?: string | null;
  enabled?: boolean;
}

const OFFLINE_CRX_STEPS = [
  "从企业内网分发目录获取签名离线包 torchling-chrome.crx 与企业策略文件（或通过 Chrome 扩展管理页开启开发者模式加载 unpacked 目录）。",
  "在个人空间或本页点击「发起配对」生成 60 秒 6 位一次性配对码，并在扩展弹窗中完成 ECDH 安全配对。",
  "日常使用时仅对需要协同的单个站点点按会话授权；如需中止，可随时点击红色急停按钮或按 Alt+Shift+X。",
] as const;

export function LocalBrowserSettingsCard({
  uid,
  spaceId,
  enabled = true,
}: LocalBrowserSettingsCardProps) {
  const allowed = Boolean(enabled && uid && spaceId);
  const [pairOpen, setPairOpen] = useState(false);

  const statusQuery = useLocalBrowserStatus({
    uid,
    spaceId,
    enabled: allowed,
  });
  const revokeMutation = useRevokeLocalBrowser({ uid, spaceId });

  const status = statusQuery.data;
  const connected = Boolean(status?.connected);
  const expiresAtMs = status?.expiresAt ? Date.parse(status.expiresAt) : Number.NaN;
  const hasExpiry = connected && Number.isFinite(expiresAtMs);
  const now = useNow(hasExpiry ? 1000 : null);

  if (!allowed || !spaceId) return null;

  const unavailable = status?.available === false;
  const remainingText = hasExpiry ? formatRemainingDuration(expiresAtMs - now) : "本次会话有效";
  const allowedOrigins = status?.allowedOrigins ?? [];

  const handleEmergencyStop = () => {
    revokeMutation.mutate(
      { sessionId: status?.sessionId, reason: "emergency_stop" },
      {
        onSuccess: () => {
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
    <section
      aria-label="本机 Chrome 浏览器协同"
      data-testid="local-browser-settings-card"
      data-local-browser-state={
        connected ? "connected" : unavailable ? "unavailable" : "disconnected"
      }
      className="space-y-4 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Globe aria-hidden className="size-4 shrink-0 text-tone-jade" />
            <SectionHeading variant="heading">本机 Chrome 浏览器协同</SectionHeading>
            <Badge
              variant={connected ? "outline" : unavailable ? "secondary" : "outline"}
              data-testid="local-browser-settings-status"
              className={
                connected ? "border-tone-jade/30 bg-tone-jade/10 text-tone-jade" : undefined
              }
            >
              {connected ? "已连接" : unavailable ? "服务未启用" : "未连接"}
            </Badge>
          </div>
          <p className="break-words text-body-sm text-muted-foreground">
            与大庆托管云电脑完全隔离，仅在个人私有空间按本次会话单域名白名单协同本机 Chrome 标签页。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={connected ? "outline" : "default"}
            data-testid="local-browser-settings-pair"
            onClick={() => setPairOpen(true)}
          >
            {connected ? "重新配对" : "发起配对"}
          </Button>
          {connected && (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              data-testid="local-browser-settings-emergency-stop"
              disabled={revokeMutation.isPending}
              onClick={handleEmergencyStop}
            >
              <OctagonX aria-hidden className="size-4" />
              {revokeMutation.isPending ? "正在急停…" : "立即断连并撤销授权"}
            </Button>
          )}
        </div>
      </div>

      {unavailable && (
        <Notice tone="warning">
          当前环境尚未启用本机 Chrome 扩展中继服务，启用后即可在此发起 60 秒一次性配对。
        </Notice>
      )}

      {connected && (
        <div className="grid gap-3 rounded-lg border border-border bg-muted/40 p-3 text-body-sm sm:grid-cols-3">
          <div className="space-y-0.5">
            <span className="text-caption text-muted-foreground">会话剩余有效期</span>
            <p
              data-testid="local-browser-settings-ttl"
              className="font-medium text-foreground tabular-nums"
            >
              {remainingText}
            </p>
          </div>
          <div className="space-y-0.5">
            <span className="text-caption text-muted-foreground">当前受控站点</span>
            <p
              data-testid="local-browser-settings-active-origin"
              className="break-all font-mono text-caption text-foreground"
            >
              {status?.activeOrigin ?? "暂无受控标签页"}
            </p>
          </div>
          <div className="space-y-1">
            <span className="text-caption text-muted-foreground">本次会话白名单</span>
            {allowedOrigins.length > 0 ? (
              <div data-testid="local-browser-settings-origins" className="flex flex-wrap gap-1">
                {allowedOrigins.map((origin) => (
                  <Badge key={origin} variant="secondary" className="break-all font-mono">
                    {origin}
                  </Badge>
                ))}
              </div>
            ) : (
              <p
                data-testid="local-browser-settings-origins"
                className="text-caption text-muted-foreground"
              >
                尚未授权站点（默认空集合）
              </p>
            )}
          </div>
        </div>
      )}

      <div
        data-testid="local-browser-crx-guide"
        className="space-y-2 rounded-lg border border-border bg-muted/25 p-3"
      >
        <div className="flex items-center gap-2">
          <Package aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <SectionHeading variant="label">企业内网离线 .crx 安装指引</SectionHeading>
        </div>
        <ol className="list-decimal space-y-1 ps-5 text-caption text-muted-foreground">
          {OFFLINE_CRX_STEPS.map((step) => (
            <li key={step} className="break-words">
              {step}
            </li>
          ))}
        </ol>
        <div className="flex items-center gap-1.5 pt-1 text-caption text-muted-foreground">
          <ShieldCheck aria-hidden className="size-3.5 shrink-0 text-tone-jade" />
          <span>零 Cookie 采集、不可关闭金融与密码库硬禁区、支持 Alt+Shift+X 急停。</span>
        </div>
      </div>

      {pairOpen && (
        <LocalBrowserPairModal
          open={pairOpen}
          uid={uid}
          spaceId={spaceId}
          onClose={() => setPairOpen(false)}
        />
      )}
    </section>
  );
}
