import { BACKGROUND_HELPER_TRIGGER } from "@rakazo/core";
import { z } from "zod";
import { redactBrowserResult } from "../browser/browser-tools.js";
import type { RunContext } from "../runs/assembly/run-context.js";
import {
  addRunSecrets,
  markReadOutsideContent,
  recordVaultUse,
} from "../runs/assembly/run-context.js";
import { isSubagentToolExecution } from "../runs/lifecycle/run-effects.js";
import type { ToolCall, ToolHandler } from "../runs/tools/run-tool-gate.js";
import { isPersonalVaultScope } from "../secrets/vault/vault-access.js";
import { vaultLoginUseOf } from "../secrets/vault/vault-card-use.js";
import { resolveLoginFill } from "../secrets/vault/vault-login-fill.js";
import {
  LOCAL_BROWSER_ACT_TOOL,
  LOCAL_BROWSER_BLIND_FILL_TOOL,
  LOCAL_BROWSER_SNAPSHOT_TOOL,
} from "./local-browser.tool-definition.js";
import type { LocalBrowserErrorCode } from "./protocol.js";
import {
  LOCAL_BROWSER_DEFAULT_TIMEOUT_MS,
  LOCAL_BROWSER_ERROR_CODES,
  LOCAL_BROWSER_WRITE_TIMEOUT_MS,
} from "./protocol.js";

const snapshotArgsSchema = z.strictObject({
  query: z.string().max(200).optional(),
  maxElements: z.number().int().min(1).max(200).optional(),
});

const actStepSchema = z.strictObject({
  kind: z.enum(["click", "fill", "type", "scroll", "navigate"]),
  ref: z.string().min(1).max(64).optional(),
  text: z.string().max(4000).optional(),
  url: z.string().max(2048).optional(),
  direction: z.enum(["up", "down"]).optional(),
  amount: z.number().min(1).max(10000).optional(),
});

const actArgsSchema = z.strictObject({
  actions: z.array(actStepSchema).min(1).max(12),
});

const blindFillArgsSchema = z.object({
  ref: z.string().min(1).max(64),
  secret: z.string().min(1).max(120),
  field: z.string().min(1).max(120),
  loginApproval: z.unknown().optional(),
});

export interface LocalBrowserScopeCheckInput {
  trigger: string;
  ownerStartedRun: boolean;
  sourceRole?: string;
  runUserId: string;
  botUserId: string;
  groupId: string | null;
  externalConversationId: string | null;
  messagingChannelRun: boolean;
  ownerComputerRoutine: boolean;
  executionId?: string;
}

/**
 * Pure synchronous pre-check for local Chrome extension access.
 * Enforces: interactive owner trigger only (user / follow_up from user role),
 * zero groups, zero messaging channels, zero subagents, zero routines/webhooks/cross-bot calls.
 */
export function isLocalBrowserTriggerAllowed(input: LocalBrowserScopeCheckInput): boolean {
  if (input.executionId && isSubagentToolExecution(input.executionId)) return false;
  if (input.trigger === BACKGROUND_HELPER_TRIGGER) return false;
  if (input.trigger !== "user" && input.trigger !== "follow_up") return false;
  if (!input.ownerStartedRun) return false;
  if (input.sourceRole !== undefined && input.sourceRole !== "user") return false;
  if (input.runUserId !== input.botUserId) return false;
  if (input.groupId !== null) return false;
  if (input.externalConversationId !== null) return false;
  if (input.messagingChannelRun) return false;
  if (input.ownerComputerRoutine) return false;
  return true;
}

export async function verifyLocalBrowserRunAccess(
  ctx: RunContext,
  executionId: string,
): Promise<{ ok: true } | { ok: false; code: LocalBrowserErrorCode; error: string }> {
  const triggerAllowed = isLocalBrowserTriggerAllowed({
    trigger: ctx.run.trigger,
    ownerStartedRun: ctx.source.ownerStartedRun,
    runUserId: ctx.run.userId,
    botUserId: ctx.bot.userId,
    groupId: ctx.thread.groupId,
    externalConversationId: ctx.thread.externalConversationId,
    messagingChannelRun: ctx.source.messagingChannelRun,
    ownerComputerRoutine: ctx.source.ownerComputerRoutine,
    executionId,
  });
  if (!triggerAllowed) {
    return {
      ok: false,
      code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
      error: "本机 Chrome 协同仅限个人私有空间的本人交互对话使用。",
    };
  }
  const personalScope = await isPersonalVaultScope(ctx.deps.prisma, {
    userId: ctx.run.userId,
    spaceId: ctx.run.spaceId,
    botId: ctx.bot.id,
  });
  if (!personalScope) {
    return {
      ok: false,
      code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
      error: "本机 Chrome 协同仅限个人零同行私有空间的非公共 Bot 使用。",
    };
  }
  return { ok: true };
}

