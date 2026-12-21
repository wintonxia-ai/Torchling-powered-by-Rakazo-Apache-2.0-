import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Pool } from "@rakazo/db";
import { z } from "zod";

export const auditReader = () =>
  process.env.TORCHLING_AUDIT_READER_EMAIL?.trim().toLowerCase() || null;

/** The signed-in caller and the session row it came from; both are resolved server-side. */
export type BotAccessSession = { actor: Actor; sessionId: string };
export type SessionFor = (request: Request) => Promise<BotAccessSession | null>;

/**
 * The one database surface this module needs. `Pick<Pool, "query">` matches the `tx` that
 * `company-bot-files.ts` already receives, so the integration window can pass it unchanged.
 */
export type BotAccessDb = Pick<Pool, "query">;

const failures = {
  400: ["BAD_REQUEST", "INVALID_INPUT", "请求内容无效"],
  401: ["UNAUTHORIZED", "UNAUTHENTICATED", "请先登录炬灵"],
  403: ["FORBIDDEN", "FORBIDDEN", "无权访问该 Bot"],
  404: ["NOT_FOUND", "NOT_FOUND", "Bot 或文件不存在"],
  409: ["CONFLICT", "CONFLICT", "状态已变化，请刷新后重试"],
} as const;

/** A refusal a client can act on; routes turn it into the matching HTTP status. */
export class BotAccessError extends ClientError {
  readonly status: keyof typeof failures;
  constructor(status: keyof typeof failures) {
    const [kind, code, message] = failures[status];
    super(kind, message, code);
    this.status = status;
  }
}

export function checkAccess(
  condition: unknown,
  status: keyof typeof failures = 403,
): asserts condition {
  if (!condition) throw new BotAccessError(status);
}

/** A project or Bot id as the existing governance tables store it. */
export const identifier = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !value.includes("\u0000"), "标识不能包含 NUL");

/** PostgreSQL stores uuid in lower case; normalise before comparing. */
export const fileId = z.uuid().transform((value) => value.toLowerCase());

/** The body of either conversation entry point. Provenance only: both share one unique key. */
export const conversationEntry = z.strictObject({
  entry: z.enum(["member", "bot"]),
});

/** A search term never reaches a filter without a length bound and without control characters. */
export const searchTerm = z
  .string()
  .trim()
  .max(120)
  .refine((value) => !value.includes("\u0000"), "检索词不能包含 NUL");

/** One approved project Bot as projected for one member. */
export type ProjectBot = {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  avatarSet: string | null;
  spaceId: string;
  projectId: string;
  conversationId: string | null;
  canManage: boolean;
  fileAccess: boolean;
};

/** A row of the project Bot projection; kept separate from the DTO so the mapping is testable. */
export type ProjectBotRow = {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  avatarSet: string | null;
  spaceId: string;
  projectId: string;
  conversationId: string | null;
  owner: boolean;
  admin: boolean;
  fileAccess: boolean;
};

export function projectBotDto(row: ProjectBotRow): ProjectBot {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    color: row.color,
    avatarSet: row.avatarSet,
    spaceId: row.spaceId,
    projectId: row.projectId,
    conversationId: row.conversationId,
    canManage: row.owner || row.admin,
    fileAccess: row.fileAccess,
  };
}

/** Every entry point that touches a Bot's files. Each one goes through the same guard. */
export type BotFileAccessKind =
  | "list"
  | "search"
  | "read"
  | "legacyLink"
  | "config"
  | "sharedSpace";

export type BotFileAccessRequest = {
  /** The one enterprise this deployment serves; never read from the request. */
  org: string;
  /** The signed-in member. */
  userId: string;
  botId: string;
  kind: BotFileAccessKind;
  /** Only set after the private-chat handler locked and verified the designated reader. */
  reviewConversation?: string;
  /** The file a direct read or an old link points at; null for a list or a search. */
  fileId?: string | null;
  /** The approved project the caller is looking through, if any. */
  projectId?: string | null;
  /** The search term for `search`; ignored by every other entry. */
  query?: string | null;
};

export type BotFileSummary = { id: string; name: string; bytes: number; createdAt: string };

export type BotFileDeniedReason = "not-member" | "bot-unavailable" | "file-not-granted";

/**
 * The guard's answer. `files` is empty and `content` is null on every refusal, so a caller can
 * render the same empty list, 403 or 404 the repository already uses without inspecting rows.
 */
export type BotFileDecision = {
  allowed: boolean;
  reason: "ok" | BotFileDeniedReason;
  granted: boolean;
  files: BotFileSummary[];
  /** Only a direct read or an old link carries bytes, and only when it is allowed. */
  content: Buffer | null;
  contentName: string | null;
};

/**
 * One row of the guard's single statement. `granted` says an active grant or the publisher's
 * implicit right covers this Bot; the file columns are that row's visible file, if any.
 */
export type BotFileAccessRow = {
  member: boolean;
  bot: boolean;
  granted: boolean;
  file: string | null;
  name: string | null;
  bytes: number | null;
  created_at: Date | string | null;
  contents: Buffer | null;
};

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * Fold the guard's rows into a decision. The statement already filtered out every row the caller
 * may not see, and this still re-checks membership and Bot access before trusting the rows so a
 * partially returned result cannot widen access.
 */
export function decideBotFileAccess(
  rows: BotFileAccessRow[],
  request: BotFileAccessRequest,
): BotFileDecision {
  const first = rows[0];
  const deny = (reason: BotFileDeniedReason, granted = false): BotFileDecision => ({
    allowed: false,
    reason,
    granted,
    files: [],
    content: null,
    contentName: null,
  });
  if (first?.member !== true) return deny("not-member");
  if (first.bot !== true) return deny("bot-unavailable");
  if (first.granted !== true) return deny("file-not-granted");

  const files = new Map<string, BotFileSummary>();
  let content: Buffer | null = null;
  let contentName: string | null = null;
  for (const row of rows) {
    if (!row.file || row.name === null || row.bytes === null || row.created_at === null) continue;
    const summary: BotFileSummary = {
      id: row.file,
      name: row.name,
      bytes: row.bytes,
      createdAt: iso(row.created_at),
    };
    files.set(row.file, summary);
    if ((request.kind === "read" || request.kind === "legacyLink") && request.fileId === row.file) {
      content = row.contents;
      contentName = row.name;
    }
  }

  if (request.kind === "read" || request.kind === "legacyLink") {
    if (!request.fileId || !files.has(request.fileId) || content === null) {
      return deny("file-not-granted", true);
    }
    return {
      allowed: true,
      reason: "ok",
      granted: true,
      files: [...files.values()],
      content,
      contentName,
    };
  }

  return {
    allowed: true,
    reason: "ok",
    granted: true,
    files: [...files.values()],
    content: null,
    contentName: null,
  };
}
