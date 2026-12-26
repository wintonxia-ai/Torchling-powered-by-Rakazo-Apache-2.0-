import type { ComputerMode, ComputerStatus } from "@rakazo/contracts";
import { Badge, Button, Spinner } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Laptop, Link2, Maximize2, Monitor, Moon, Play, Power, PowerOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { runsOnUserMachine } from "../../lib/computers/computer-sandbox";
import { rpcForSpace } from "../../lib/query/rpc";
import { useKeepAliveActive } from "../../shell-v3/KeepAliveHost";
import { DesktopScreen } from "../../stage-a/runtime/ManagedDesktop";

export type WorkbenchComputerRpc = Pick<
  ReturnType<typeof rpcForSpace>["computer"],
  "status" | "preview" | "boot" | "stop" | "screenUrl"
> &
  Partial<
    Pick<ReturnType<typeof rpcForSpace>["computer"], "takeover" | "release" | "heartbeat">
  > & {
    setComputer?: (input: {
      botId: string;
      mode: ComputerMode;
      managedDesktop?: boolean;
    }) => Promise<unknown>;
  };

const PREVIEW_POLL_INTERVAL_MS = 25_000;
const BOOTING_POLL_INTERVAL_MS = 4_000;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

function safePreviewImage(value: string | null | undefined): string | null {
  if (!value) return null;
  return SAFE_DATA_IMAGE_RE.test(value) ? value : null;
}

function useDocumentHidden(): boolean {
  const [hidden, setHidden] = useState(() =>
    typeof document !== "undefined" ? document.hidden : false,
  );
  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return hidden;
}

