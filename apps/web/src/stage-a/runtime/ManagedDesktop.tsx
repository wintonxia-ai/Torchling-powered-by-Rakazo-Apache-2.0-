import { Badge, Button, SectionHeading } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Hand, Languages, Maximize2, Minimize2, Monitor, Undo2 } from "lucide-react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Notice } from "../../components/Notice";
import { TorchlingModal } from "../../components/TorchlingModal";
import { embeddableScreenUrl, screenIframeSandbox } from "../../lib/computers/computer-screen";
import { mainBotKey } from "../../lib/query/main-bot";
import { spaceQueries } from "../../lib/query/query";
import { rpcForSpace } from "../../lib/query/rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { useKeepAliveActive } from "../../shell-v3/KeepAliveHost";
import { usePersonalBotKind } from "../../shell-v3/workspace-context";
import type { Bot } from "./harness-schemas";

type ManagedBot = Bot & { isMain?: boolean };
type Target = Pick<Bot, "botId" | "spaceId">;
export function ManagedDesktops({ bots, uid }: { bots: readonly ManagedBot[]; uid: string }) {
  const qc = useQueryClient();
  const privateBots = bots.filter((b) => b.spaceKind === "private");
  if (!privateBots.length) return null;
  const directory = qc.getQueryData<{
    uid?: string;
    bots?: ReadonlyArray<{ id: string; isMain?: boolean }>;
  }>(["torchling", "directory", uid]);
  const cachedMainBotId = qc.getQueryData<string | null>(mainBotKey(uid));
  const anchor =
    privateBots.find((b) => b.isMain === true) ??
    privateBots.find(
      (b) =>
        directory?.uid === uid &&
        directory.bots?.some((item) => item.id === b.botId && item.isMain === true) === true,
    ) ??
    privateBots.find((b) => cachedMainBotId !== null && b.botId === cachedMainBotId) ??
    privateBots[0]!;
  return (
    <ManagedDesktop
      key={anchor.spaceId}
      uid={uid}
      botId={anchor.botId}
      spaceId={anchor.spaceId}
      name={anchor.name}
      isMain={anchor.isMain}
      sharedCount={privateBots.length}
    />
  );
}

