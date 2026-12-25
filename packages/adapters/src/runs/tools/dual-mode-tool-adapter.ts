import { randomUUID } from "node:crypto";
import type { CanvasHandoffBlock } from "@rakazo/contracts";
import { CanvasHandoffBlockSchema } from "@rakazo/contracts";
import type { DualModeErrorCode, DualModeMcpToolName } from "@rakazo/contracts/dual-mode";
import {
  DUAL_MODE_ERROR_CODES,
  DUAL_MODE_MCP_TOOL_REGISTRY,
  isSafeThumbnailUrl,
  isStrictHttpsUrl,
  VersionAdvancedErrorSchema,
  validateCanvasHandoff,
  validateFilePointer,
  validateMcpToolInput,
  validateNoPrecheckedDisclaimer,
  validateSelectionAnchorBytes,
} from "@rakazo/contracts/dual-mode";

const UUID_V4_RE =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;

const DISCLAIMER_REQUIRED_TOOLS = new Set<DualModeMcpToolName>([
  "nx_device_commit",
  "nx_public_review_action",
  "nx_device_contribute_public",
]);

const KNOWN_ERROR_CODE_SET = new Set<string>(DUAL_MODE_ERROR_CODES);

/**
 * Generic domain-agnostic Chinese fallback strings used only when NexusOne omits natural-language
 * copy or when stripping leaked internal tokens leaves an empty string.
 */
export const DUAL_MODE_FALLBACK_COPY = {
  summary: "外部处理已响应，请查看最新状态。",
  statusProcessing: "处理中",
  statusSucceeded: "已完成",
  statusTerminal: "已收口完成",
  statusFailed: "处理未完成",
  statusVersionAdvanced: "版本已推进，请核对最新修订后再提交。",
  statusAclRevoked: "当前访问权限已失效，请重新验证后重试。",
  statusScopeDenied: "当前操作缺少所需权限范围，本次调用已拒绝。",
  statusServiceOffline: "外部服务当前暂不可用，请稍后重试。",
  statusPrecheckedForbidden: "禁止预勾选或自动同意免责声明，需由人工显式确认。",
  cardTitle: "画布协同任务",
  cardAnchor: "当前画布视图",
  cardAction: "打开画布",
} as const;

const LEGACY_BRAND_TOKEN = ["Living", "Nexus"].join("\\s+");

/**
 * Matches internal contract enum codes and banned legacy tokens that must never appear raw
 * in user-facing text or chat cards.
 */
const INTERNAL_CODE_LEAK_RE = new RegExp(
  [
    "\\bmat_l[123]\\b",
    "\\bdoc_(?:draft|checked|issued)\\b",
    "\\bgate_(?:model|rules|human)\\b",
    "\\bPOISON_[A-Z0-9_]+\\b",
    "\\bL[123]\\b",
    `\\b${LEGACY_BRAND_TOKEN}\\b`,
  ].join("|"),
  "gi",
);

export type PrepareDualModeToolOptions = {
  bindingId?: string;
  generateUuid?: () => string;
  nowMs?: number;
  /** Torchling host origin; any Dual-Mode canvas target sharing this origin is rejected (P2-3). */
  torchlingOrigin?: string;
};

export type DualModeErrorPayload = {
  code: string;
  http_status?: number;
  message: string;
  markdown_summary: string;
  display_status_zh: string;
  issues?: string[];
  latest_version?: string;
  human_patch_summary?: string;
  kill_connection?: boolean;
  reject_this_call_only?: boolean;
};

export type PrepareDualModeToolResult =
  | {
      ok: true;
      toolName: DualModeMcpToolName;
      args: Record<string, unknown>;
      bindingId: string;
      autoFilledIdempotencyKey: boolean;
    }
  | {
      ok: false;
      toolName: DualModeMcpToolName;
      code: string;
      issues: string[];
      errorResult: {
        isError: true;
        error: DualModeErrorPayload;
      };
    };

export type ProcessDualModeToolOptions = {
  bindingId?: string;
  generateUuid?: () => string;
  /** Torchling host origin; any `canvas_url` / `canvasOrigin` sharing this origin is rejected (P2-3). */
  torchlingOrigin?: string;
};