function errorPayload(code: LocalBrowserErrorCode, message: string) {
  return { ok: false as const, code, error: message };
}

function trackOrigin(ctx: RunContext, call: ToolCall, origin: string | null | undefined) {
  if (!origin) return;
  ctx.state.pageUrl = origin;
  ctx.state.pageUrlUncertain = false;
  ctx.state.resultOrigins ??= new Map();
  const bucket = ctx.state.resultOrigins.get(call.executionId) ?? new Set<string>();
  bucket.add(origin);
  ctx.state.resultOrigins.set(call.executionId, bucket);
}

/**
 * local_browser_snapshot (readOnly: true)
 * Completely isolated from cloud computer (0 calls to ctx.computer, reserveGui, or BrowserProvider).
 */
export const localBrowserSnapshotTool: ToolHandler = async (ctx, call) => {
  const access = await verifyLocalBrowserRunAccess(ctx, call.executionId);
  if (!access.ok) {
    return call.finish(errorPayload(access.code, access.error));
  }
  const parsed = snapshotArgsSchema.safeParse(call.args);
  if (!parsed.success) {
    return call.finish({
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid local_browser_snapshot arguments.",
    });
  }
  const relay = ctx.deps.localBrowser;
  if (!relay) {
    return call.finish(
      errorPayload(
        LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
        "本机 Chrome 扩展当前未连接。请先在个人空间顶栏点击「连接本机 Chrome」完成配对。",
      ),
    );
  }

  const dispatched = await relay.dispatch(
    {
      userId: ctx.run.userId,
      spaceId: ctx.run.spaceId,
      action: LOCAL_BROWSER_SNAPSHOT_TOOL,
      origin: "*",
      payload: {
        ...(parsed.data.query !== undefined ? { query: parsed.data.query } : {}),
        maxElements: parsed.data.maxElements ?? 120,
      },
      timeoutMs: LOCAL_BROWSER_DEFAULT_TIMEOUT_MS,
    },
    ctx.context.signal,
  );

  if (!dispatched.ok) {
    return call.finish(
      redactBrowserResult(errorPayload(dispatched.error.code, dispatched.error.message), [
        ...ctx.secrets,
      ]),
    );
  }

  trackOrigin(ctx, call, dispatched.origin);
  const redacted = redactBrowserResult(
    {
      ok: true,
      source: "local_chrome",
      origin: dispatched.origin,
      data: dispatched.data,
    },
    [...ctx.secrets],
  );
  await markReadOutsideContent(ctx, redacted, { ownComputer: false });
  return call.finish(redacted);
};

/**
 * local_browser_act (readOnly: false)
 * Completely isolated from cloud computer (0 calls to ctx.computer, reserveGui, or BrowserProvider).
 */
export const localBrowserActTool: ToolHandler = async (ctx, call) => {
  const access = await verifyLocalBrowserRunAccess(ctx, call.executionId);
  if (!access.ok) {
    return call.finish(errorPayload(access.code, access.error));
  }
  const parsed = actArgsSchema.safeParse(call.args);
  if (!parsed.success) {
    return call.finish({
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid local_browser_act arguments.",
    });
  }
  const relay = ctx.deps.localBrowser;
  if (!relay) {
    return call.finish(
      errorPayload(
        LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
        "本机 Chrome 扩展当前未连接。请先在个人空间顶栏点击「连接本机 Chrome」完成配对。",
      ),
    );
  }

  const dispatched = await relay.dispatch(
    {
      userId: ctx.run.userId,
      spaceId: ctx.run.spaceId,
      action: LOCAL_BROWSER_ACT_TOOL,
      payload: { actions: parsed.data.actions },
      timeoutMs: LOCAL_BROWSER_WRITE_TIMEOUT_MS,
    },
    ctx.context.signal,
  );

  if (!dispatched.ok) {
    return call.finish(
      redactBrowserResult(errorPayload(dispatched.error.code, dispatched.error.message), [
        ...ctx.secrets,
      ]),
    );
  }

  trackOrigin(ctx, call, dispatched.origin);
  const redacted = redactBrowserResult(
    {
      ok: true,
      source: "local_chrome",
      origin: dispatched.origin,
      data: dispatched.data,
    },
    [...ctx.secrets],
  );
  await markReadOutsideContent(ctx, redacted, { ownComputer: false });
  return call.finish(redacted);
};

