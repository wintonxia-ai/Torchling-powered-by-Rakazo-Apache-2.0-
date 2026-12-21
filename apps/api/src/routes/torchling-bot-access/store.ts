import type { Pool } from "@rakazo/db";
import type {
  BotAccessDb,
  BotFileAccessRequest,
  BotFileAccessRow,
  BotFileDecision,
  ProjectBot,
  ProjectBotRow,
} from "./model.js";
import { auditReader, decideBotFileAccess, projectBotDto } from "./model.js";
import {
  accessibleBotSql,
  conversationInsertSql,
  conversationSelectSql,
  fileAccessSql,
  projectBotSql,
  projectBotsSql,
  reviewFileAccessSql,
} from "./sql.js";

/**
 * Runs one unit of work on a single connection. Every route opens exactly one transaction so a
 * decision and the rows it decided on share one snapshot, and the conversation claim's two
 * statements cannot interleave with another writer.
 */
export type BotAccessStore = {
  transaction<T>(work: (db: BotAccessDb) => Promise<T>): Promise<T>;
};

/** The production store: begin, run, commit; a failure rolls back and is never swallowed. */
export function poolBotAccessStore(pool: Pool): BotAccessStore {
  return {
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work(client);
        await client.query("COMMIT");
        return result;
      } catch (failure) {
        await client.query("ROLLBACK");
        throw failure;
      } finally {
        client.release();
      }
    },
  };
}

export type ProjectScope = { org: string; userId: string; projectId: string };

/** The approved project's Bots this member may see; an empty list also covers "not a member". */
export async function listProjectBots(db: BotAccessDb, scope: ProjectScope): Promise<ProjectBot[]> {
  const { rows } = await db.query<ProjectBotRow>(projectBotsSql, [
    scope.org,
    scope.projectId,
    scope.userId,
  ]);
  return rows.map(projectBotDto);
}

/** One projected Bot, or null when the project, the membership or the Bot is not visible. */
export async function findProjectBot(
  db: BotAccessDb,
  scope: ProjectScope & { botId: string },
): Promise<ProjectBot | null> {
  const { rows } = await db.query<ProjectBotRow>(projectBotSql, [
    scope.org,
    scope.projectId,
    scope.userId,
    scope.botId,
  ]);
  const row = rows[0];
  return row ? projectBotDto(row) : null;
}

export type AccessibleBot = { bot: string; space: string; ownerId: string };

/** Whether the member may use the Bot at all; the Bot-push entry point relies on this check. */
export async function accessibleBot(
  db: BotAccessDb,
  scope: { org: string; userId: string; botId: string },
): Promise<AccessibleBot | null> {
  const { rows } = await db.query<AccessibleBot>(accessibleBotSql, [
    scope.org,
    scope.userId,
    scope.botId,
  ]);
  return rows[0] ?? null;
}

/**
 * The one first-conversation claim shared by both entry points. It relies on the existing
 * `bot_dm` `UNIQUE(org,bot,member_id)` key rather than a new table:
 *
 * 1. `INSERT ... ON CONFLICT (org,bot,member_id) DO NOTHING` is atomic; a concurrent first send
 *    on the same member and Bot waits for the winning transaction and then inserts nothing.
 * 2. Under the deployment's READ COMMITTED isolation the follow-up `SELECT ... FOR UPDATE` sees
 *    the winner, locks it until commit and returns `created = false`.
 *
 * Both statements repeat the Bot access predicate, so a row whose access was revoked is neither
 * inserted nor handed back: the claim returns null and the route answers 404. Two different
 * accounts have different `member_id` values, so neither can read or reuse the other's
 * conversation. Callers run both statements in one store transaction.
 */
export async function ensureMemberBotConversation(
  db: BotAccessDb,
  scope: { org: string; botId: string; memberId: string },
): Promise<{ id: string; created: boolean } | null> {
  const inserted = await db.query<{ id: string }>(conversationInsertSql, [
    scope.org,
    scope.botId,
    scope.memberId,
  ]);
  const created = inserted.rows[0]?.id;
  if (created) return { id: created, created: true };

  const existing = await db.query<{ id: string }>(conversationSelectSql, [
    scope.org,
    scope.botId,
    scope.memberId,
  ]);
  const id = existing.rows[0]?.id;
  return id ? { id, created: false } : null;
}

/**
 * The file guard every entry point calls before it returns a file name, a metadata field or
 * bytes. It is deliberately stateless: the single statement re-reads membership, Bot access and
 * active grants, so an old decision can never be replayed and a revoked grant stops working on
 * the next call. `company-bot-files.ts` passes its existing `Pick<Pool, "query">` transaction.
 */
export async function authorizeBotFileAccess(
  db: BotAccessDb,
  request: BotFileAccessRequest,
): Promise<BotFileDecision> {
  const withContent = request.kind === "read" || request.kind === "legacyLink";
  const params = [
    request.org,
    request.userId,
    request.botId,
    request.fileId ?? null,
    request.projectId ?? null,
    request.query ?? null,
    withContent,
  ];
  const { rows } = request.reviewConversation
    ? await db.query<BotFileAccessRow>(reviewFileAccessSql, [
        ...params,
        request.reviewConversation,
        auditReader(),
      ])
    : await db.query<BotFileAccessRow>(fileAccessSql, params);
  return decideBotFileAccess(rows, request);
}