export type ScopedWindowOpenMeta = {
  mode: "scoped-window";
  bindingId: string;
  canvasUrl: string;
  canvasOrigin: string;
  exchangeCode: string;
  exchangeCodeTtlSec: number;
};

export type ProcessedDualModeToolResult = {
  ok: boolean;
  toolName: DualModeMcpToolName;
  bindingId: string;
  toolResult: Record<string, unknown>;
  error?: DualModeErrorPayload;
  terminal?: boolean;
  canvasHandoffBlock?: CanvasHandoffBlock;
  scopedWindow?: ScopedWindowOpenMeta;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeHostOrigin(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const origin = new URL(raw).origin;
    return origin && origin !== "null" ? origin : undefined;
  } catch {
    return undefined;
  }
}

export function isSameOriginAsTorchlingHost(
  targetUrl: string | undefined,
  torchlingOrigin: string | undefined,
): boolean {
  const hostOrigin = normalizeHostOrigin(torchlingOrigin);
  const targetOrigin = normalizeHostOrigin(targetUrl);
  return Boolean(hostOrigin && targetOrigin && hostOrigin === targetOrigin);
}

function defaultUuid(): string {
  return randomUUID();
}

export function isDualModeToolName(value: string): value is DualModeMcpToolName {
  return Object.hasOwn(DUAL_MODE_MCP_TOOL_REGISTRY, value);
}

/**
 * Resolves a Dual-Mode MCP tool name from either the connector route's raw tool name or the
 * surfaced tool name (supporting optional `<server>__<tool>` prefixes).
 */
export function resolveDualModeToolName(
  toolName: string,
  routeToolName?: string,
): DualModeMcpToolName | null {
  for (const candidate of [routeToolName, toolName]) {
    if (!candidate) continue;
    if (isDualModeToolName(candidate)) return candidate;
    const suffix = candidate.includes("__") ? candidate.slice(candidate.lastIndexOf("__") + 2) : "";
    if (suffix && isDualModeToolName(suffix)) return suffix;
  }
  return null;
}

export function containsInternalCodeLeak(text: string): boolean {
  INTERNAL_CODE_LEAK_RE.lastIndex = 0;
  return INTERNAL_CODE_LEAK_RE.test(text);
}

/**
 * Passes through natural Chinese copy returned by NexusOne while stripping internal enum tokens
 * and falling back to a domain-agnostic Chinese placeholder when empty.
 */
export function sanitizeDualModeDisplayText(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw
    .replace(INTERNAL_CODE_LEAK_RE, "")
    .replace(/[（(]\s*[)）]/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s:：,，;；\-—/|]+|[\s:：,，;；\-—/|]+$/g, "")
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

function makeGuardError(
  toolName: DualModeMcpToolName,
  code: string,
  issues: string[],
  httpStatus?: number,
): PrepareDualModeToolResult {
  const statusText =
    code === "PRECHECKED_DISCLAIMER_FORBIDDEN"
      ? DUAL_MODE_FALLBACK_COPY.statusPrecheckedForbidden
      : DUAL_MODE_FALLBACK_COPY.statusFailed;
  const message = issues[0] ?? statusText;
  return {
    ok: false,
    toolName,
    code,
    issues,
    errorResult: {
      isError: true,
      error: {
        code,
        ...(httpStatus !== undefined ? { http_status: httpStatus } : {}),
        message,
        markdown_summary: statusText,
        display_status_zh: statusText,
        issues,
      },
    },
  };
}

/**
 * Pre-invocation guardrail for Dual-Mode MCP tools:
 * 1. Runs `validateNoPrecheckedDisclaimer` BEFORE schema parsing so forbidden prechecked keys
 *    (top-level or nested) always return `PRECHECKED_DISCLAIMER_FORBIDDEN` and never fall back
 *    to `SCHEMA_INVALID`.
 * 2. Auto-fills missing UUIDv4 `idempotency_key` (and `binding_id` for `nx_open_canvas_session`).
 * 3. Validates `file_pointer`, `selection_anchor` UTF-8 size, review return/verification rules,
 *    and the frozen `validateMcpToolInput` contract.
 */
