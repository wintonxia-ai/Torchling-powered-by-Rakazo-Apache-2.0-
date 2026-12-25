import type { ComputerStatus, MessageBlock } from "@rakazo/contracts";
import { Badge, Button, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Globe, Maximize2, Monitor, Moon } from "lucide-react";
import { memo, useState } from "react";
import { runsOnUserMachine } from "../../lib/computers/computer-sandbox";
import { rpcForSpace } from "../../lib/query/rpc";
import { DesktopScreen } from "../../stage-a/runtime/ManagedDesktop";

export type InlineComputerRpc = Pick<
  ReturnType<typeof rpcForSpace>["computer"],
  "status" | "preview" | "screenUrl"
> &
  Partial<Pick<ReturnType<typeof rpcForSpace>["computer"], "takeover" | "release" | "heartbeat">>;

export interface InlineComputerScope {
  uid?: string | null;
  spaceId: string;
  botId: string;
  onOpenDesktop: (botId: string) => void;
}

export interface ComputerToolSummary {
  matched: boolean;
  hasBrowser: boolean;
  hasComputer: boolean;
  callCount: number;
}

const STATUS_STALE_TIME_MS = 10_000;
const PREVIEW_STALE_TIME_MS = 15_000;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const EXACT_COMPUTER_TOOLS = new Set([
  "browser",
  "computer",
  "fill_secret",
  "fill_code",
  "fill_card",
]);

function normalizeToolToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function classifyComputerTool(raw: string): "browser" | "computer" | null {
  if (typeof raw !== "string") return null;
  const token = normalizeToolToken(raw);
  if (!token || token.startsWith("user_computer")) return null;
  if (token === "browser" || token.startsWith("browser_")) return "browser";
  if (token === "computer" || token.startsWith("computer_")) return "computer";
  if (EXACT_COMPUTER_TOOLS.has(token)) return "browser";
  return null;
}

/**
 * Detect whether an assistant message invoked cloud browser or cloud computer tools.
 * Inspects only tool names/labels and step counts; never inspects or returns tool arguments,
 * outputs, or secret payloads.
 */
export function extractComputerToolSummary(
  blocks: readonly MessageBlock[] | null | undefined,
): ComputerToolSummary {
  if (!blocks?.length) {
    return { matched: false, hasBrowser: false, hasComputer: false, callCount: 0 };
  }
  let hasBrowser = false;
  let hasComputer = false;
  let callCount = 0;

  for (const block of blocks) {
    if (block.kind === "steps") {
      for (const step of block.steps) {
        const rawTool = "tool" in step && typeof step.tool === "string" ? step.tool : undefined;
        const kind =
          classifyComputerTool(rawTool ?? step.label) ?? classifyComputerTool(step.label);
        if (!kind) continue;
        if (kind === "browser") hasBrowser = true;
        else hasComputer = true;
        callCount += typeof step.count === "number" && step.count > 0 ? step.count : 1;
      }
    } else if (block.kind === "progress" && Array.isArray(block.pendingToolNames)) {
      for (const name of block.pendingToolNames) {
        const kind = classifyComputerTool(name);
        if (!kind) continue;
        if (kind === "browser") hasBrowser = true;
        else hasComputer = true;
        callCount += 1;
      }
    }
  }

  return {
    matched: hasBrowser || hasComputer,
    hasBrowser,
    hasComputer,
    callCount,
  };
}

export function hasComputerToolCall(blocks: readonly MessageBlock[] | null | undefined): boolean {
  return extractComputerToolSummary(blocks).matched;
}

function safePreviewImage(value: string | null | undefined): string | null {
  if (!value) return null;
  return SAFE_DATA_IMAGE_RE.test(value) ? value : null;
}

export interface InlineComputerCardProps {
  blocks: readonly MessageBlock[];
  uid?: string | null;
  spaceId: string;
  botId: string;
  /** Strictly false for public, shared, group, or project-space bots. */
  enabled?: boolean;
  initialComputer?: ComputerStatus | null;
  rpc?: Partial<InlineComputerRpc>;
  onOpenDesktop?: (botId: string) => void;
}