export function WorkbenchComputerCard({
  uid,
  botId,
  spaceId,
  active = true,
  supervision = false,
  canManage = false,
  initialComputer,
  rpc,
  onOpenComputer,
}: {
  uid?: string | null;
  botId: string;
  spaceId: string;
  active?: boolean;
  supervision?: boolean;
  /** Strictly true only for the private space owner when editable. */
  canManage?: boolean;
  initialComputer?: ComputerStatus | null;
  rpc?: Partial<WorkbenchComputerRpc>;
  onOpenComputer?: (botId?: string, takeControl?: boolean) => void;
}) {
  const inRouter = useInRouterContext();
  const queryClient = useQueryClient();
  const hidden = useDocumentHidden();
  const slotActive = useKeepAliveActive();
  const [screenOpen, setScreenOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const pollActive = active && !hidden && !supervision && slotActive;

  const fallbackSpaceRpc = rpcForSpace(spaceId);
  const fallbackRpc = fallbackSpaceRpc.computer;
  const statusCall = rpc?.status ?? fallbackRpc.status;
  const previewCall = rpc?.preview ?? fallbackRpc.preview;
  const bootCall = rpc?.boot ?? fallbackRpc.boot;
  const stopCall = rpc?.stop ?? fallbackRpc.stop;
  const screenUrlCall = rpc?.screenUrl ?? fallbackRpc.screenUrl;
  const takeoverCall = rpc?.takeover ?? fallbackRpc.takeover;
  const releaseCall = rpc?.release ?? fallbackRpc.release;
  const heartbeatCall = rpc?.heartbeat ?? fallbackRpc.heartbeat;
  const setComputerCall = rpc?.setComputer ?? fallbackSpaceRpc.bots.setComputer;

  const seeded = initialComputer && initialComputer.botId === botId ? initialComputer : undefined;

  const statusQuery = useQuery({
    queryKey: ["workbench-computer-status", uid ?? "", spaceId, botId],
    enabled: !supervision,
    retry: false,
    gcTime: 0,
    initialData: seeded,
    initialDataUpdatedAt: 0,
    refetchOnMount: "always",
    queryFn: ({ signal }) => statusCall({ botId }, { signal }),
    refetchIntervalInBackground: false,
    refetchInterval: (query) => {
      if (!pollActive) return false;
      const data = query.state.data;
      if (!data || data.managedDesktop?.enabled === false || runsOnUserMachine(data)) return false;
      if (data.state === "booting") return BOOTING_POLL_INTERVAL_MS;
      if (data.state === "running") return PREVIEW_POLL_INTERVAL_MS;
      return false;
    },
  });

  // Synchronize live status transitions delivered via SSE / thread snapshot (initialComputer)
  // without clobbering the initial fresh mount fetch when initialComputer was stale.
  const initialComputerSig = seeded
    ? `${seeded.botId}|${seeded.state}|${seeded.managedDesktop?.enabled ?? ""}|${seeded.controlHolder}|${seeded.takeoverRequested}|${seeded.screenAvailable}`
    : "";
  const prevInitialSigRef = useRef<string | null>(null);
  const seededRef = useRef(seeded);
  seededRef.current = seeded;
  const refetchStatusRef = useRef(statusQuery.refetch);
  refetchStatusRef.current = statusQuery.refetch;
  useEffect(() => {
    if (supervision) return;
    if (prevInitialSigRef.current === null) {
      prevInitialSigRef.current = initialComputerSig;
      return;
    }
    if (prevInitialSigRef.current === initialComputerSig) return;
    prevInitialSigRef.current = initialComputerSig;
    const live = seededRef.current;
    if (!live) return;
    queryClient.setQueryData<ComputerStatus | undefined>(
      ["workbench-computer-status", uid ?? "", spaceId, botId],
      (prev) =>
        prev && prev.botId === botId
          ? {
              ...prev,
              ...live,
              managedDesktop: live.managedDesktop ?? prev.managedDesktop,
            }
          : live,
    );
    if (uid) {
      queryClient.setQueryData<ComputerStatus | undefined>(
        ["managed-desktop", uid, spaceId, botId],
        (prev) =>
          prev && prev.botId === botId
            ? {
                ...prev,
                ...live,
                managedDesktop: live.managedDesktop ?? prev.managedDesktop,
              }
            : live,
      );
    }
    void refetchStatusRef.current();
  }, [botId, initialComputerSig, queryClient, spaceId, supervision, uid]);

  // Keep the top-bar ManagedDesktop query synchronized with fresh card status reads.
  useEffect(() => {
    if (supervision || !uid) return;
    const data = statusQuery.data;
    if (!data || data.botId !== botId || statusQuery.dataUpdatedAt === 0) return;
    queryClient.setQueryData<ComputerStatus | undefined>(
      ["managed-desktop", uid, spaceId, botId],
      (prev) => {
        if (
          prev &&
          prev.botId === data.botId &&
          prev.state === data.state &&
          prev.managedDesktop?.enabled === data.managedDesktop?.enabled &&
          prev.controlHolder === data.controlHolder &&
          prev.takeoverRequested === data.takeoverRequested
        ) {
          return prev;
        }
        return data;
      },
    );
  }, [botId, queryClient, spaceId, statusQuery.data, statusQuery.dataUpdatedAt, supervision, uid]);

  const computer = statusQuery.isError ? null : (statusQuery.data ?? null);
  const isUserMachine = runsOnUserMachine(computer);
  const isManagedDisabled = computer?.managedDesktop?.enabled === false;
  const isRunning = Boolean(
    computer && !isManagedDisabled && !isUserMachine && computer.state === "running",
  );
  // Pause thumbnail preview polling while the large noVNC desktop modal is open
  // so screenshot captures and re-renders never contend with the live session.
  const canPollPreview = pollActive && isRunning && !screenOpen;

  const previewQuery = useQuery({
    queryKey: ["workbench-computer-preview", uid ?? "", spaceId, botId],
    enabled: canPollPreview,
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) => previewCall({ botId }, { signal }),
    refetchIntervalInBackground: false,
    refetchInterval: canPollPreview ? PREVIEW_POLL_INTERVAL_MS : false,
  });

  const openDesktop = () => {
    if (!computer || isManagedDisabled || isUserMachine) return;
    if (computer.managedDesktop?.enabled || !onOpenComputer) {
      setScreenOpen(true);
      return;
    }
    onOpenComputer(botId);
  };

  const bootMutation = useMutation({
    mutationFn: () => bootCall({ botId }),
    onMutate: () => {
      setActionError(null);
    },
    onSuccess: async (next) => {
      await Promise.allSettled([
        statusQuery.refetch(),
        ...(uid
          ? [
              queryClient.invalidateQueries({ queryKey: ["managed-desktop", uid, spaceId] }),
              queryClient.invalidateQueries({
                queryKey: ["workbench-computer-status", uid, spaceId],
              }),
            ]
          : []),
        queryClient.invalidateQueries({ queryKey: ["managed-desktop"] }),
        queryClient.invalidateQueries({ queryKey: ["thread-snapshot"] }),
      ]);
      if (next.state === "running" && next.managedDesktop?.enabled !== false) {
        if (next.managedDesktop?.enabled || !onOpenComputer) setScreenOpen(true);
        else onOpenComputer(botId);
      }
    },
    onError: () => {
      setActionError("云电脑启动失败，请稍后重试。");
    },
  });

  const stopMutation = useMutation({
    mutationFn: () => stopCall({ botId }),
    onMutate: () => {
      setActionError(null);
    },
    onSuccess: async () => {
      setScreenOpen(false);
      await Promise.allSettled([
        statusQuery.refetch(),
        ...(uid
          ? [
              queryClient.invalidateQueries({ queryKey: ["managed-desktop", uid, spaceId] }),
              queryClient.invalidateQueries({
                queryKey: ["workbench-computer-status", uid, spaceId],
              }),
            ]
          : []),
        queryClient.invalidateQueries({ queryKey: ["managed-desktop"] }),
        queryClient.invalidateQueries({ queryKey: ["thread-snapshot"] }),
      ]);
    },
    onError: () => {
      setActionError("休眠操作未完成，请确认当前无进行中任务后重试。");
    },
  });

  const enableMutation = useMutation({
    mutationFn: () => {
      if (!canManage || supervision) throw new Error("无权开启托管云电脑");
      return setComputerCall({ botId, mode: "team", managedDesktop: true });
    },
    onMutate: () => {
      setActionError(null);
    },
    onSuccess: async () => {
      await Promise.allSettled([
        statusQuery.refetch(),
        ...(uid
          ? [
              queryClient.invalidateQueries({ queryKey: ["managed-desktop", uid, spaceId] }),
              queryClient.invalidateQueries({
                queryKey: ["workbench-computer-status", uid, spaceId],
              }),
            ]
          : []),
        queryClient.invalidateQueries({ queryKey: ["managed-desktop"] }),
        queryClient.invalidateQueries({ queryKey: ["workbench-computer-status"] }),
        queryClient.invalidateQueries({ queryKey: ["thread-snapshot"] }),
      ]);
    },
    onError: () => {
      setActionError("开启托管云电脑失败，请稍后重试或前往能力中心检查配置。");
    },
  });

  if (supervision || statusQuery.isError || !computer || computer.botId !== botId) {
    return null;
  }

  const isBooting =
    !isUserMachine &&
    !isManagedDisabled &&
    (bootMutation.isPending || computer.state === "booting");
  const isSleeping =
    !isUserMachine &&
    !isManagedDisabled &&
    !isBooting &&
    (computer.state === "stopped" || computer.state === "suspended");
  const isError = !isUserMachine && !isManagedDisabled && !isBooting && computer.state === "error";

  const statusText = isManagedDisabled
    ? "已停用"
    : isUserMachine
      ? computer.state === "running"
        ? "本机运行中"
        : computer.state === "error"
          ? "本机异常"
          : "本机设备"
      : isBooting
        ? "启动中"
        : isRunning
          ? "运行中"
          : isSleeping
            ? "休眠中"
            : "异常";

  const statusBadgeClass = isRunning
    ? "border-tone-jade/30 bg-tone-jade/10 text-tone-jade"
    : isBooting
      ? "border-tone-gold/30 bg-tone-gold/10 text-tone-gold"
      : isError
        ? "border-destructive/30 bg-destructive/10 text-destructive"
        : "";

  const previewImage = isRunning ? safePreviewImage(previewQuery.data?.image) : null;

  return (
    <section
      aria-label="Bot 的云电脑"
      data-testid="workbench-computer-card"
      data-computer-mode={isUserMachine ? "user-machine" : "cloud"}
      data-computer-state={isManagedDisabled ? "disabled" : isBooting ? "booting" : computer.state}
      className="space-y-3 rounded-xl border bg-card/85 p-3.5 text-body-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {isUserMachine ? (
            <Laptop aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <Monitor aria-hidden className="size-4 shrink-0 text-tone-jade" />
          )}
          <span className="truncate font-semibold text-foreground">
            {isUserMachine ? "本机设备" : "云电脑"}
          </span>
        </div>
        <Badge
          variant="outline"
          data-testid="workbench-computer-status"
          className={statusBadgeClass}
        >
          {statusText}
        </Badge>
      </div>

      {isUserMachine ? (
        <div
          data-testid="workbench-computer-local-info"
          className="rounded-lg border border-dashed bg-muted/40 px-3 py-2.5 text-label text-muted-foreground"
        >
          <p className="font-medium text-foreground">运行在本机设备</p>
          <p className="mt-1">该 Bot 直接使用本机终端与文件目录，无需云端开机或远程桌面。</p>
        </div>
      ) : isManagedDisabled ? (
        <div
          data-testid="workbench-computer-disabled"
          className="space-y-2.5 rounded-lg border border-dashed bg-muted/40 px-3 py-3 text-center text-label text-muted-foreground"
        >
          <p>
            我的个人托管云电脑已停用，开启后私人空间下所有个人助手将共享同一台云电脑，可随时查看实时桌面。
          </p>
          {canManage && !supervision && (
            <div className="flex flex-col gap-1.5 pt-0.5">
              <Button
                type="button"
                size="sm"
                variant="default"
                data-testid="workbench-computer-enable"
                disabled={enableMutation.isPending}
                onClick={() => enableMutation.mutate()}
                className="w-full"
              >
                <Power aria-hidden className="size-3.5" />
                {enableMutation.isPending ? "开启中…" : "一键开启托管云电脑（私人空间共享）"}
              </Button>
              {inRouter ? (
                <Link
                  to="/w/capability/harness"
                  data-testid="workbench-computer-harness-link"
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border bg-background px-3 text-label font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Link2 aria-hidden className="size-3.5" />
                  去开启 / 绑定本机电脑
                </Link>
              ) : (
                <a
                  href="/w/capability/harness"
                  data-testid="workbench-computer-harness-link"
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border bg-background px-3 text-label font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Link2 aria-hidden className="size-3.5" />
                  去开启 / 绑定本机电脑
                </a>
              )}
            </div>
          )}
        </div>
      ) : isRunning ? (
        <>
          <button
            type="button"
            data-testid="workbench-computer-thumbnail"
            data-state="running"
            aria-label="打开云电脑实时桌面"
            onClick={openDesktop}
            className="group relative block aspect-[16/10] w-full cursor-pointer overflow-hidden rounded-lg border bg-muted/50 text-left focus-visible:outline-2 focus-visible:outline-tone-jade"
          >
            {screenOpen ? (
              <div
                data-testid="workbench-computer-open-placeholder"
                className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-4 text-center text-label text-muted-foreground"
              >
                <Monitor aria-hidden className="size-6 text-tone-jade/80" />
                <span>桌面已在大屏窗口打开</span>
              </div>
            ) : previewImage ? (
              <img
                src={previewImage}
                alt="云电脑桌面缩略图"
                className="h-full w-full object-cover"
                draggable={false}
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-4 text-center text-label text-muted-foreground">
                <Monitor aria-hidden className="size-6 text-tone-jade/80" />
                <span>运行中 · 点击打开实时桌面</span>
              </div>
            )}
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-background px-3 py-1 text-label font-medium text-foreground shadow">
                <Maximize2 aria-hidden className="size-3.5" />
                打开桌面
              </span>
            </span>
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="default"
              data-testid="workbench-computer-open"
              className="flex-1"
              onClick={openDesktop}
            >
              <Monitor aria-hidden className="size-3.5" />
              打开桌面
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="workbench-computer-stop"
              disabled={stopMutation.isPending || computer.controlHolder === "bot"}
              onClick={() => stopMutation.mutate()}
            >
              <PowerOff aria-hidden className="size-3.5" />
              {stopMutation.isPending ? "休眠中…" : "休眠"}
            </Button>
          </div>
        </>
      ) : isBooting ? (
        <div
          data-testid="workbench-computer-thumbnail"
          data-state="booting"
          className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-2 rounded-lg border bg-muted/40 px-4 text-center text-label text-muted-foreground"
        >
          <Spinner aria-hidden className="size-5 motion-reduce:animate-none" />
          <span>云电脑启动中，请稍候…</span>
        </div>
      ) : (
        <>
          {/* 休眠/异常态禁止点击缩略图直接开机，防止误触计费 */}
          <div
            data-testid="workbench-computer-thumbnail"
            data-state={isError ? "error" : "sleeping"}
            className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed bg-muted/40 px-4 text-center text-label text-muted-foreground"
          >
            <Moon aria-hidden className="size-5 text-muted-foreground/80" />
            <span>{isError ? "云电脑上次启动异常" : "云电脑休眠中（点击缩略图不会自动开机）"}</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="workbench-computer-wake"
            className="w-full"
            disabled={bootMutation.isPending}
            onClick={() => bootMutation.mutate()}
          >
            <Play aria-hidden className="size-3.5" />
            {isError ? "重新启动云电脑" : "唤醒并打开"}
          </Button>
        </>
      )}

      {actionError && (
        <p role="alert" className="text-label text-destructive">
          {actionError}
        </p>
      )}

      {screenOpen && (
        <DesktopScreen
          key={botId}
          spaceId={spaceId}
          botId={botId}
          preview
          canControl={!supervision}
          loadScreenUrl={screenUrlCall}
          takeover={takeoverCall}
          release={releaseCall}
          heartbeat={heartbeatCall}
          onControlChange={() => {
            void statusQuery.refetch();
          }}
          close={() => setScreenOpen(false)}
        />
      )}
    </section>
  );
}