export function prepareDualModeToolCall(
  toolName: DualModeMcpToolName,
  rawArgs: unknown,
  options?: PrepareDualModeToolOptions,
): PrepareDualModeToolResult {
  const generateUuid = options?.generateUuid ?? defaultUuid;
  const nowMs = options?.nowMs ?? Date.now();
  const spec = DUAL_MODE_MCP_TOOL_REGISTRY[toolName];

  // Step 1: Reject any forbidden prechecked disclaimer keys before schema validation.
  const prechecked = validateNoPrecheckedDisclaimer(rawArgs);
  if (!prechecked.ok) {
    return makeGuardError(toolName, "PRECHECKED_DISCLAIMER_FORBIDDEN", prechecked.issues, 400);
  }

  if (!isRecord(rawArgs)) {
    return makeGuardError(toolName, "SCHEMA_INVALID", ["tool input must be an object"], 400);
  }

  // Step 2: Enforce explicit `noPrecheckedDisclaimer: true` before schema checks so missing/false
  // values also surface as `PRECHECKED_DISCLAIMER_FORBIDDEN` rather than `SCHEMA_INVALID`.
  if (DISCLAIMER_REQUIRED_TOOLS.has(toolName) && rawArgs.noPrecheckedDisclaimer !== true) {
    return makeGuardError(
      toolName,
      "PRECHECKED_DISCLAIMER_FORBIDDEN",
      [`${toolName} requires noPrecheckedDisclaimer=true`],
      400,
    );
  }

  const args: Record<string, unknown> = { ...rawArgs };
  let autoFilledIdempotencyKey = false;

  if (!spec.readOnlyHint && (args.idempotency_key === undefined || args.idempotency_key === null)) {
    args.idempotency_key = generateUuid();
    autoFilledIdempotencyKey = true;
  }

  let bindingId =
    typeof args.binding_id === "string" && UUID_V4_RE.test(args.binding_id)
      ? args.binding_id
      : options?.bindingId && UUID_V4_RE.test(options.bindingId)
        ? options.bindingId
        : generateUuid();

  if (
    toolName === "nx_open_canvas_session" &&
    (args.binding_id === undefined || args.binding_id === null)
  ) {
    args.binding_id = bindingId;
  } else if (typeof args.binding_id === "string" && UUID_V4_RE.test(args.binding_id)) {
    bindingId = args.binding_id;
  }

  // Step 3: Explicit file_pointer guardrail (respects injectable `nowMs` for deterministic checks).
  if (args.file_pointer !== undefined && args.file_pointer !== null) {
    const pointer = validateFilePointer(args.file_pointer, nowMs);
    if (!pointer.ok) {
      return makeGuardError(toolName, pointer.code, pointer.issues, 400);
    }
  }

  // Step 4: Explicit selection_anchor UTF-8 byte ceiling check.
  if (toolName === "nx_engineering_propose" || args.selection_anchor !== undefined) {
    const anchor = validateSelectionAnchorBytes(args.selection_anchor ?? {});
    if (!anchor.ok) {
      return makeGuardError(toolName, anchor.code, anchor.issues, 400);
    }
  }

  // Step 5: Public review guardrails for whitespace-only return_reason / skipped verification.
  if (toolName === "nx_public_review_action") {
    if (args.skip_item_by_item_verification !== false) {
      return makeGuardError(
        toolName,
        "SCHEMA_INVALID",
        ["skip_item_by_item_verification must be false"],
        400,
      );
    }
    if (
      args.action === "return" &&
      (typeof args.return_reason !== "string" || args.return_reason.trim().length === 0)
    ) {
      return makeGuardError(
        toolName,
        "SCHEMA_INVALID",
        ["return requires non-empty return_reason"],
        400,
      );
    }
  }

  // Step 5.5 (P2-3): Block nx_open_canvas_session targeting Torchling's own origin.
  if (
    toolName === "nx_open_canvas_session" &&
    typeof args.target_origin === "string" &&
    isSameOriginAsTorchlingHost(args.target_origin, options?.torchlingOrigin)
  ) {
    return makeGuardError(
      toolName,
      "CANVAS_ORIGIN_FORBIDDEN",
      ["target_origin must not share origin with Torchling host"],
      403,
    );
  }

  // Step 6: Full frozen Stage 0 input contract validation.
  const validated = validateMcpToolInput(toolName, args);
  if (!validated.ok) {
    return makeGuardError(toolName, validated.code, validated.issues, 400);
  }

  return {
    ok: true,
    toolName,
    args,
    bindingId,
    autoFilledIdempotencyKey,
  };
}

function tryParseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function unwrapMcpPayload(raw: unknown): Record<string, unknown> | null {
  const parsed = tryParseJson(raw);
  if (!isRecord(parsed)) return null;
  // Handle MCP content envelope `{ content: [{ type: "text", text: "{...}" }], isError?: boolean }`
  if (Array.isArray(parsed.content) && parsed.content.length > 0 && !isRecord(parsed.error)) {
    for (const entry of parsed.content) {
      if (isRecord(entry) && entry.type === "text" && typeof entry.text === "string") {
        const inner = tryParseJson(entry.text);
        if (isRecord(inner)) {
          return parsed.isError === true && inner.isError === undefined
            ? { isError: true, ...inner }
            : inner;
        }
      }
    }
  }
  return parsed;
}

function extractRawError(payload: Record<string, unknown>): Record<string, unknown> | null {
  if (isRecord(payload.error)) {
    return payload.error;
  }
  if (typeof payload.error === "string") {
    const parsed = tryParseJson(payload.error);
    if (isRecord(parsed)) {
      return isRecord(parsed.error) ? parsed.error : parsed;
    }
    return { message: payload.error };
  }
  if (payload.isError === true) {
    return payload;
  }
  if (typeof payload.code === "string" && KNOWN_ERROR_CODE_SET.has(payload.code)) {
    return payload;
  }
  return null;
}

function defaultStatusForErrorCode(code: string): string {
  switch (code as DualModeErrorCode) {
    case "VERSION_ADVANCED":
      return DUAL_MODE_FALLBACK_COPY.statusVersionAdvanced;
    case "ACL_REVOKED":
      return DUAL_MODE_FALLBACK_COPY.statusAclRevoked;
    case "SCOPE_DENIED":
      return DUAL_MODE_FALLBACK_COPY.statusScopeDenied;
    case "SERVICE_OFFLINE":
      return DUAL_MODE_FALLBACK_COPY.statusServiceOffline;
    case "PRECHECKED_DISCLAIMER_FORBIDDEN":
      return DUAL_MODE_FALLBACK_COPY.statusPrecheckedForbidden;
    default:
      return DUAL_MODE_FALLBACK_COPY.statusFailed;
  }
}