export function ManagedDesktop({
  uid,
  botId,
  spaceId,
  name,
  isMain,
  sharedCount,
  chat = false,
}: Target & {
  uid: string;
  name?: string;
  isMain?: boolean;
  sharedCount?: number;
  chat?: boolean;
}) {
  const api = rpcForSpace(spaceId);
  const qc = useQueryClient();
  const personalKind = usePersonalBotKind(spaceId, botId);
  const directory = qc.getQueryData<{
    uid?: string;
    bots?: ReadonlyArray<{ id: string; isMain?: boolean }>;
  }>(["torchling", "directory", uid]);
  const cachedMainBotId = qc.getQueryData<string | null>(mainBotKey(uid));
  const resolvedIsMain =
    isMain ??
    (personalKind === "main" ||
      (directory?.uid === uid &&
        directory.bots?.some((item) => item.id === botId && item.isMain === true) === true) ||
      cachedMainBotId === botId);
  const [open, show] = useState(false);
  const slotActive = useKeepAliveActive();
  const status = useQuery({
    queryKey: ["managed-desktop", uid, spaceId, botId],
    queryFn: ({ signal }) => api.computer.status({ botId }, { signal }),
    retry: false,
    gcTime: 0,
    refetchInterval: (q) => (slotActive && q.state.data?.managedDesktop?.enabled ? 15000 : false),
  });
  // Mirror fresh top-bar status reads into the right-rail ComputerCard cache
  // so top-bar "查看实时桌面" and right-rail ComputerCard stay 100% single-source.
  useEffect(() => {
    const data = status.data;
    if (!data || data.botId !== botId) return;
    qc.setQueryData<typeof data | undefined>(
      ["workbench-computer-status", uid, spaceId, botId],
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
  }, [botId, qc, spaceId, status.data, uid]);
  const change = useMutation({
    mutationFn: async (op: "enable" | "disable" | "boot") => {
      if (op !== "boot") {
        const enable = op === "enable";
        await api.bots.setComputer({
          botId,
          mode: "team",
          managedDesktop: enable,
        });
      } else await api.computer.boot({ botId });
    },
    onSettled: async () => {
      const queries = spaceQueries(uid, spaceId);
      const threadQueryKey = queries.threads?.get?.queryKey?.({ input: { botId } });
      const seedQueryKey = queries.bootstrap?.queryKey?.({ input: {} });
      await Promise.allSettled([
        status.refetch(),
        qc.invalidateQueries({ queryKey: ["managed-desktop", uid, spaceId] }),
        qc.invalidateQueries({ queryKey: ["workbench-computer-status", uid, spaceId] }),
        qc.invalidateQueries({ queryKey: ["workbench-computer-status"] }),
        qc.invalidateQueries({ queryKey: ["thread-snapshot"] }),
        ...(threadQueryKey ? [qc.invalidateQueries({ queryKey: threadQueryKey })] : []),
        ...(seedQueryKey ? [qc.invalidateQueries({ queryKey: seedQueryKey })] : []),
      ]);
    },
  });
  const managed = status.data?.managedDesktop;
  if (!managed || status.isError || status.data?.botId !== botId) return null;
  const running = managed.enabled && status.data.state === "running";
  const view = running && (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label="查看实时桌面"
        title="查看实时桌面"
        className={chat ? "h-8 min-w-8 shrink-0 px-1.5 sm:h-9 sm:px-2.5" : undefined}
        onClick={() => show(true)}
      >
        <Monitor aria-hidden />
        <span className={chat ? "@max-lg/workbench:sr-only" : undefined}>查看实时桌面</span>
      </Button>
      {open && (
        <DesktopScreen key={botId} spaceId={spaceId} botId={botId} close={() => show(false)} />
      )}
    </>
  );
  if (chat) return view;
  return (
    <section
      aria-label="托管云电脑"
      className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <SectionHeading variant="heading">
            我的个人托管云电脑（私人空间全助手共享）
          </SectionHeading>
          {resolvedIsMain && (
            <Badge variant="secondary" data-testid="managed-desktop-main-badge">
              主 Bot
            </Badge>
          )}
        </div>
        <p className="break-words text-body-sm text-muted-foreground">
          {sharedCount && sharedCount > 1
            ? `私人空间 ${sharedCount} 个个人助手共享 · `
            : name
              ? `${name} · 私人空间全助手共享 · `
              : "私人空间全助手共享 · "}
          {!managed.enabled
            ? "未开启"
            : running
              ? "运行中"
              : status.data.state === "booting"
                ? "启动中"
                : "已开启，未运行"}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {view}
        {managed.enabled && !running && (
          <Button
            size="sm"
            variant="outline"
            disabled={change.isPending || status.data.state === "booting"}
            onClick={() => change.mutate("boot")}
          >
            启动桌面
          </Button>
        )}
        <Button
          size="sm"
          variant={managed.enabled ? "ghost" : "default"}
          disabled={change.isPending}
          onClick={() => change.mutate(managed.enabled ? "disable" : "enable")}
        >
          {managed.enabled ? "关闭托管云电脑" : "开启托管云电脑"}
        </Button>
      </div>
      {change.isError && <Notice tone="error">操作未完成，请检查电脑是否正在使用后重试。</Notice>}
    </section>
  );
}

const CONTROL_HEARTBEAT_INTERVAL_MS = 30_000;
const DESKTOP_IME_COMMIT_TIMEOUT_MS = 1_500;
export const DESKTOP_IME_TOGGLE_MESSAGE = "torchling:desktop-ime-toggle";
export const DESKTOP_IME_STATE_MESSAGE = "torchling:desktop-ime-state";
export const DESKTOP_IME_COMMIT_MESSAGE = "torchling:desktop-ime-commit";
export const DESKTOP_IME_COMMIT_ACK_MESSAGE = "torchling:desktop-ime-commit-ack";

function isOpaqueSandboxedFrame(iframe: HTMLIFrameElement): boolean {
  const tokens = (iframe.getAttribute("sandbox") ?? "").split(/\s+/).filter(Boolean);
  return tokens.length > 0 && !tokens.includes("allow-same-origin");
}

function isDesktopImeToggleShortcut(event: KeyboardEvent): boolean {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  return event.code === "KeyI" || event.key === "i" || event.key === "I";
}

function parseDesktopImeStateMessage(
  data: unknown,
): { type: typeof DESKTOP_IME_STATE_MESSAGE; open: boolean } | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  if (record.type !== DESKTOP_IME_STATE_MESSAGE || typeof record.open !== "boolean") return null;
  if (!Object.keys(record).every((key) => key === "type" || key === "open")) return null;
  return { type: DESKTOP_IME_STATE_MESSAGE, open: record.open };
}

