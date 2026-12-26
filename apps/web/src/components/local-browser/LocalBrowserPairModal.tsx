import { useNow } from "@rakazo/chat-ui/hooks";
import {
  Badge,
  Button,
  CopyTextFallback,
  Progress,
  SectionHeading,
  Spinner,
  toast,
} from "@rakazo/ui-web";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Globe, RefreshCw, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useCopyText } from "../../lib/copy-text";
import { Notice } from "../Notice";
import { TorchlingModal } from "../TorchlingModal";
import {
  createLocalBrowserPairCode,
  formatPairCode,
  getFriendlyLocalBrowserError,
  localBrowserStatusQueryKey,
} from "./client";

export interface LocalBrowserPairModalProps {
  open: boolean;
  uid?: string | null;
  spaceId: string;
  onClose: () => void;
}

const INSTALL_STEPS = [
  "安装扩展：先下载 Chrome 插件包。企业内网用户可导入离线安装包；个人电脑也可在 Chrome 扩展页打开开发者模式，再加载已解压的插件文件夹。",
  "输入配对码：点击浏览器右上角 Torchling 扩展图标，输入上方 6 位一次性配对码完成加密握手。",
  "授权单站点：切换到需要协同的标签页，在扩展内点击「授权当前站点（仅本次会话）」即可开始。",
] as const;

const PLUGIN_PACK_PATH = "/downloads/torchling-chrome.zip";
const PLUGIN_PACK_ACCEPT = "application/zip, application/octet-stream";
const PLUGIN_PACK_MIME = new Set([
  "application/zip",
  "application/x-zip-compressed",
  "application/octet-stream",
]);
const PLUGIN_INSTALL_HELP =
  "请向管理员领取 Torchling Chrome 插件安装包。拿到后打开 Chrome 扩展程序页面，打开右上角开发者模式，选择「加载已解压的扩展程序」，指向解压后的插件文件夹。企业内网也可直接导入管理员下发的离线安装包。";

function pluginPackMime(contentType: string | null): string {
  return contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
}

function isHostedPluginPack(response: Response): boolean {
  return response.ok && PLUGIN_PACK_MIME.has(pluginPackMime(response.headers.get("content-type")));
}

const SECURITY_BOUNDARIES = [
  "仅本次会话单域名白名单（默认空集合，关闭浏览器即清零）",
  "仅操作当前可见受控标签页，顶部控制条与边框光圈全程可见",
  "内置不可关闭的网银、支付、密码管理器与本地协议硬禁区",
  "零 Cookie 与本地存储采集，密码框自动脱敏与 Vault 端到端盲填",
  "随时一键红色急停（Web 端、扩展弹窗、页顶浮条或快捷键 Alt+Shift+X）",
] as const;