function normalizeDualModeError(rawErr: Record<string, unknown>): DualModeErrorPayload {
  const code =
    typeof rawErr.code === "string" && rawErr.code.trim().length > 0
      ? rawErr.code.trim()
      : "TOOL_EXECUTION_ERROR";
  const fallbackZh = defaultStatusForErrorCode(code);

  // Strict 412 VERSION_ADVANCED handling: NEVER map 412 to 409.
  if (code === "VERSION_ADVANCED") {
    const versionParsed = VersionAdvancedErrorSchema.safeParse({
      code: "VERSION_ADVANCED",
      http_status: 412,
      latest_version: rawErr.latest_version,
      human_patch_summary: rawErr.human_patch_summary,
      ...(typeof rawErr.markdown_summary === "string"
        ? { markdown_summary: rawErr.markdown_summary }
        : {}),
    });
    const latestVersion = versionParsed.success
      ? versionParsed.data.latest_version
      : typeof rawErr.latest_version === "string" && rawErr.latest_version.trim().length > 0
        ? rawErr.latest_version.trim()
        : undefined;
    const patchSummary = sanitizeDualModeDisplayText(
      versionParsed.success ? versionParsed.data.human_patch_summary : rawErr.human_patch_summary,
      DUAL_MODE_FALLBACK_COPY.statusVersionAdvanced,
    );
    const markdownSummary = sanitizeDualModeDisplayText(
      rawErr.markdown_summary ?? rawErr.human_patch_summary,
      patchSummary,
    );
    const displayStatus = sanitizeDualModeDisplayText(
      rawErr.display_status_zh,
      DUAL_MODE_FALLBACK_COPY.statusVersionAdvanced,
    );
    return {
      code: "VERSION_ADVANCED",
      http_status: 412,
      message: patchSummary,
      markdown_summary: markdownSummary,
      display_status_zh: displayStatus,
      ...(latestVersion ? { latest_version: latestVersion } : {}),
      human_patch_summary: patchSummary,
    };
  }

  const httpStatus =
    typeof rawErr.http_status === "number"
      ? rawErr.http_status
      : code === "ACL_REVOKED"
        ? 401
        : code === "SCOPE_DENIED"
          ? 403
          : code === "SERVICE_OFFLINE"
            ? 503
            : undefined;

  const markdownSummary = sanitizeDualModeDisplayText(
    rawErr.markdown_summary ?? rawErr.message,
    fallbackZh,
  );
  const displayStatus = sanitizeDualModeDisplayText(rawErr.display_status_zh, fallbackZh);
  const issues = Array.isArray(rawErr.issues)
    ? rawErr.issues.filter((item): item is string => typeof item === "string")
    : undefined;

  return {
    code,
    ...(httpStatus !== undefined ? { http_status: httpStatus } : {}),
    message: markdownSummary,
    markdown_summary: markdownSummary,
    display_status_zh: displayStatus,
    ...(issues && issues.length > 0 ? { issues } : {}),
    ...(code === "ACL_REVOKED" || rawErr.kill_connection === true ? { kill_connection: true } : {}),
    ...(code === "SCOPE_DENIED" || rawErr.reject_this_call_only === true
      ? { reject_this_call_only: true }
      : {}),
  };
}