function parseDesktopImeCommitAckMessage(data: unknown): {
  type: typeof DESKTOP_IME_COMMIT_ACK_MESSAGE;
  ok: boolean;
  count: number;
  requestId?: string;
} | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  if (
    record.type !== DESKTOP_IME_COMMIT_ACK_MESSAGE ||
    typeof record.ok !== "boolean" ||
    typeof record.count !== "number" ||
    !Number.isInteger(record.count) ||
    record.count < 0
  ) {
    return null;
  }
  if (
    !Object.keys(record).every(
      (key) => key === "type" || key === "ok" || key === "count" || key === "requestId",
    )
  ) {
    return null;
  }
  if ("requestId" in record && typeof record.requestId !== "string") return null;
  return typeof record.requestId === "string"
    ? {
        type: DESKTOP_IME_COMMIT_ACK_MESSAGE,
        ok: record.ok,
        count: record.count,
        requestId: record.requestId,
      }
    : { type: DESKTOP_IME_COMMIT_ACK_MESSAGE, ok: record.ok, count: record.count };
}

export function DesktopScreen({
  spaceId,
  botId,
  close,
  preview = true,
  canControl = true,
  loadScreenUrl,
  takeover,
  release,
  heartbeat,
  sendInput,
  onControlChange,
}: Target & {
  close: () => void;
  preview?: boolean;
  /** Whether the viewer is allowed to take interactive control of the desktop. */
  canControl?: boolean;
  loadScreenUrl?: (
    input: { botId: string; viewOnly?: boolean; preview?: boolean },
    options?: { signal?: AbortSignal },
  ) => Promise<{ url: string | null }>;
  takeover?: (input: { botId: string }) => Promise<{ leaseId: string; expiresAt: string }>;
  release?: (input: {
    botId: string;
    reason?: "done" | "skipped";
    leaseId?: string;
  }) => Promise<{ ok: true }>;
  heartbeat?: (input: { botId: string }) => Promise<{ ok: true }>;
  sendInput?: (input: {
    botId: string;
    kind: "key" | "pointer" | "clipboard" | "scroll";
    payload: Record<string, unknown>;
  }) => Promise<{ ok: true }>;
  onControlChange?: (controlling: boolean) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const imeInputRef = useRef<HTMLInputElement>(null);
  const imeComposingRef = useRef(false);
  const imeRequestSeqRef = useRef(0);
  const pendingImeCommitRef = useRef<{
    requestId: string;
    resolve: (committed: boolean) => void;
    timer: number;
  } | null>(null);
  const leaseIdRef = useRef<string | undefined>(undefined);
  const controllingRef = useRef(false);
  const loadScreenUrlRef = useRef(loadScreenUrl);
  loadScreenUrlRef.current = loadScreenUrl;
  const takeoverRef = useRef(takeover);
  takeoverRef.current = takeover;
  const releaseRef = useRef(release);
  releaseRef.current = release;
  const heartbeatRef = useRef(heartbeat);
  heartbeatRef.current = heartbeat;
  const sendInputRef = useRef(sendInput);
  sendInputRef.current = sendInput;
  const onControlChangeRef = useRef(onControlChange);
  onControlChangeRef.current = onControlChange;
  const [controlling, setControlling] = useState(false);
  const [controlBusy, setControlBusy] = useState(false);
  const [controlError, setControlError] = useState<string | null>(null);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [imeOpen, setImeOpen] = useState(false);
  const [imeText, setImeText] = useState("");
  const [imeSending, setImeSending] = useState(false);
  const [imeError, setImeError] = useState<string | null>(null);
  const [frame, setFrame] = useState<string | null>();

  controllingRef.current = controlling;

  const releaseControl = useCallback(
    async (leaseId?: string) => {
      const releaseFn =
        releaseRef.current ?? ((input) => rpcForSpace(spaceId).computer.release(input));
      await releaseFn({ botId, reason: "done", ...(leaseId ? { leaseId } : {}) });
    },
    [botId, spaceId],
  );

  // One view-only or control ticket per mode switch. No navigation, query cache, storage or diagnostics.
  // Keep RPC callbacks in refs so Proxy method identity changes on parent re-renders never abort or reset the iframe.
  useEffect(() => {
    const request = new AbortController();
    const signal = request.signal;
    setFrame(undefined);
    const readScreen =
      loadScreenUrlRef.current ??
      ((input, options) => rpcForSpace(spaceId).computer.screenUrl(input, options));
    const viewOnly = !controlling;
    void readScreen({ botId, viewOnly, preview: viewOnly ? preview : false }, { signal })
      .then(({ url }) => {
        if (signal.aborted) return;
        const src = embeddableScreenUrl(url);
        const parsed = src ? new URL(src, window.location.origin) : null;
        const allowedPath = controlling
          ? Boolean(
              parsed?.pathname.startsWith("/novnc/session/control/") ||
                parsed?.pathname.startsWith("/novnc/session/view/"),
            )
          : Boolean(parsed?.pathname.startsWith("/novnc/session/view/"));
        setFrame(
          parsed && parsed.origin === window.location.origin && allowedPath ? parsed.href : null,
        );
      })
      .catch(() => {
        if (!signal.aborted) setFrame(null);
      });
    return () => request.abort();
  }, [spaceId, botId, preview, controlling]);

  // Keep the active human control lease alive while controlling.
  useEffect(() => {
    if (!controlling) return;
    const timer = window.setInterval(() => {
      const beat =
        heartbeatRef.current ?? ((input) => rpcForSpace(spaceId).computer.heartbeat(input));
      void beat({ botId }).catch(() => undefined);
    }, CONTROL_HEARTBEAT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [botId, controlling, spaceId]);

  // Keep browser Fullscreen API state synchronized when user exits via Escape.
  useEffect(() => {
    const syncNativeFullscreen = () => {
      const activeEl = document.fullscreenElement;
      if (!activeEl) {
        setIsFullScreen(false);
      } else if (panelRef.current && activeEl === panelRef.current) {
        setIsFullScreen(true);
      }
    };
    document.addEventListener("fullscreenchange", syncNativeFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", syncNativeFullscreen);
      if (panelRef.current && document.fullscreenElement === panelRef.current) {
        void document.exitFullscreen?.().catch(() => undefined);
      }
    };
  }, []);

  const settlePendingImeCommit = useCallback((committed: boolean) => {
    const pending = pendingImeCommitRef.current;
    if (!pending) return;
    pendingImeCommitRef.current = null;
    window.clearTimeout(pending.timer);
    pending.resolve(committed);
  }, []);

  // Reset IME bar state whenever control ends or a new noVNC frame loads.
  useEffect(() => {
    if (!controlling || !frame) {
      setImeOpen(false);
      setImeText("");
      setImeError(null);
      setImeSending(false);
      imeComposingRef.current = false;
      settlePendingImeCommit(false);
    }
  }, [controlling, frame, settlePendingImeCommit]);

  // Clear any pending iframe commit timer on unmount.
  useEffect(() => {
    return () => {
      settlePendingImeCommit(false);
    };
  }, [settlePendingImeCommit]);

  // Focus the native parent Chinese IME input whenever the bar opens.
  useEffect(() => {
    if (!imeOpen) return;
    imeInputRef.current?.focus();
  }, [imeOpen]);

  // Support Alt+I shortcut inside the parent desktop modal to toggle the Chinese IME bar.
  useEventListener(canControl && controlling && frame ? window : null, "keydown", (event) => {
    if (!isDesktopImeToggleShortcut(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setImeOpen((prev) => !prev);
  });

  // Receive strictly validated IME state and commit-ack messages from the controlled noVNC iframe.
  useEventListener(controlling && frame ? window : null, "message", (event) => {
    const iframe = iframeRef.current;
    if (!iframe?.contentWindow || event.source !== iframe.contentWindow) return;
    if (!frame) return;
    let parsedFrame: URL;
    try {
      parsedFrame = new URL(frame, window.location.origin);
    } catch {
      return;
    }
    if (parsedFrame.origin !== window.location.origin) return;
    const opaqueSandbox = isOpaqueSandboxedFrame(iframe);
    const originAllowed =
      event.origin === window.location.origin || (opaqueSandbox && event.origin === "null");
    if (!originAllowed) return;
    const ack = parseDesktopImeCommitAckMessage(event.data);
    if (ack) {
      const pending = pendingImeCommitRef.current;
      if (pending && (!ack.requestId || ack.requestId === pending.requestId)) {
        settlePendingImeCommit(ack.ok && ack.count > 0);
      }
      return;
    }
    const message = parseDesktopImeStateMessage(event.data);
    if (!message) return;
    setImeOpen(message.open);
  });

  function resolveValidatedFrameOrigin(): {
    iframe: HTMLIFrameElement;
    targetOrigin: string;
  } | null {
    if (!controlling || !frame) return null;
    const iframe = iframeRef.current;
    if (!iframe?.contentWindow) return null;
    let parsedFrame: URL;
    try {
      parsedFrame = new URL(frame, window.location.origin);
    } catch {
      return null;
    }
    if (
      parsedFrame.origin !== window.location.origin ||
      !parsedFrame.pathname.startsWith("/novnc/session/")
    ) {
      return null;
    }
    // Opaque-origin sandboxed noVNC frames ("allow-scripts allow-pointer-lock") cannot receive
    // postMessage with a concrete targetOrigin; desktop-ime.js still strictly enforces
    // trusted host origin + event.source === window.parent.
    const targetOrigin = isOpaqueSandboxedFrame(iframe) ? "*" : parsedFrame.origin;
    return { iframe, targetOrigin };
  }

  function restoreScreenFocus() {
    const target = resolveValidatedFrameOrigin();
    if (!target) return;
    target.iframe.focus?.();
    try {
      target.iframe.contentWindow?.postMessage({ rakazoScreenFocus: true }, target.targetOrigin);
    } catch {
      // Ignore cross-frame focus handoff errors.
    }
  }

  function closeDesktopImeBar() {
    imeComposingRef.current = false;
    setImeError(null);
    setImeOpen(false);
    restoreScreenFocus();
  }

  function toggleDesktopIme() {
    if (!controlling || !frame) return;
    if (imeOpen) {
      closeDesktopImeBar();
    } else {
      setImeError(null);
      setImeOpen(true);
    }
  }

  function commitTextViaIframe(text: string): Promise<boolean> {
    const target = resolveValidatedFrameOrigin();
    if (!target?.iframe.contentWindow) return Promise.resolve(false);
    settlePendingImeCommit(false);
    imeRequestSeqRef.current += 1;
    const requestId = `ime-${imeRequestSeqRef.current}`;
    return new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => {
        if (pendingImeCommitRef.current?.requestId === requestId) {
          pendingImeCommitRef.current = null;
          resolve(false);
        }
      }, DESKTOP_IME_COMMIT_TIMEOUT_MS);
      pendingImeCommitRef.current = { requestId, resolve, timer };
      try {
        target.iframe.contentWindow?.postMessage(
          { type: DESKTOP_IME_COMMIT_MESSAGE, text, requestId },
          target.targetOrigin,
        );
      } catch {
        settlePendingImeCommit(false);
      }
    });
  }

  async function submitDesktopImeText() {
    if (!controlling || !frame || imeSending) return;
    const text = imeText;
    if (!text) return;
    setImeSending(true);
    setImeError(null);
    let delivered = false;
    try {
      const inputFn =
        sendInputRef.current ?? ((payload) => rpcForSpace(spaceId).computer.input(payload));
      await inputFn({
        botId,
        kind: "clipboard",
        payload: { text },
      });
      delivered = true;
    } catch {
      delivered = await commitTextViaIframe(text);
    } finally {
      setImeSending(false);
    }
    if (delivered) {
      setImeText((current) => (current === text ? "" : current));
      imeInputRef.current?.focus();
    } else {
      setImeError("发送失败，请确认云电脑已聚焦输入框后重试。");
      imeInputRef.current?.focus();
    }
  }

  function handleImeInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    const isImeBusy =
      imeComposingRef.current || Boolean(event.nativeEvent?.isComposing) || event.keyCode === 229;
    if (event.key === "Enter") {
      if (isImeBusy) return;
      event.preventDefault();
      event.stopPropagation();
      void submitDesktopImeText();
      return;
    }
    if (event.key === "Escape") {
      // Stop Escape from bubbling to TorchlingModal so cancelling IME or closing the bar
      // never closes the remote desktop window.
      event.stopPropagation();
      if (isImeBusy) return;
      event.preventDefault();
      closeDesktopImeBar();
    }
  }

  // Always hand control back to the assistant if the modal unmounts while controlling.
  useEffect(() => {
    return () => {
      if (controllingRef.current) {
        const leaseId = leaseIdRef.current;
        leaseIdRef.current = undefined;
        controllingRef.current = false;
        void releaseControl(leaseId).catch(() => undefined);
      }
    };
  }, [releaseControl]);

  async function toggleControl() {
    if (!canControl || controlBusy) return;
    setControlBusy(true);
    setControlError(null);
    try {
      if (!controlling) {
        const takeoverFn =
          takeoverRef.current ?? ((input) => rpcForSpace(spaceId).computer.takeover(input));
        const lease = await takeoverFn({ botId });
        leaseIdRef.current = lease?.leaseId;
        setControlling(true);
        onControlChangeRef.current?.(true);
      } else {
        const leaseId = leaseIdRef.current;
        await releaseControl(leaseId);
        leaseIdRef.current = undefined;
        setControlling(false);
        onControlChangeRef.current?.(false);
      }
    } catch {
      setControlError(
        controlling ? "交还控制权失败，请稍后重试。" : "接管控制失败，请确认当前无冲突操作后重试。",
      );
    } finally {
      setControlBusy(false);
    }
  }

  function toggleFullScreen() {
    if (!isFullScreen) {
      setIsFullScreen(true);
      const target = panelRef.current;
      if (target && typeof target.requestFullscreen === "function") {
        void Promise.resolve(target.requestFullscreen()).catch(() => undefined);
      }
    } else {
      setIsFullScreen(false);
      if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
        void Promise.resolve(document.exitFullscreen()).catch(() => undefined);
      }
    }
  }

  function handleClose() {
    if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
      void Promise.resolve(document.exitFullscreen()).catch(() => undefined);
    }
    if (controllingRef.current) {
      const leaseId = leaseIdRef.current;
      leaseIdRef.current = undefined;
      controllingRef.current = false;
      void releaseControl(leaseId).catch(() => undefined);
      onControlChangeRef.current?.(false);
    }
    close();
  }

  return (
    <TorchlingModal
      title="托管云电脑 · 实时桌面"
      size="desktop"
      layout="reader"
      fullScreen={isFullScreen}
      panelRef={panelRef}
      testId="managed-desktop-modal"
      headerTestId="managed-desktop-header"
      badge={
        <Badge
          variant={controlling ? "default" : "outline"}
          data-testid="desktop-control-status"
          className={
            controlling
              ? "bg-blue-600 text-white hover:bg-blue-600"
              : "border-tone-jade/30 bg-tone-jade/10 text-tone-jade"
          }
        >
          {controlling ? "人工接管中" : "只读旁观中"}
        </Badge>
      }
      actions={
        <>
          {canControl && (
            <Button
              type="button"
              size="sm"
              variant={controlling ? "secondary" : "default"}
              data-testid="desktop-control-toggle"
              disabled={controlBusy}
              onClick={() => void toggleControl()}
              className={
                controlling ? "shrink-0" : "shrink-0 bg-blue-600 text-white hover:bg-blue-700"
              }
            >
              {controlling ? (
                <>
                  <Undo2 aria-hidden className="size-3.5" />
                  {controlBusy ? "交还中…" : "交还助手"}
                </>
              ) : (
                <>
                  <Hand aria-hidden className="size-3.5" />
                  {controlBusy ? "接管中…" : "接管控制"}
                </>
              )}
            </Button>
          )}
          {canControl && controlling && (
            <Button
              type="button"
              size="sm"
              variant={imeOpen ? "default" : "outline"}
              data-testid="desktop-ime-toggle-btn"
              aria-pressed={imeOpen}
              aria-expanded={imeOpen}
              aria-label="中文输入"
              title="切换云电脑中文输入条 (Alt+I)"
              disabled={!frame}
              onClick={toggleDesktopIme}
              className="shrink-0"
            >
              <Languages aria-hidden className="size-3.5" />
              中文输入
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="desktop-fullscreen-toggle"
            aria-pressed={isFullScreen}
            aria-label={isFullScreen ? "退出全屏" : "全屏"}
            onClick={toggleFullScreen}
            className="shrink-0"
          >
            {isFullScreen ? (
              <>
                <Minimize2 aria-hidden className="size-3.5" />
                退出全屏
              </>
            ) : (
              <>
                <Maximize2 aria-hidden className="size-3.5" />
                全屏
              </>
            )}
          </Button>
        </>
      }
      onClose={handleClose}
    >
      {controlling && (
        <div
          data-testid="desktop-control-banner"
          role="status"
          className="flex shrink-0 items-center justify-between gap-2 border-b bg-blue-500/10 px-4 py-1.5 text-label text-blue-700 dark:text-blue-300"
        >
          <span>
            你正在操控云电脑，助手已暂停操作并避让；完成后点击「交还助手」即可继续自动执行。
          </span>
        </div>
      )}
      {canControl && controlling && imeOpen && (
        <section
          data-testid="desktop-ime-bar"
          aria-label="云电脑中文输入条"
          className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-amber-50/90 px-4 py-2 dark:bg-amber-950/30"
        >
          <input
            ref={imeInputRef}
            type="text"
            data-testid="desktop-ime-input"
            value={imeText}
            disabled={imeSending}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="输入中文后按 Enter 发送到云电脑当前焦点框…"
            aria-label="云电脑中文输入内容"
            className="h-8 min-w-[200px] flex-1 rounded-md border border-input bg-background px-3 text-body-sm text-foreground shadow-xs outline-none focus-visible:border-amber-500 focus-visible:ring-2 focus-visible:ring-amber-500/25"
            onChange={(event) => {
              setImeText(event.target.value);
              if (imeError) setImeError(null);
            }}
            onCompositionStart={() => {
              imeComposingRef.current = true;
            }}
            onCompositionEnd={() => {
              imeComposingRef.current = false;
            }}
            onKeyDown={handleImeInputKeyDown}
          />
          <Button
            type="button"
            size="sm"
            data-testid="desktop-ime-send-btn"
            disabled={imeSending || imeText.length === 0}
            onClick={() => void submitDesktopImeText()}
            className="shrink-0"
          >
            {imeSending ? "发送中…" : "发送到云电脑"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="desktop-ime-close-btn"
            aria-label="收起中文输入条"
            onClick={closeDesktopImeBar}
            className="shrink-0"
          >
            收起
          </Button>
          {imeError && (
            <span
              role="alert"
              data-testid="desktop-ime-error"
              className="w-full text-label text-destructive"
            >
              {imeError}
            </span>
          )}
        </section>
      )}
      {controlError && (
        <div
          role="alert"
          className="shrink-0 border-b bg-destructive/10 px-4 py-1.5 text-label text-destructive"
        >
          {controlError}
        </div>
      )}
      {frame ? (
        <div className="relative flex min-h-0 w-full flex-1 bg-black">
          <iframe
            ref={iframeRef}
            title={controlling ? "实时桌面（人工接管中）" : "只读实时桌面"}
            data-testid="managed-desktop-iframe"
            className="h-full min-h-0 w-full flex-1 border-0"
            referrerPolicy="no-referrer"
            sandbox={screenIframeSandbox(frame)}
            src={frame}
          />
        </div>
      ) : (
        <div className="flex min-h-0 w-full flex-1 items-center justify-center p-6">
          <p role="status" className="text-body-sm text-muted-foreground">
            {frame === null ? "暂时无法连接桌面，请关闭后重试。" : "正在连接桌面…"}
          </p>
        </div>
      )}
    </TorchlingModal>
  );
}