export function LocalBrowserPairModal({ open, uid, spaceId, onClose }: LocalBrowserPairModalProps) {
  const queryClient = useQueryClient();
  const [copied, copyText, copyFailed, resetCopy, failedText] = useCopyText();
  const [pluginHint, setPluginHint] = useState<string | null>(null);
  const prevOpenRef = useRef(false);

  const pairMutation = useMutation({
    mutationFn: () => createLocalBrowserPairCode({ spaceId }),
  });

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      resetCopy();
      setPluginHint(null);
      pairMutation.mutate();
    }
    if (!open && prevOpenRef.current) {
      resetCopy();
      setPluginHint(null);
      pairMutation.reset();
    }
    prevOpenRef.current = open;
  }, [open, spaceId]);

  const ticket = pairMutation.data;
  const expiresAtMs = ticket ? Date.parse(ticket.expiresAt) : Number.NaN;
  const ttlSeconds = ticket?.ttlSeconds ?? 60;
  const hasValidExpiry = Number.isFinite(expiresAtMs);

  const now = useNow(open && hasValidExpiry ? 1000 : null);
  const remainingSeconds = hasValidExpiry ? Math.max(0, Math.ceil((expiresAtMs - now) / 1000)) : 0;
  const isExpired = Boolean(ticket && hasValidExpiry && remainingSeconds <= 0);
  const progressValue =
    ticket && ttlSeconds > 0
      ? Math.max(0, Math.min(100, Math.round((remainingSeconds / ttlSeconds) * 100)))
      : 0;

  const handleRefresh = () => {
    resetCopy();
    pairMutation.mutate();
  };

  const handleCopy = async () => {
    if (!ticket || isExpired) return;
    const ok = await copyText(ticket.pairCode);
    if (ok) toast.success("已复制 6 位配对码");
  };

  const handleDownloadPlugin = async () => {
    try {
      const response = await fetch(PLUGIN_PACK_PATH, {
        method: "HEAD",
        headers: { Accept: PLUGIN_PACK_ACCEPT },
      });
      if (isHostedPluginPack(response)) {
        const link = document.createElement("a");
        link.href = PLUGIN_PACK_PATH;
        link.download = "torchling-chrome.zip";
        link.rel = "noopener";
        link.click();
        setPluginHint("插件包已开始下载。解压后按下方说明加载到 Chrome。");
        return;
      }
    } catch {
      // The pack is optional on this deployment; fall through to the install copy.
    }
    const copiedHelp = await copyText(PLUGIN_INSTALL_HELP);
    setPluginHint(
      copiedHelp
        ? "当前环境还没有可下载的插件包，安装说明已复制。请向管理员领取安装包后按说明加载。"
        : PLUGIN_INSTALL_HELP,
    );
  };

  const handleClose = () => {
    if (uid && spaceId) {
      void queryClient.invalidateQueries({ queryKey: localBrowserStatusQueryKey(uid, spaceId) });
    }
    onClose();
  };

  const errorMessage = pairMutation.isError
    ? getFriendlyLocalBrowserError(pairMutation.error, "无法生成配对码，请稍后重试")
    : null;

  return (
    <TorchlingModal
      open={open}
      onClose={handleClose}
      size="md"
      title="连接本机 Chrome 扩展"
      subtitle="仅限个人私有空间使用，配对码 60 秒有效且单次消费即焚"
      icon={<Globe aria-hidden />}
      testId="local-browser-pair-modal"
      footer={
        <>
          <Button type="button" variant="outline" size="sm" onClick={handleClose}>
            关闭
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            data-testid="local-browser-pair-refresh"
            disabled={pairMutation.isPending}
            onClick={handleRefresh}
          >
            <RefreshCw aria-hidden className="size-3.5" />
            {isExpired ? "重新生成配对码" : "刷新配对码"}
          </Button>
        </>
      }
    >
      <section
        aria-label="一次性配对码"
        className="space-y-3 rounded-xl border border-border bg-card p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionHeading variant="label">6 位一次性配对码</SectionHeading>
          {ticket && (
            <Badge
              variant={isExpired ? "destructive" : "outline"}
              data-testid="local-browser-pair-countdown"
              className={
                isExpired
                  ? "shrink-0"
                  : "shrink-0 border-tone-jade/30 bg-tone-jade/10 text-tone-jade tabular-nums"
              }
            >
              {isExpired ? "已过期" : `剩余 ${remainingSeconds} 秒`}
            </Badge>
          )}
        </div>

        {pairMutation.isPending && !ticket ? (
          <div
            data-testid="local-browser-pair-loading"
            className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-muted/40 py-6 text-body-sm text-muted-foreground"
          >
            <Spinner aria-hidden className="size-4 motion-reduce:animate-none" />
            <span>正在生成 6 位安全配对码…</span>
          </div>
        ) : errorMessage ? (
          <Notice tone="error">{errorMessage}</Notice>
        ) : ticket ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3">
              <code
                data-testid="local-browser-pair-code"
                data-raw-code={ticket.pairCode}
                className={`font-mono text-2xl font-semibold tracking-widest tabular-nums ${
                  isExpired ? "text-muted-foreground line-through" : "text-foreground"
                }`}
              >
                {formatPairCode(ticket.pairCode)}
              </code>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="local-browser-pair-copy"
                disabled={isExpired || pairMutation.isPending}
                onClick={() => void handleCopy()}
              >
                {copied ? (
                  <>
                    <Check aria-hidden className="size-3.5 text-tone-jade" />
                    已复制
                  </>
                ) : (
                  <>
                    <Copy aria-hidden className="size-3.5" />
                    复制配对码
                  </>
                )}
              </Button>
            </div>

            <div className="space-y-1.5">
              <Progress
                value={progressValue}
                aria-label="配对码剩余有效时间"
                data-testid="local-browser-pair-progress"
              />
              {isExpired && (
                <Notice tone="warning">
                  当前配对码已过期，请点击下方「重新生成配对码」获取新码。
                </Notice>
              )}
            </div>
          </div>
        ) : null}

        {copyFailed && failedText && (
          <CopyTextFallback
            text={failedText}
            label="6 位配对码"
            open={copyFailed}
            onOpenChange={() => resetCopy()}
          />
        )}
      </section>

      <section
        aria-label="三步快速安装与配对"
        className="space-y-2 rounded-xl border border-border bg-muted/30 p-4"
      >
        <SectionHeading variant="label">3 步快速开始</SectionHeading>
        <ol className="list-decimal space-y-1.5 ps-5 text-body-sm text-muted-foreground">
          {INSTALL_STEPS.map((step) => (
            <li key={step} className="break-words">
              {step}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="local-browser-plugin-download"
            onClick={() => void handleDownloadPlugin()}
          >
            下载 Chrome 插件包
          </Button>
        </div>
        {pluginHint && (
          <div data-testid="local-browser-plugin-hint">
            <Notice tone="warning">{pluginHint}</Notice>
          </div>
        )}
      </section>

      <section
        aria-label="五条硬安全边界"
        data-testid="local-browser-security-boundaries"
        className="space-y-2 rounded-xl border border-border bg-card p-4"
      >
        <div className="flex items-center gap-2">
          <ShieldCheck aria-hidden className="size-4 shrink-0 text-tone-jade" />
          <SectionHeading variant="label">五条硬安全边界</SectionHeading>
        </div>
        <ul className="space-y-1 text-caption text-muted-foreground">
          {SECURITY_BOUNDARIES.map((rule) => (
            <li key={rule} className="flex items-start gap-2">
              <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-tone-jade" />
              <span className="break-words">{rule}</span>
            </li>
          ))}
        </ul>
      </section>
    </TorchlingModal>
  );
}