function extractSafeOrigin(url: unknown): string | undefined {
  if (typeof url !== "string" || !isStrictHttpsUrl(url)) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

function buildCanvasHandoffBlock(
  toolName: DualModeMcpToolName,
  args: Record<string, unknown>,
  payload: Record<string, unknown>,
  bindingId: string,
  sanitizedSummary: string,
  sanitizedStatus: string,
  terminal: boolean,
  torchlingOrigin?: string,
): CanvasHandoffBlock | undefined {
  const rawHandoff = isRecord(payload.canvas_handoff) ? payload.canvas_handoff : null;
  const candidateOrigin = extractSafeOrigin(payload.canvas_url ?? rawHandoff?.canvasOrigin);
  const canvasOrigin =
    candidateOrigin && !isSameOriginAsTorchlingHost(candidateOrigin, torchlingOrigin)
      ? candidateOrigin
      : undefined;
  const rawThumbnail = rawHandoff?.thumbnailUrl ?? payload.thumbnailUrl ?? payload.thumbnail_url;

  if (!rawHandoff && typeof rawThumbnail !== "string") {
    return undefined;
  }
  if (typeof rawThumbnail !== "string" || !isSafeThumbnailUrl(rawThumbnail)) {
    return undefined;
  }

  const candidateHandoff = {
    resourceId:
      typeof rawHandoff?.resourceId === "string" && rawHandoff.resourceId.trim().length > 0
        ? rawHandoff.resourceId.trim()
        : typeof args.resource_id === "string" && args.resource_id.trim().length > 0
          ? args.resource_id.trim()
          : typeof args.draft_id === "string" && args.draft_id.trim().length > 0
            ? args.draft_id.trim()
            : typeof payload.review_id === "string" && payload.review_id.trim().length > 0
              ? payload.review_id.trim()
              : bindingId,
    resourceType:
      typeof rawHandoff?.resourceType === "string" && rawHandoff.resourceType.trim().length > 0
        ? sanitizeDualModeDisplayText(rawHandoff.resourceType, "canvas_resource")
        : "canvas_resource",
    title: sanitizeDualModeDisplayText(rawHandoff?.title, DUAL_MODE_FALLBACK_COPY.cardTitle),
    summary: sanitizeDualModeDisplayText(rawHandoff?.summary, sanitizedSummary),
    rev:
      typeof rawHandoff?.rev === "number" && Number.isInteger(rawHandoff.rev) && rawHandoff.rev >= 1
        ? rawHandoff.rev
        : typeof payload.rev === "number" && Number.isInteger(payload.rev) && payload.rev >= 1
          ? payload.rev
          : 1,
    anchorLabel: sanitizeDualModeDisplayText(
      rawHandoff?.anchorLabel,
      DUAL_MODE_FALLBACK_COPY.cardAnchor,
    ),
    thumbnailUrl: rawThumbnail,
    statusBadge: sanitizeDualModeDisplayText(
      rawHandoff?.statusBadge,
      terminal ? DUAL_MODE_FALLBACK_COPY.statusTerminal : sanitizedStatus,
    ),
    actionLabel: sanitizeDualModeDisplayText(
      rawHandoff?.actionLabel,
      DUAL_MODE_FALLBACK_COPY.cardAction,
    ),
  };

  const handoffValid = validateCanvasHandoff(candidateHandoff);
  if (!handoffValid.ok) return undefined;

  const jobId =
    typeof payload.job_id === "string" && payload.job_id.trim().length > 0
      ? payload.job_id.trim()
      : undefined;
  const rawStatus = payload.status;
  const jobStatus: CanvasHandoffBlock["jobStatus"] = terminal
    ? "succeeded"
    : rawStatus === "queued" ||
        rawStatus === "running" ||
        rawStatus === "succeeded" ||
        rawStatus === "failed"
      ? rawStatus
      : jobId && toolName === "nx_device_ingest_draft"
        ? "queued"
        : undefined;
  const progressPct =
    typeof payload.progress_pct === "number" &&
    payload.progress_pct >= 0 &&
    payload.progress_pct <= 100
      ? payload.progress_pct
      : terminal
        ? 100
        : undefined;

  const blockCandidate: CanvasHandoffBlock = {
    kind: "canvas_handoff",
    ...handoffValid.value,
    bindingId,
    ...(jobId ? { jobId } : {}),
    ...(jobStatus ? { jobStatus } : {}),
    ...(progressPct !== undefined ? { progressPct } : {}),
    ...(terminal ? { terminal: true } : {}),
    ...(canvasOrigin ? { canvasOrigin } : {}),
  };

  const parsedBlock = CanvasHandoffBlockSchema.safeParse(blockCandidate);
  return parsedBlock.success ? parsedBlock.data : undefined;
}

/**
 * Post-invocation result normalizer for Dual-Mode MCP tools:
 * - Preserves 412 `VERSION_ADVANCED` with `latest_version` + `human_patch_summary` (never 409).
 * - Preserves `ACL_REVOKED`, `SCOPE_DENIED`, `SERVICE_OFFLINE`, `PRECHECKED_DISCLAIMER_FORBIDDEN`.
 * - Scrubs internal enum tokens from Chinese copy and fills generic Chinese fallbacks when absent.
 * - Handles `nx_public_review_action` `terminal: true` settlement.
 * - Extracts validated, XSS/SVG-safe `CanvasHandoffBlock` without persisting `exchange_code`.
 */
export function processDualModeToolResult(
  toolName: DualModeMcpToolName,
  args: Record<string, unknown>,
  rawResult: unknown,
  options?: ProcessDualModeToolOptions,
): ProcessedDualModeToolResult {
  const generateUuid = options?.generateUuid ?? defaultUuid;
  const payload = unwrapMcpPayload(rawResult);
  const resolvedBindingId =
    payload && typeof payload.binding_id === "string" && UUID_V4_RE.test(payload.binding_id)
      ? payload.binding_id
      : typeof args.binding_id === "string" && UUID_V4_RE.test(args.binding_id)
        ? args.binding_id
        : options?.bindingId && UUID_V4_RE.test(options.bindingId)
          ? options.bindingId
          : generateUuid();

  if (!payload) {
    const error = normalizeDualModeError({
      code: "SERVICE_OFFLINE",
      http_status: 503,
      message: typeof rawResult === "string" ? rawResult : undefined,
    });
    return {
      ok: false,
      toolName,
      bindingId: resolvedBindingId,
      error,
      toolResult: { isError: true, error },
    };
  }

  const rawErr = extractRawError(payload);
  if (rawErr) {
    const error = normalizeDualModeError(rawErr);
    return {
      ok: false,
      toolName,
      bindingId: resolvedBindingId,
      error,
      toolResult: { isError: true, error },
    };
  }

  const terminal = toolName === "nx_public_review_action" && payload.terminal === true;
  const defaultStatus = terminal
    ? DUAL_MODE_FALLBACK_COPY.statusTerminal
    : toolName === "nx_device_ingest_draft"
      ? DUAL_MODE_FALLBACK_COPY.statusProcessing
      : DUAL_MODE_FALLBACK_COPY.statusSucceeded;

  const markdownSummary = sanitizeDualModeDisplayText(
    payload.markdown_summary,
    DUAL_MODE_FALLBACK_COPY.summary,
  );
  const displayStatusZh = sanitizeDualModeDisplayText(payload.display_status_zh, defaultStatus);

  const normalizedResult: Record<string, unknown> = {
    ...payload,
    markdown_summary: markdownSummary,
    display_status_zh: displayStatusZh,
  };

  if (typeof payload.display_maturity_label === "string") {
    normalizedResult.display_maturity_label = sanitizeDualModeDisplayText(
      payload.display_maturity_label,
      displayStatusZh,
    );
  }
  if (typeof payload.display_doc_label === "string") {
    normalizedResult.display_doc_label = sanitizeDualModeDisplayText(
      payload.display_doc_label,
      displayStatusZh,
    );
  }
  if (typeof payload.display_gate_label === "string") {
    normalizedResult.display_gate_label = sanitizeDualModeDisplayText(
      payload.display_gate_label,
      displayStatusZh,
    );
  }

  if (terminal) {
    normalizedResult.terminal = true;
    normalizedResult.settled = true;
  }

  let scopedWindow: ScopedWindowOpenMeta | undefined;
  if (toolName === "nx_open_canvas_session" && typeof payload.canvas_url === "string") {
    if (isSameOriginAsTorchlingHost(payload.canvas_url, options?.torchlingOrigin)) {
      const error: DualModeErrorPayload = {
        code: "CANVAS_ORIGIN_FORBIDDEN",
        http_status: 403,
        message: "canvas_url must not share origin with Torchling host",
        markdown_summary: "已拦截同源画布地址，拒绝在受限画布窗口中嵌入当前应用源。",
        display_status_zh: "已拦截同源画布地址",
      };
      return {
        ok: false,
        toolName,
        bindingId: resolvedBindingId,
        error,
        toolResult: { isError: true, error },
      };
    }
    if (
      isStrictHttpsUrl(payload.canvas_url) &&
      typeof payload.exchange_code === "string" &&
      payload.exchange_code.length >= 16
    ) {
      const canvasOrigin = extractSafeOrigin(payload.canvas_url);
      if (canvasOrigin) {
        scopedWindow = {
          mode: "scoped-window",
          bindingId: resolvedBindingId,
          canvasUrl: payload.canvas_url,
          canvasOrigin,
          exchangeCode: payload.exchange_code,
          exchangeCodeTtlSec:
            typeof payload.exchange_code_ttl_sec === "number" ? payload.exchange_code_ttl_sec : 30,
        };
      }
    }
  }

  const canvasHandoffBlock = buildCanvasHandoffBlock(
    toolName,
    args,
    payload,
    resolvedBindingId,
    markdownSummary,
    displayStatusZh,
    terminal,
    options?.torchlingOrigin,
  );

  return {
    ok: true,
    toolName,
    bindingId: resolvedBindingId,
    toolResult: normalizedResult,
    ...(terminal ? { terminal: true } : {}),
    ...(canvasHandoffBlock ? { canvasHandoffBlock } : {}),
    ...(scopedWindow ? { scopedWindow } : {}),
  };
}
