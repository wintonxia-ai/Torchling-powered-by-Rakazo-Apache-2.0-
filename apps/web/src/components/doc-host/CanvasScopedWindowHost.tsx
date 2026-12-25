import type { CanvasHandoffBlock } from "@rakazo/contracts";
import { isSafeThumbnailUrl, isStrictHttpsUrl } from "@rakazo/contracts/dual-mode";
import { Button } from "@rakazo/ui-web";
import {
  AlertTriangle,
  Layers,
  Maximize2,
  PanelRight,
  RefreshCw,
  ShieldAlert,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { watch } from "../../stage-a/live/transport";
import { TorchlingModal } from "../TorchlingModal";

const LEGACY_BRAND_RE_PART = ["Living", "Nexus"].join("\\s+");
const INTERNAL_CODE_RE = new RegExp(
  [
    "\\bmat_l[123]\\b",
    "\\bdoc_(?:draft|checked|issued)\\b",
    "\\bgate_(?:model|rules|human)\\b",
    "\\bPOISON_[A-Z0-9_]+\\b",
    "\\bL[123]\\b",
    `\\b${LEGACY_BRAND_RE_PART}\\b`,
  ].join("|"),
  "gi",
);

export const SCOPED_WINDOW_DEFAULT_EXCHANGE_TTL_SEC = 30;
export const SCOPED_WINDOW_DEFAULT_SESSION_TTL_SEC = 900;
export const SCOPED_WINDOW_FALLBACK_MODE = "readonly_keep_draft" as const;

const consumedExchangeCodes = new Set<string>();

export type ExchangeCodeConsumeResult =
  | { ok: true }
  | { ok: false; reason: "invalid" | "expired" | "replayed" };

/**
 * Enforces single-use, bounded-TTL consumption of the 30s `exchange_code` in memory only.
 * The code is never written to URLs, browser history, localStorage, or sessionStorage.
 */
export function consumeScopedWindowExchangeCode(
  code: string | undefined,
  issuedAtMs: number,
  ttlSec = SCOPED_WINDOW_DEFAULT_EXCHANGE_TTL_SEC,
  nowMs = Date.now(),
): ExchangeCodeConsumeResult {
  if (typeof code !== "string" || code.trim().length < 16) {
    return { ok: false, reason: "invalid" };
  }
  const normalized = code.trim();
  if (consumedExchangeCodes.has(normalized)) {
    return { ok: false, reason: "replayed" };
  }
  const effectiveTtlMs =
    Math.max(1, Math.min(ttlSec, SCOPED_WINDOW_DEFAULT_EXCHANGE_TTL_SEC)) * 1000;
  if (nowMs - issuedAtMs > effectiveTtlMs) {
    return { ok: false, reason: "expired" };
  }
  consumedExchangeCodes.add(normalized);
  return { ok: true };
}

export function resetConsumedExchangeCodes(): void {
  consumedExchangeCodes.clear();
}

export function isSafeCanvasThumbnail(url: unknown): url is string {
  if (typeof url !== "string" || !isSafeThumbnailUrl(url)) return false;
  try {
    const parsed = new URL(url);
    const decodedPath = decodeURIComponent(parsed.pathname).toLowerCase();
    if (decodedPath.endsWith(".svg") || decodedPath.endsWith(".svgz")) return false;
    return true;
  } catch {
    return false;
  }
}

export function sanitizeCanvasText(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value
    .replace(INTERNAL_CODE_RE, "")
    .replace(/[（(]\s*[)）]/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s:：,，;；\-—/|]+|[\s:：,，;；\-—/|]+$/g, "")
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

function normalizeOrigin(value?: string): string | null {
  if (!value) return null;
  try {
    const origin = new URL(value).origin;
    return origin && origin !== "null" ? origin : null;
  } catch {
    return null;
  }
}

/**
 * Returns true when `targetUrl` resolves to the same origin as the current Torchling host.
 * Same-origin pages must NEVER be embedded inside an iframe with `allow-same-origin`.
 */
export function isSameOriginAsTorchling(targetUrl?: string, currentOrigin?: string): boolean {
  const targetOrigin = normalizeOrigin(targetUrl);
  if (!targetOrigin) return false;
  const hostOrigin = normalizeOrigin(
    currentOrigin ??
      (typeof window !== "undefined" && window.location ? window.location.origin : undefined),
  );
  if (!hostOrigin) return false;
  return targetOrigin === hostOrigin;
}

/**
 * Builds a sanitized `mode=scoped-window` iframe URL that strictly strips any `exchange_code`,
 * `code`, `token`, or hash fragment so one-time secrets never appear in URLs or history, and
 * rejects any URL sharing the Torchling host origin (P2-3 cross-origin conservation).
 */
export function buildScopedWindowIframeUrl(
  canvasUrlOrOrigin?: string,
  currentOrigin?: string,
): string | null {
  if (!canvasUrlOrOrigin || !isStrictHttpsUrl(canvasUrlOrOrigin)) return null;
  if (isSameOriginAsTorchling(canvasUrlOrOrigin, currentOrigin)) return null;
  try {
    const parsed = new URL(canvasUrlOrOrigin);
    parsed.hash = "";
    parsed.searchParams.delete("exchange_code");
    parsed.searchParams.delete("code");
    parsed.searchParams.delete("token");
    parsed.searchParams.set("mode", "scoped-window");
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Monotonic `rev` merge helper: stale or duplicate revisions (`incoming.rev <= current.rev`)
 * for the same `bindingId` are idempotently ignored.
 */
export function mergeMonotonicCanvasHandoff(
  current: CanvasHandoffBlock,
  incoming: Partial<CanvasHandoffBlock> & { rev?: number },
): CanvasHandoffBlock {
  if (incoming.bindingId && incoming.bindingId !== current.bindingId) {
    return {
      ...current,
      ...incoming,
      kind: "canvas_handoff",
    };
  }
  if (typeof incoming.rev !== "number" || !Number.isInteger(incoming.rev)) {
    return current;
  }
  if (incoming.rev <= current.rev) {
    return current;
  }
  return {
    ...current,
    ...incoming,
    kind: "canvas_handoff",
    rev: incoming.rev,
  };
}

export type CanvasSnapshotFetcher = (
  bindingId: string,
  signal: AbortSignal,
) => Promise<Partial<CanvasHandoffBlock> | null>;

export type CanvasExchangeHandler = (payload: {
  mode: "scoped-window";
  bindingId: string;
  canvasUrl: string;
  exchangeCode: string;
}) => Promise<{ ok: boolean; reason?: string }>;

export type CanvasScopedWindowHostProps = {
  handoff: CanvasHandoffBlock;
  surface?: "pane" | "modal";
  canvasUrl?: string;
  exchangeCode?: string;
  exchangeCodeIssuedAtMs?: number;
  exchangeCodeTtlSec?: number;
  sessionTtlSec?: number;
  threadId?: string;
  initialReadonlyReason?: string;
  onClose: () => void;
  onExpandModal?: () => void;
  onBackToDetails?: () => void;
  onHandoffUpdate?: (next: CanvasHandoffBlock) => void;
  onRefreshSnapshot?: CanvasSnapshotFetcher;
  onExchangeCode?: CanvasExchangeHandler;
};

/**
 * Parses M2 `GET /api/v1/dual-mode/bindings/:bindingId/snapshot` (`{ ok: true, snapshot: { ... } }`)
 * into a `Partial<CanvasHandoffBlock>` while keeping backward compatibility with `data.handoff ?? data`.
 */
export function parseDualModeSnapshotResponse(data: unknown): Partial<CanvasHandoffBlock> | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  if (record.snapshot && typeof record.snapshot === "object" && !Array.isArray(record.snapshot)) {
    const snap = record.snapshot as Record<string, unknown>;
    const rev =
      typeof snap.latestRev === "number" && Number.isInteger(snap.latestRev)
        ? snap.latestRev
        : typeof snap.rev === "number" && Number.isInteger(snap.rev)
          ? snap.rev
          : undefined;
    const summary =
      typeof snap.humanPatchSummary === "string"
        ? snap.humanPatchSummary
        : typeof snap.summary === "string"
          ? snap.summary
          : undefined;
    const rawThumb =
      typeof snap.thumbnailRef === "string"
        ? snap.thumbnailRef
        : typeof snap.thumbnailUrl === "string"
          ? snap.thumbnailUrl
          : undefined;
    const thumbnailUrl = rawThumb && isSafeCanvasThumbnail(rawThumb) ? rawThumb : undefined;
    const jobStatus =
      snap.jobStatus === "queued" ||
      snap.jobStatus === "running" ||
      snap.jobStatus === "succeeded" ||
      snap.jobStatus === "failed"
        ? snap.jobStatus
        : undefined;
    const progressPct =
      typeof snap.progressPct === "number" && snap.progressPct >= 0 && snap.progressPct <= 100
        ? snap.progressPct
        : undefined;
    const terminal = typeof snap.terminal === "boolean" ? snap.terminal : undefined;
    return {
      ...(typeof snap.bindingId === "string" ? { bindingId: snap.bindingId } : {}),
      ...(typeof snap.resourceId === "string" ? { resourceId: snap.resourceId } : {}),
      ...(typeof snap.resourceType === "string" ? { resourceType: snap.resourceType } : {}),
      ...(rev !== undefined ? { rev } : {}),
      ...(summary !== undefined ? { summary } : {}),
      ...(typeof snap.statusBadge === "string" ? { statusBadge: snap.statusBadge } : {}),
      ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
      ...(typeof snap.jobId === "string" ? { jobId: snap.jobId } : {}),
      ...(jobStatus !== undefined ? { jobStatus } : {}),
      ...(progressPct !== undefined ? { progressPct } : {}),
      ...(terminal !== undefined ? { terminal } : {}),
    };
  }
  if (record.handoff && typeof record.handoff === "object" && !Array.isArray(record.handoff)) {
    return record.handoff as Partial<CanvasHandoffBlock>;
  }
  return record as Partial<CanvasHandoffBlock>;
}

async function defaultFetchSnapshot(
  bindingId: string,
  signal: AbortSignal,
): Promise<Partial<CanvasHandoffBlock> | null> {
  const response = await fetch(
    `/api/v1/dual-mode/bindings/${encodeURIComponent(bindingId)}/snapshot`,
    {
      method: "GET",
      credentials: "same-origin",
      signal,
    },
  );
  if (response.status === 401 || response.status === 403) {
    throw new Error("ACL_REVOKED");
  }
  if (!response.ok) return null;
  const data = (await response.json()) as unknown;
  return parseDualModeSnapshotResponse(data);
}

export function CanvasScopedWindowHost({
  handoff,
  surface = "modal",
  canvasUrl,
  exchangeCode,
  exchangeCodeIssuedAtMs,
  exchangeCodeTtlSec = SCOPED_WINDOW_DEFAULT_EXCHANGE_TTL_SEC,
  sessionTtlSec = SCOPED_WINDOW_DEFAULT_SESSION_TTL_SEC,
  initialReadonlyReason,
  onClose,
  onExpandModal,
  onBackToDetails,
  onHandoffUpdate,
  onRefreshSnapshot,
  onExchangeCode,
}: CanvasScopedWindowHostProps) {
  const isPane = surface === "pane";
  const [displayed, setDisplayed] = useState<CanvasHandoffBlock>(handoff);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const [readonlyReason, setReadonlyReason] = useState<string | null>(
    initialReadonlyReason ?? null,
  );
  const [exchangeState, setExchangeState] = useState<"idle" | "ready" | "degraded">(
    initialReadonlyReason ? "degraded" : "idle",
  );

  const displayedRef = useRef(displayed);
  displayedRef.current = displayed;
  const issuedAtRef = useRef(exchangeCodeIssuedAtMs ?? Date.now());
  const sessionDeadlineRef = useRef(Date.now() + Math.max(1, sessionTtlSec) * 1000);
  const onHandoffUpdateRef = useRef(onHandoffUpdate);
  onHandoffUpdateRef.current = onHandoffUpdate;
  const onRefreshSnapshotRef = useRef(onRefreshSnapshot);
  onRefreshSnapshotRef.current = onRefreshSnapshot;
  const onExchangeCodeRef = useRef(onExchangeCode);
  onExchangeCodeRef.current = onExchangeCode;

  // Monotonic rev guard when parent passes updated props.
  useEffect(() => {
    setDisplayed((prev) => {
      if (handoff.bindingId !== prev.bindingId) {
        setThumbnailFailed(false);
        return handoff;
      }
      return mergeMonotonicCanvasHandoff(prev, handoff);
    });
  }, [handoff]);

  const effectiveTargetUrl = canvasUrl ?? displayed.canvasOrigin;
  const sameOriginBlocked = useMemo(
    () => Boolean(effectiveTargetUrl && isSameOriginAsTorchling(effectiveTargetUrl)),
    [effectiveTargetUrl],
  );
  const iframeSrc = useMemo(
    () => buildScopedWindowIframeUrl(effectiveTargetUrl),
    [effectiveTargetUrl],
  );
  const expectedOrigin = useMemo(() => {
    if (!iframeSrc) return null;
    try {
      return new URL(iframeSrc).origin;
    } catch {
      return null;
    }
  }, [iframeSrc]);

  const enterReadonlyFallback = useCallback((reason: string) => {
    setReadonlyReason((prev) => prev ?? reason);
    setExchangeState("degraded");
  }, []);

  // One-time in-memory exchange_code consumption (never persisted in URL/history/storage).
  useEffect(() => {
    if (!exchangeCode) {
      if (!initialReadonlyReason) setExchangeState("ready");
      return;
    }
    const consumed = consumeScopedWindowExchangeCode(
      exchangeCode,
      exchangeCodeIssuedAtMs ?? issuedAtRef.current,
      exchangeCodeTtlSec,
    );
    if (!consumed.ok) {
      enterReadonlyFallback(
        consumed.reason === "replayed"
          ? "一次性画布票据已使用，无法重放；当前已切换为只读保护模式（本地草稿已保留）。"
          : "画布换票已超过 30 秒有效期，当前已切换为只读保护模式（本地草稿已保留）。",
      );
      return;
    }
    const handler = onExchangeCodeRef.current;
    if (!handler || !iframeSrc) {
      setExchangeState("ready");
      return;
    }
    let cancelled = false;
    void handler({
      mode: "scoped-window",
      bindingId: displayedRef.current.bindingId,
      canvasUrl: iframeSrc,
      exchangeCode,
    })
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          enterReadonlyFallback(
            res.reason ?? "画布会话校验失败，当前已切换为只读保护模式（本地草稿已保留）。",
          );
          return;
        }
        sessionDeadlineRef.current = Date.now() + Math.max(1, sessionTtlSec) * 1000;
        setExchangeState("ready");
      })
      .catch(() => {
        if (!cancelled) {
          enterReadonlyFallback("画布会话连接中断，当前已切换为只读保护模式（本地草稿已保留）。");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    exchangeCode,
    exchangeCodeIssuedAtMs,
    exchangeCodeTtlSec,
    iframeSrc,
    initialReadonlyReason,
    sessionTtlSec,
    enterReadonlyFallback,
  ]);

  // Sliding session expiry timer -> immediate readonly_keep_draft fallback.
  useEffect(() => {
    if (readonlyReason) return;
    const ttlMs = Math.max(10, sessionTtlSec * 1000);
    sessionDeadlineRef.current = Date.now() + ttlMs;
    const timer = window.setTimeout(() => {
      enterReadonlyFallback("画布会话已超时，当前已切换为只读保护模式（本地草稿已保留）。");
    }, ttlMs);
    return () => window.clearTimeout(timer);
  }, [sessionTtlSec, readonlyReason, enterReadonlyFallback]);

  // Live permission revocation listener -> immediate readonly_keep_draft fallback.
  useEffect(() => {
    const unsubscribe = watch((event) => {
      if (event === "revoked") {
        enterReadonlyFallback("当前访问权限已撤销，已切换为只读保护模式（本地草稿已保留）。");
      }
    });
    return unsubscribe;
  }, [enterReadonlyFallback]);

  // Strict origin-checked postMessage handler from scoped-window iframe.
  useEffect(() => {
    if (!expectedOrigin) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== expectedOrigin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== "object") return;
      if (data.type === "dual-mode:session_expired" || data.type === "dual-mode:acl_revoked") {
        enterReadonlyFallback(
          "画布会话已失效或权限已变更，已切换为只读保护模式（本地草稿已保留）。",
        );
      } else if (data.type === "dual-mode:canvas_saved" && typeof data.rev === "number") {
        const next = mergeMonotonicCanvasHandoff(displayedRef.current, {
          rev: data.rev,
          ...(typeof data.summary === "string" ? { summary: data.summary } : {}),
          ...(typeof data.statusBadge === "string" ? { statusBadge: data.statusBadge } : {}),
        });
        if (next.rev > displayedRef.current.rev) {
          setDisplayed(next);
          onHandoffUpdateRef.current?.(next);
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [expectedOrigin, enterReadonlyFallback]);

  const refreshSnapshot = useCallback(async () => {
    setRefreshing(true);
    setRefreshNotice(null);
    const controller = new AbortController();
    try {
      const fetcher = onRefreshSnapshotRef.current ?? defaultFetchSnapshot;
      const latest = await fetcher(displayedRef.current.bindingId, controller.signal);
      if (latest) {
        const merged = mergeMonotonicCanvasHandoff(displayedRef.current, latest);
        if (merged.rev > displayedRef.current.rev) {
          setDisplayed(merged);
          onHandoffUpdateRef.current?.(merged);
          setRefreshNotice(`已更新至版本 v${merged.rev}`);
        } else {
          setRefreshNotice(`当前已是最新快照（v${displayedRef.current.rev}）`);
        }
      } else {
        setRefreshNotice(`当前已是最新快照（v${displayedRef.current.rev}）`);
      }
    } catch (error) {
      if (error instanceof Error && error.message === "ACL_REVOKED") {
        enterReadonlyFallback("当前访问权限已撤销，已切换为只读保护模式（本地草稿已保留）。");
      } else {
        setRefreshNotice("刷新快照暂未响应，已保留当前快照。");
      }
    } finally {
      setRefreshing(false);
    }
  }, [enterReadonlyFallback]);

  const title = sanitizeCanvasText(displayed.title, "画布协同任务");
  const summary = sanitizeCanvasText(displayed.summary, "暂无摘要");
  const statusBadge = sanitizeCanvasText(
    displayed.statusBadge,
    displayed.terminal ? "已收口完成" : "处理中",
  );
  const anchorLabel = sanitizeCanvasText(displayed.anchorLabel, "当前画布视图");
  const canRenderThumb = !thumbnailFailed && isSafeCanvasThumbnail(displayed.thumbnailUrl);
  const isReadonly = Boolean(readonlyReason) || exchangeState === "degraded";

  const toolbarActions = (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-testid="canvas-refresh-snapshot"
        aria-label="刷新快照"
        disabled={refreshing}
        onClick={() => void refreshSnapshot()}
      >
        <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
        <span>刷新快照</span>
      </Button>
      {isPane && onExpandModal ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="canvas-expand-modal"
          aria-label="展开弹窗"
          onClick={onExpandModal}
        >
          <Maximize2 className="size-4" />
          <span>展开弹窗</span>
        </Button>
      ) : null}
      {isPane && onBackToDetails ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="canvas-back-details"
          aria-label="返回详情"
          onClick={onBackToDetails}
        >
          <PanelRight className="size-4" />
          <span>返回详情</span>
        </Button>
      ) : null}
      {isPane ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="关闭画布"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      ) : null}
    </div>
  );

  const body = (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      {sameOriginBlocked ? (
        <div
          role="alert"
          data-testid="canvas-same-origin-blocked"
          className="flex items-start gap-2.5 border-b border-destructive/40 bg-destructive/10 px-4 py-2.5 text-body-sm text-foreground"
        >
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">已拦截同源画布嵌入</div>
            <p className="mt-0.5 text-muted-foreground">
              画布地址与当前应用同源，出于跨源隔离安全策略已拒绝嵌入，仅展示受保护快照。
            </p>
          </div>
        </div>
      ) : null}

      {isReadonly ? (
        <div
          role="alert"
          data-testid="canvas-readonly-banner"
          data-fallback-mode={SCOPED_WINDOW_FALLBACK_MODE}
          className="flex items-start gap-2.5 border-b border-warning/40 bg-warning/10 px-4 py-2.5 text-body-sm text-foreground"
        >
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">只读保护模式（本地草稿已保留）</div>
            <p className="mt-0.5 text-muted-foreground">{readonlyReason}</p>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2 text-caption text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="canvas-host-status-badge"
            className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 font-medium text-secondary-foreground"
          >
            {statusBadge}
          </span>
          <span data-testid="canvas-host-rev">v{displayed.rev}</span>
          <span data-testid="canvas-host-anchor">{anchorLabel}</span>
          <span data-testid="canvas-host-mode">mode=scoped-window</span>
          {displayed.terminal ? (
            <span
              data-testid="canvas-host-terminal"
              className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 font-medium text-foreground"
            >
              终态已收口
            </span>
          ) : null}
        </div>
        {refreshNotice ? (
          <span role="status" data-testid="canvas-refresh-notice">
            {refreshNotice}
          </span>
        ) : null}
      </div>

      {iframeSrc && !isReadonly ? (
        <div className="relative min-h-0 flex-1">
          <iframe
            title={title}
            data-testid="canvas-scoped-iframe"
            src={iframeSrc}
            sandbox="allow-scripts allow-same-origin allow-forms"
            referrerPolicy="no-referrer"
            className="block h-full min-h-[360px] w-full border-0 bg-background"
          />
        </div>
      ) : (
        <div
          data-testid="canvas-snapshot-view"
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4"
        >
          <div className="flex items-start gap-4 rounded-xl border border-border bg-card p-4">
            <div className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
              {canRenderThumb ? (
                <img
                  src={displayed.thumbnailUrl}
                  alt={title}
                  referrerPolicy="no-referrer"
                  onError={() => setThumbnailFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <Layers
                  size={24}
                  aria-label="画布占位图标"
                  data-testid="canvas-host-thumbnail-fallback"
                />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-body font-semibold text-foreground">{title}</div>
              <p className="mt-1 whitespace-pre-wrap wrap-anywhere text-body-sm text-muted-foreground">
                {summary}
              </p>
              {isReadonly ? (
                <div className="mt-3 flex items-center gap-1.5 text-caption text-muted-foreground">
                  <AlertTriangle className="size-3.5 shrink-0" />
                  <span>
                    当前会话已降级为只读快照，草稿内容不受影响，重新开启画布后可继续编辑。
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (isPane) {
    return (
      <section
        data-testid="canvas-scoped-host"
        data-canvas-surface="pane"
        data-fallback-mode={isReadonly ? SCOPED_WINDOW_FALLBACK_MODE : "active"}
        className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background"
      >
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-body font-semibold text-foreground">{title}</h2>
            <p className="truncate text-caption text-muted-foreground">{anchorLabel}</p>
          </div>
          {toolbarActions}
        </header>
        {body}
      </section>
    );
  }

  return (
    <TorchlingModal
      open
      testId="canvas-scoped-host"
      onClose={onClose}
      title={title}
      subtitle={anchorLabel}
      size="desktop"
      layout="reader"
      closeLabel="关闭画布"
      actions={toolbarActions}
    >
      {body}
    </TorchlingModal>
  );
}