/**
 * local_browser_blind_fill (readOnly: false)
 * Resolves Vault login credential via resolveLoginFill, immediately registers all redaction forms
 * via addRunSecrets, encrypts plaintext end-to-end with K_fill (AES-256-GCM) inside the relay,
 * records Vault audit usage, and scrubs the returned payload with redactBrowserResult.
 * Zero plaintext ever enters model context, message stream, or logs.
 */
export const localBrowserBlindFillTool: ToolHandler = async (ctx, call) => {
  const access = await verifyLocalBrowserRunAccess(ctx, call.executionId);
  if (!access.ok) {
    return call.finish(errorPayload(access.code, access.error));
  }
  const parsed = blindFillArgsSchema.safeParse(call.args);
  if (!parsed.success) {
    return call.finish({
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid local_browser_blind_fill arguments.",
    });
  }
  const relay = ctx.deps.localBrowser;
  if (!relay) {
    return call.finish(
      errorPayload(
        LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
        "本机 Chrome 扩展当前未连接。请先在个人空间顶栏点击「连接本机 Chrome」完成配对。",
      ),
    );
  }

  const status = await relay.getStatus({
    userId: ctx.run.userId,
    spaceId: ctx.run.spaceId,
  });
  if (!status.connected) {
    return call.finish(
      errorPayload(
        LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
        "本机 Chrome 扩展当前未连接。请先在个人空间顶栏点击「连接本机 Chrome」完成配对。",
      ),
    );
  }
  const activeOrigin = status.activeOrigin ?? undefined;

  const resolved = await resolveLoginFill({
    prisma: ctx.deps.prisma,
    secretStore: ctx.deps.secretStore,
    scope: {
      userId: ctx.run.userId,
      spaceId: ctx.run.spaceId,
      botId: ctx.bot.id,
    },
    runId: ctx.run.id,
    name: parsed.data.secret.trim(),
    field: parsed.data.field.trim(),
    approval: vaultLoginUseOf(parsed.data.loginApproval),
    pageUrl: activeOrigin ?? ctx.state.pageUrl,
  });

  if ("error" in resolved) {
    return call.finish(redactBrowserResult({ ok: false, error: resolved.error }, [...ctx.secrets]));
  }

  // Register all secret redaction forms BEFORE any dispatch or return.
  addRunSecrets(ctx, resolved.redactions);

  // Server-side origin lock: if the connected tab reports an activeOrigin that does not match
  // the Vault credential's authorized origin, reject before transmitting ciphertext.
  if (activeOrigin && activeOrigin !== resolved.origin) {
    return call.finish(
      redactBrowserResult(
        errorPayload(
          LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH,
          `盲填目标源不一致：当前标签页为 ${activeOrigin}，但凭据仅授权用于 ${resolved.origin}。`,
        ),
        [...ctx.secrets],
      ),
    );
  }

  const dispatched = await relay.dispatch(
    {
      userId: ctx.run.userId,
      spaceId: ctx.run.spaceId,
      action: LOCAL_BROWSER_BLIND_FILL_TOOL,
      origin: resolved.origin,
      blindFill: {
        ref: parsed.data.ref,
        expectedOrigin: resolved.origin,
        fieldKind: resolved.hidden ? "password" : "username",
        hidden: resolved.hidden,
        plaintext: resolved.text,
      },
      timeoutMs: LOCAL_BROWSER_DEFAULT_TIMEOUT_MS,
    },
    ctx.context.signal,
  );

  if (!dispatched.ok) {
    return call.finish(
      redactBrowserResult(errorPayload(dispatched.error.code, dispatched.error.message), [
        ...ctx.secrets,
      ]),
    );
  }

  if (resolved.used) {
    await recordVaultUse(ctx, LOCAL_BROWSER_BLIND_FILL_TOOL, resolved.used, resolved.origin);
  }

  trackOrigin(ctx, call, dispatched.origin ?? resolved.origin);
  const safeResponse = redactBrowserResult(
    {
      ok: true,
      source: "local_chrome",
      filled: true,
      ref: parsed.data.ref,
      origin: dispatched.origin ?? resolved.origin,
      maskedPreview: "••••••",
    },
    [...ctx.secrets],
  );
  return call.finish(safeResponse);
};

export const localBrowserToolHandlers: Record<string, ToolHandler> = {
  [LOCAL_BROWSER_SNAPSHOT_TOOL]: localBrowserSnapshotTool,
  [LOCAL_BROWSER_ACT_TOOL]: localBrowserActTool,
  [LOCAL_BROWSER_BLIND_FILL_TOOL]: localBrowserBlindFillTool,
};