/**
 * Compact inline cloud computer / browser live-screen card rendered in the message stream
 * when an assistant turn invokes browser_* / computer_* / fill_secret / fill_code tools.
 *
 * - Strictly read-only: never invokes boot/start on stopped or sleeping containers.
 * - Shares React Query caches with WorkbenchComputerCard / ManagedDesktop.
 * - Wrapped in React.memo to isolate composer typing frame rate.
 */
export const InlineComputerCard = memo(function InlineComputerCard(props: InlineComputerCardProps) {
  if (props.enabled === false) return null;
  const summary = extractComputerToolSummary(props.blocks);
  if (!summary.matched) return null;
  return <InlineComputerCardBody {...props} summary={summary} />;
});

const InlineComputerCardBody = memo(function InlineComputerCardBody({
  uid,
  spaceId,
  botId,
  initialComputer,
  rpc,
  onOpenDesktop,
  summary,
}: InlineComputerCardProps & { summary: ComputerToolSummary }) {
  const [standaloneOpen, setStandaloneOpen] = useState(false);

  const fallbackRpc = rpcForSpace(spaceId).computer;
  const statusCall = rpc?.status ?? fallbackRpc.status;
  const previewCall = rpc?.preview ?? fallbackRpc.preview;
  const screenUrlCall = rpc?.screenUrl ?? fallbackRpc.screenUrl;
  const takeoverCall = rpc?.takeover ?? fallbackRpc.takeover;
  const releaseCall = rpc?.release ?? fallbackRpc.release;
  const heartbeatCall = rpc?.heartbeat ?? fallbackRpc.heartbeat;

  const seeded = initialComputer && initialComputer.botId === botId ? initialComputer : undefined;

  const statusQuery = useQuery({
    queryKey: ["workbench-computer-status", uid ?? "", spaceId, botId],
    retry: false,
    staleTime: STATUS_STALE_TIME_MS,
    refetchOnWindowFocus: false,
    refetchInterval: false,
    initialData: seeded,
    initialDataUpdatedAt: seeded ? Date.now() : 0,
    queryFn: ({ signal }) => statusCall({ botId }, { signal }),
  });

  const computer = statusQuery.isError ? null : (statusQuery.data ?? null);
  const isUserMachine = runsOnUserMachine(computer);
  const isManagedDisabled = computer?.managedDesktop?.enabled === false;
  const isRunning = Boolean(
    computer && !isUserMachine && !isManagedDisabled && computer.state === "running",
  );
  const canReadPreview = isRunning && computer?.screenAvailable === true && !standaloneOpen;

  const previewQuery = useQuery({
    queryKey: ["workbench-computer-preview", uid ?? "", spaceId, botId],
    enabled: canReadPreview,
    retry: false,
    staleTime: PREVIEW_STALE_TIME_MS,
    refetchOnWindowFocus: false,
    refetchInterval: false,
    queryFn: ({ signal }) => previewCall({ botId }, { signal }),
  });

  if (statusQuery.isError || !computer || computer.botId !== botId) return null;
  if (isUserMachine || isManagedDisabled) return null;

  const isBooting = computer.state === "booting";
  const isSleeping = computer.state === "stopped" || computer.state === "suspended";
  const isError = computer.state === "error";

  const statusText = isRunning
    ? "运行中"
    : isBooting
      ? "启动中"
      : isSleeping
        ? "已休眠"
        : isError
          ? "异常"
          : "已休眠";

  const statusBadgeClass = isRunning
    ? "border-tone-jade/30 bg-tone-jade/10 text-tone-jade"
    : isBooting
      ? "border-tone-gold/30 bg-tone-gold/10 text-tone-gold"
      : isError
        ? "border-destructive/30 bg-destructive/10 text-destructive"
        : "";

  const toolTagText =
    summary.hasBrowser && summary.hasComputer
      ? "浏览器与云电脑"
      : summary.hasBrowser
        ? "浏览器实时画面"
        : "云电脑操作";

  const previewImage = canReadPreview ? safePreviewImage(previewQuery.data?.image) : null;

  const handleOpenDesktop = () => {
    // Strictly never auto-wake a stopped, sleeping, booting, or errored container.
    if (!isRunning) return;
    if (onOpenDesktop) {
      onOpenDesktop(botId);
      return;
    }
    setStandaloneOpen(true);
  };

  return (
    <section
      aria-label="云电脑实时画面"
      data-testid="inline-computer-card"
      data-computer-state={computer.state}
      className="mt-2 w-full min-w-0 max-w-full overflow-hidden rounded-xl border border-border bg-card/90 p-3 text-body-sm shadow-xs sm:max-w-[460px]"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {summary.hasBrowser && !summary.hasComputer ? (
            <Globe aria-hidden className="size-4 shrink-0 text-tone-jade" />
          ) : (
            <Monitor aria-hidden className="size-4 shrink-0 text-tone-jade" />
          )}
          <span className="truncate font-semibold text-foreground">云电脑实时画面</span>
          <span className="hidden truncate rounded-md bg-muted px-1.5 py-0.5 text-caption text-muted-foreground sm:inline">
            {toolTagText}
          </span>
        </div>
        <Badge
          variant="outline"
          data-testid="inline-computer-status"
          className={`shrink-0 ${statusBadgeClass}`}
        >
          {statusText}
        </Badge>
      </div>

      <div className="mt-2.5">
        {isRunning ? (
          <div className="space-y-2.5">
            <div
              data-testid="inline-computer-preview"
              data-screen-available={String(Boolean(computer.screenAvailable))}
              className="relative aspect-[16/10] w-full overflow-hidden rounded-lg border border-border bg-muted/40"
            >
              {previewImage ? (
                <img
                  src={previewImage}
                  alt="云电脑最新画面缩略图"
                  data-testid="inline-computer-thumbnail-img"
                  className="h-full w-full object-cover"
                  draggable={false}
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center text-label text-muted-foreground">
                  <Monitor aria-hidden className="size-5 text-tone-jade/80" />
                  <span className="break-words">
                    {computer.screenAvailable
                      ? "云电脑运行中 · 点击打开大屏查看实时桌面"
                      : "云电脑运行中 · 当前画面暂不可用"}
                  </span>
                </div>
              )}
            </div>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 flex-1 break-words text-caption text-muted-foreground">
                只读缩略预览 · 随时切换大屏旁观或接管
              </span>
              <Button
                type="button"
                size="sm"
                variant="default"
                data-testid="inline-computer-open"
                className="shrink-0"
                onClick={handleOpenDesktop}
              >
                <Maximize2 aria-hidden className="size-3.5" />
                打开大屏预览
              </Button>
            </div>
          </div>
        ) : isBooting ? (
          <div
            data-testid="inline-computer-booting"
            className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5"
          >
            <div className="flex min-w-0 items-center gap-2 text-label text-muted-foreground">
              <Spinner aria-hidden className="size-4 shrink-0 motion-reduce:animate-none" />
              <span className="break-words">云电脑启动中，就绪后可打开大屏预览。</span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="inline-computer-open"
              className="shrink-0"
              disabled
            >
              启动中…
            </Button>
          </div>
        ) : (
          <div
            data-testid="inline-computer-sleeping"
            className="flex min-w-0 flex-col gap-2 rounded-lg border border-dashed border-border bg-muted/40 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 items-start gap-2 text-label text-muted-foreground">
              <Moon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground/80" />
              <div className="min-w-0">
                <p className="font-medium text-foreground">
                  {isError ? "云电脑状态异常" : "云电脑已休眠"}
                </p>
                <p className="mt-0.5 break-words text-caption text-muted-foreground">
                  {isError
                    ? "请前往右侧云电脑面板检查或重启，不会自动唤醒。"
                    : "浏览历史消息不会自动唤醒容器；如需查看，请先在右侧云电脑面板手动唤醒。"}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="inline-computer-open"
              className="w-full shrink-0 sm:w-auto"
              disabled
              title={isError ? "云电脑状态异常" : "云电脑已休眠，请先手动唤醒"}
            >
              打开大屏预览
            </Button>
          </div>
        )}
      </div>

      {standaloneOpen && (
        <DesktopScreen
          key={botId}
          spaceId={spaceId}
          botId={botId}
          preview
          canControl
          loadScreenUrl={screenUrlCall}
          takeover={takeoverCall}
          release={releaseCall}
          heartbeat={heartbeatCall}
          close={() => setStandaloneOpen(false)}
        />
      )}
    </section>
  );
});
